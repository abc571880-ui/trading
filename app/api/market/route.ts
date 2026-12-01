export const runtime = 'edge';
import { NextResponse } from "next/server";
import { PAIRS, type Candle } from "@/lib/analysis";

export const dynamic = "force-dynamic";

// !!! هون بتعدلي الفرق بين الموقع و MT5 !!!
// إذا التحليل أعلى من MT5 بـ 20 نقطة (2 دولار) خليها -2
// إذا التحليل أقل من MT5 بـ 20 نقطة خليها +2
// إذا صار مطابق خليها 0
const XAU_OFFSET = -2.0;

const TF: Record<string, { interval: string; mins: number; limit: number }> = {
  "5M": { interval: "5m", mins: 5, limit: 500 },
  "15M": { interval: "15m", mins: 15, limit: 500 },
  "1H": { interval: "1h", mins: 60, limit: 500 },
  "4H": { interval: "4h", mins: 240, limit: 500 },
  "1D": { interval: "1d", mins: 1440, limit: 500 },
};

const BINANCE_MAP: Record<string, string> = {
  "XAU/USD": "PAXGUSDT",
  "EUR/USD": "EURUSDT",
  "GBP/USD": "GBPUSDT",
  "BTC/USD": "BTCUSDT",
};

async function binanceKlines(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`Binance ${r.status}`);
  const j: any = await r.json();
  return j.map((k: any) => ({
    t: k[0],
    o: parseFloat(k[1]),
    h: parseFloat(k[2]),
    l: parseFloat(k[3]),
    c: parseFloat(k[4]),
  }));
}

async function binanceLivePrice(symbol: string): Promise<number | null> {
  try {
    const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`, { cache: "no-store" });
    const j: any = await r.json();
    return parseFloat(j.price);
  } catch { return null; }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const tf = searchParams.get("tf") || "15M";
  const pair = PAIRS.find((p) => p.value === symbol);
  const cfg = TF[tf];
  if (!pair || !cfg) return NextResponse.json({ error: "زوج أو إطار غير مدعوم" }, { status: 400 });

  try {
    const binanceSym = BINANCE_MAP[symbol];
    if (!binanceSym) throw new Error("زوج غير مدعوم بالسعر اللايف");

    let candles = await binanceKlines(binanceSym, cfg.interval, cfg.limit);
    let livePrice = await binanceLivePrice(binanceSym);

    if (candles.length < 30) throw new Error("شموع قليلة");

    // تعديل سعر الذهب ليتطابق مع MT5 Demo
    if (symbol === "XAU/USD") {
      candles = candles.map(c => ({
        t: c.t,
        o: c.o + XAU_OFFSET,
        h: c.h + XAU_OFFSET,
        l: c.l + XAU_OFFSET,
        c: c.c + XAU_OFFSET,
      }));
      if (livePrice) livePrice = livePrice + XAU_OFFSET;
    } else {
      if (!livePrice) livePrice = candles[candles.length - 1]?.c;
    }

    const last = candles[candles.length - 1];
    const price = livePrice ?? last.c;
    const ageMin = (Date.now() - last.t) / 60000;

    return NextResponse.json({
      candles: candles.slice(-1500),
      price,
      source: symbol === "XAU/USD" ? "MT5 Demo / Binance PAXG - معايرة" : "Binance Live - مثل MT5",
      stale: false,
      ageMin: Math.round(ageMin)
    });

  } catch (e: any) {
    return NextResponse.json({ error: `تعذر جلب بيانات ${symbol}: ${e?.message}` }, { status: 502 });
  }
}
