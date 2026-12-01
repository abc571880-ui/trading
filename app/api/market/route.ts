export const runtime = 'edge';
import { NextResponse } from "next/server";
import { PAIRS, type Candle } from "@/lib/analysis";

export const dynamic = "force-dynamic";

const TF: Record<string, { interval: string; range: string; agg: number; mins: number }> = {
  "5M": { interval: "5m", range: "5d", agg: 1, mins: 5 },
  "15M": { interval: "15m", range: "10d", agg: 1, mins: 15 },
  "1H": { interval: "60m", range: "3mo", agg: 1, mins: 60 },
  "4H": { interval: "60m", range: "6mo", agg: 4, mins: 240 },
  "1D": { interval: "1d", range: "1y", agg: 1, mins: 1440 },
};

async function yahoo(sym: string, interval: string, range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${interval}&range=${range}&includePrePost=false`;
  const r = await fetch(url, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; TradeApp/1.0)" } });
  if (!r.ok) throw new Error(`Yahoo HTTP ${r.status}`);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  if (!res) throw new Error("no data");
  const ts: number[] = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if ([o, h, l, c].every((x) => typeof x === "number" && isFinite(x))) candles.push({ t: ts[i] * 1000, o, h, l, c });
  }
  return { candles, price: res.meta?.regularMarketPrice as number | undefined };
}

function aggregate(c: Candle[], n: number): Candle[] {
  if (n === 1) return c;
  const size = n * 3600_000;
  const map = new Map<number, Candle>();
  for (const x of c) {
    const k = Math.floor(x.t / size);
    const g = map.get(k);
    if (!g) map.set(k, { ...x });
    else { g.h = Math.max(g.h, x.h); g.l = Math.min(g.l, x.l); g.c = x.c; }
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const tf = searchParams.get("tf") || "15M";
  const pair = PAIRS.find((p) => p.value === symbol);
  const cfg = TF[tf];
  if (!pair || !cfg) return NextResponse.json({ error: "زوج أو إطار غير مدعوم" }, { status: 400 });

  let lastErr = "";
  for (const sym of pair.yahoo) {
    try {
      const { candles, price } = await yahoo(sym, cfg.interval, cfg.range);
      let c = aggregate(candles, cfg.agg);
      if (c.length < 30) throw new Error("شموع قليلة");
      c = c.slice(0, -1); // نحذف الشمعة الأخيرة لأنها غير مكتملة
      c = c.slice(-1500);
      const last = c[c.length - 1];
      const ageMin = (Date.now() - last.t) / 60000;
      const limit = tf === "1D" ? 4 * 1440 : cfg.mins * 3 + 60;
      const stale = pair.value !== "BTC/USD" && ageMin > limit;
      return NextResponse.json({ candles: c, price: price ?? last.c, source: `Yahoo Finance (${sym})`, stale, ageMin: Math.round(ageMin) });
    } catch (e: any) {
      lastErr = e?.message || "خطأ";
    }
  }
  return NextResponse.json({ error: `تعذر جلب بيانات ${symbol}: ${lastErr}` }, { status: 502 });
}
