export const runtime = 'edge';
import { NextResponse } from "next/server";
import { PAIRS, type Candle } from "@/lib/analysis";

export const dynamic = "force-dynamic";

// هاد الفرق الصغير بين Spot و MT5، عادة 0 - 2 دولار
// جربيه 0 بالأول، وشوفي الفرق
const XAU_OFFSET = -28.0;

async function getSpotPrice(): Promise<number | null> {
  try {
    // GoldPrice.org - سعر Spot الحقيقي، أقرب لـ MT5 من PAXG
    const r = await fetch("https://data-asg.goldprice.org/dbXRates/USD", { cache: "no-store" });
    const j: any = await r.json();
    const xau = j?.items?.[0]?.currXAU;
    if (xau) return parseFloat(xau);
  } catch {}
  try {
    // بديل ثاني
    const r2 = await fetch("https://api.metals.live/v1/spot", { cache: "no-store" });
    const j2: any = await r2.json();
    if (j2?.[0]?.gold) return parseFloat(j2[0].gold);
  } catch {}
  return null;
}

async function getYahooCandles(sym: string, interval: string, range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${interval}&range=${range}&includePrePost=false`;
  const r = await fetch(url, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0" } });
  const j: any = await r.json();
  const res = j?.chart?.result?.[0];
  const ts: number[] = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if ([o, h, l, c].every((x) => typeof x === "number" && isFinite(x))) candles.push({ t: ts[i] * 1000, o, h, l, c });
  }
  return { candles, price: res.meta?.regularMarketPrice };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const tf = searchParams.get("tf") || "15M";
  const pair = PAIRS.find((p) => p.value === symbol);
  if (!pair) return NextResponse.json({ error: "زوج غير مدعوم" }, { status: 400 });

  const intervalMap: Record<string, string> = { "5M": "5m", "15M": "15m", "1H": "60m", "4H": "60m", "1D": "1d" };
  const interval = intervalMap[tf] || "15m";

  try {
    // 1. جيب الشموع من Yahoo
    let candles: Candle[] = [];
    for (const sym of (pair as any).yahoo || []) {
      try {
        const res = await getYahooCandles(sym, interval, tf === "1D" ? "1y" : "5d");
        if (res.candles.length >= 30) { candles = res.candles; break; }
      } catch {}
    }
    if (candles.length < 30) throw new Error("no candles");

    // 2. جيب السعر الحي من Spot
    let livePrice: number | null = null;
    if (symbol === "XAU/USD") {
      livePrice = await getSpotPrice();
    }
    if (!livePrice) livePrice = candles[candles.length - 1].c;

    // 3. زبط الشموع عشان تطابق السعر الحي - هاد هو السر
    // منشوف فرق آخر شمعة عن السعر الحي، ومنحرك كل الشموع بنفس الفرق
    // هيك الشارت بيضل شكله صح، بس آخر سعر بيطابق MT5
    const lastClose = candles[candles.length - 1].c;
    const shift = (livePrice + XAU_OFFSET) - lastClose;
    
    const fixedCandles = candles.map(c => ({
      t: c.t,
      o: c.o + shift,
      h: c.h + shift,
      l: c.l + shift,
      c: c.c + shift,
    }));

    return NextResponse.json({
      candles: fixedCandles.slice(-1500),
      price: livePrice + XAU_OFFSET,
      source: "GoldPrice Spot",
      stale: false,
      ageMin: 0
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });

  } catch (e) {
    return NextResponse.json({ error: `تعذر جلب بيانات ${symbol}` }, { status: 502 });
  }
}
