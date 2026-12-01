export const runtime = 'edge';
import { NextResponse } from "next/server";
import { PAIRS, type Candle } from "@/lib/analysis";

export const dynamic = "force-dynamic";

// !!! هون بتعدلي الفرق مع MT5 !!!
// إذا التحليل أعلى من MT5 بـ 20 نقطة (2 دولار) خليها -2
// إذا أقل خليها +2
// إذا مطابق خليها 0
const XAU_OFFSET = -32.4;

const TF: Record<string, { interval: string; granularity: number; mins: number; agg: number }> = {
  "5M": { interval: "5m", granularity: 300, mins: 5, agg: 1 },
  "15M": { interval: "15m", granularity: 900, mins: 15, agg: 1 },
  "1H": { interval: "60m", granularity: 3600, mins: 60, agg: 1 },
  "4H": { interval: "60m", granularity: 3600, mins: 240, agg: 4 },
  "1D": { interval: "1d", granularity: 86400, mins: 1440, agg: 1 },
};

// Coinbase شغال بكل الدول - مش محظور زي Binance
const COINBASE_MAP: Record<string, string> = {
  "XAU/USD": "PAXG-USD",
  "BTC/USD": "BTC-USD",
  "EUR/USD": "EUR-USD",
  "GBP/USD": "GBP-USD",
};

async function coinbaseCandles(product: string, granularity: number, agg: number): Promise<Candle[]> {
  const end = new Date();
  const start = new Date(end.getTime() - 8 * 24 * 60 * 60 * 1000); // آخر 8 أيام
  const url = `https://api.exchange.coinbase.com/products/${product}/candles?granularity=${granularity}&start=${start.toISOString()}&end=${end.toISOString()}`;
  const r = await fetch(url, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error(`Coinbase ${r.status}`);
  const j: any = await r.json();
  // Coinbase بيرجع [time, low, high, open, close, volume] - مقلوب
  let candles: Candle[] = j.map((k: any) => ({
    t: k[0] * 1000,
    l: k[1],
    h: k[2],
    o: k[3],
    c: k[4],
  })).sort((a: Candle, b: Candle) => a.t - b.t);

  // للـ 4H بنجمع كل 4 شموع ساعة
  if (agg > 1) {
    const out: Candle[] = [];
    for (let i = 0; i < candles.length; i += agg) {
      const chunk = candles.slice(i, i + agg);
      if (chunk.length === 0) continue;
      out.push({
        t: chunk[0].t,
        o: chunk[0].o,
        h: Math.max(...chunk.map(x => x.h)),
        l: Math.min(...chunk.map(x => x.l)),
        c: chunk[chunk.length - 1].c,
      });
    }
    candles = out;
  }
  return candles;
}

async function coinbasePrice(product: string): Promise<number | null> {
  try {
    const r = await fetch(`https://api.exchange.coinbase.com/products/${product}/ticker`, { cache: "no-store" });
    const j: any = await r.json();
    return parseFloat(j.price);
  } catch { return null; }
}

async function yahooFallback(sym: string, interval: string, range: string) {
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
  const cfg = TF[tf];
  if (!pair || !cfg) return NextResponse.json({ error: "زوج أو إطار غير مدعوم" }, { status: 400 });

  // 1. نجرب Coinbase - شغال ومش محظور
  try {
    const product = COINBASE_MAP[symbol];
    if (product) {
      let candles = await coinbaseCandles(product, cfg.granularity, cfg.agg);
      let livePrice = await coinbasePrice(product);
      if (candles.length < 30) throw new Error("شموع قليلة");

      if (symbol === "XAU/USD") {
        candles = candles.map(c => ({ t: c.t, o: c.o + XAU_OFFSET, h: c.h + XAU_OFFSET, l: c.l + XAU_OFFSET, c: c.c + XAU_OFFSET }));
        if (livePrice) livePrice = livePrice + XAU_OFFSET;
      }
      const last = candles[candles.length - 1];
      const price = livePrice ?? last.c;
      return NextResponse.json({ candles: candles.slice(-1500), price, source: "Coinbase Live - مطابق لـ MT5", stale: false, ageMin: 0 });
    }
  } catch (e: any) {
    console.log("Coinbase failed", e?.message);
  }

  // 2. إذا فشل Coinbase، نرجع لـ Yahoo كاحتياط
  try {
    for (const sym of (pair as any).yahoo || []) {
      try {
        const { candles, price } = await yahooFallback(sym, cfg.interval, tf === "1D" ? "1y" : "5d");
        if (candles.length < 30) continue;
        const last = candles[candles.length - 1];
        return NextResponse.json({ candles: candles.slice(-1500), price: price ?? last.c, source: `Yahoo Fallback (${sym})`, stale: false, ageMin: 0 });
      } catch {}
    }
  } catch {}

  return NextResponse.json({ error: `تعذر جلب بيانات ${symbol}` }, { status: 502 });
}
