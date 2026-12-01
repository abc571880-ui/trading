export const runtime = 'edge';
// أخبار من Google News RSS + تقويم اقتصادي (ForexFactory JSON). بدون مفاتيح.
import { NextResponse } from "next/server";
import { PAIRS } from "@/lib/analysis";

export const dynamic = "force-dynamic";

const QN: Record<string, string> = {
  USD: '"US dollar" OR Fed OR "Treasury yields"',
  EUR: "euro OR ECB",
  GBP: '"British pound" OR "Bank of England"',
  JPY: 'yen OR "Bank of Japan"',
  AUD: '"Australian dollar" OR RBA',
  CAD: '"Canadian dollar" OR "Bank of Canada"',
  NZD: '"New Zealand dollar" OR RBNZ',
  CHF: '"Swiss franc" OR SNB',
  XAU: "gold price",
  XAG: "silver price",
  BTC: "bitcoin",
};

const MATCH: Record<string, RegExp> = {
  USD: /\b(us dollar|u\.s\. dollar|dollar index|dxy|greenback|fed|federal reserve|powell|treasur(y|ies)|nonfarm|payrolls?|nfp)\b|(?<!australian |canadian |new zealand |nz |aussie )\bdollar\b/i,
  EUR: /\b(euro|ecb|lagarde|eurozone)\b/i,
  GBP: /\b(pound|sterling|boe|bank of england|bailey)\b/i,
  JPY: /\b(yen|boj|bank of japan|ueda)\b/i,
  AUD: /\b(aussie|australian dollar|rba)\b/i,
  CAD: /\b(loonie|canadian dollar|boc|bank of canada)\b/i,
  NZD: /\b(kiwi|new zealand dollar|nzd|rbnz)\b/i,
  CHF: /\b(franc|snb|swiss national bank)\b/i,
  XAU: /\b(gold|bullion|xau)\b/i,
  XAG: /\b(silver|xag)\b/i,
  BTC: /\b(bitcoin|btc|crypto(currency)?)\b/i,
};

const POS = /\b(surge[sd]?|ris(e|es|ing)|rall(y|ies|ied)|gain(s|ed)?|climb(s|ed)?|jump(s|ed)?|strong(er)?|hawkish|hike[sd]?|beat(s)?|upbeat|record high|soar(s|ed)?|rebound(s|ed)?|boost(s|ed)?|higher)\b/gi;
const NEG = /\b(fall(s|ing|en)?|fell|drop(s|ped)?|slump(s|ed)?|slid(e|es)?|weak(er|ens)?|dovish|cuts?|miss(es|ed)?|declin(e|es|ed)|plunge[sd]?|tumble[sd]?|los(e|es|s|ses)|slip(s|ped)?|sink(s)?|sank|recession|crisis|lower)\b/gi;

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

async function rss(query: string) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query + " when:2d")}&hl=en-US&gl=US&ceid=US:en`;
  const r = await fetch(url, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("rss " + r.status);
  const xml = await r.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map((m) => ({
    title: decode(m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""),
    pub: m[1].match(/<pubDate>(.*?)<\/pubDate>/)?.[1] || "",
    src: decode(m[1].match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || ""),
  }));
}

export async function GET(req: Request) {
  const symbol = new URL(req.url).searchParams.get("symbol") || "";
  const pair = PAIRS.find((p) => p.value === symbol);
  if (!pair) return NextResponse.json({ error: "زوج غير مدعوم" }, { status: 400 });
  const [base, quote] = pair.ccy;

  // ----- العناوين -----
  const seen = new Set<string>();
  const items: { title: string; pub: string; src: string }[] = [];
  const results = await Promise.allSettled([rss(QN[base]), rss(QN[quote])]);
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const it of r.value) {
      if (it.title && !seen.has(it.title)) { seen.add(it.title); items.push(it); }
    }
  }

  const score: Record<string, number> = {};
  const headlines = items.map((it) => {
    const t = it.title.toLowerCase();
    const matched = Object.keys(MATCH).filter((k) => MATCH[k].test(t));
    const pos = (t.match(POS) || []).length, neg = (t.match(NEG) || []).length;
    const s = Math.sign(pos - neg);
    // نحسب فقط لو العنوان يخص عملة واحدة (لتجنب التضارب)
    const ccy = matched.length === 1 ? matched[0] : null;
    if (ccy && s !== 0) score[ccy] = (score[ccy] || 0) + s;
    return { title: it.title, src: it.src, pub: it.pub, ccy, s };
  });
  const bias = Math.tanh(((score[base] || 0) - (score[quote] || 0)) / 3);

  // ----- التقويم الاقتصادي -----
  let events: any[] = [];
  let blackout: string | null = null;
  try {
    const r = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { cache: "no-store" });
    if (r.ok) {
      const all: any[] = await r.json();
      const rel = ["XAU", "XAG", "BTC"].includes(base) ? [quote] : [base, quote];
      const now = Date.now();
      events = all
        .filter((e) => e.impact === "High" && rel.includes(e.country))
        .map((e) => ({ title: e.title, country: e.country, date: e.date, forecast: e.forecast, previous: e.previous, mins: Math.round((new Date(e.date).getTime() - now) / 60000) }))
        .filter((e) => e.mins > -120 && e.mins < 720)
        .sort((a, b) => a.mins - b.mins);
      const hot = events.find((e) => e.mins >= -15 && e.mins <= 45);
      if (hot) blackout = `🚨 خبر قوي (${hot.country}): ${hot.title} ${hot.mins >= 0 ? `بعد ${hot.mins} دقيقة` : `قبل ${-hot.mins} دقيقة`} - لا تدخل الآن`;
    }
  } catch {}

  return NextResponse.json({ bias, headlines: headlines.slice(0, 12), events, blackout });
}
