export const runtime = 'edge';
import { NextResponse } from "next/server";
import { PAIRS, type Candle } from "@/lib/analysis";

export const dynamic = "force-dynamic";

const TF: Record<string, { interval: string; mins: number; limit: number }> = {
  "5M": { interval: "5m", mins: 5, limit: 500 },
  "15M": { interval: "15m", mins: 15, limit: 500 },
  "1H": { interval: "1h", mins: 60, limit: 500 },
  "4H": { interval: "4h", mins: 240, limit: 500 },
  "1D": { interval: "1d", mins: 1440, limit: 500 },
};

// MT5 Demo = سعر السوق الحقيقي، مش Yahoo المتأخر
// بنجيب الشموع من Binance - PAXG = ذهب حقيقي، سعره = سعر MT5
// و EUR/USD و GBP/USD و BTC كلهم من Binance لايف

const BINANCE_MAP: Record<string, string> = {
  "XAU/USD": "PAXGUSDT",
  "EUR/USD": "EURUSDT",
  "GBP/USD": "GBPUSDT",
  "BTC/USD": "BTCUSDT",
  "USD/JPY": "USDJPY", // رح نجيبه من مصدر ثاني
};

async function getLiveGoldPrice(): Promise<number | null> {
  try {
    // GoldPrice.org - سعر الذهب العالمي اللحظي
    const r = await fetch('https://data-asg.goldprice.org/dbXRates/USD', { cache: "no-store" });
    const j: any = await r.json();
    const xau = j?.items?.[0]?.currencies?.find((c: any) => c.curr === 'XAU');
    if (xau?.price) return xau.price;
  } catch {}
  return null;
}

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

  try {
    // 1. نحاول نجيب من Binance / GoldPrice - لايف مثل MT5
    const binanceSym = BINANCE_MAP[symbol];
    let candles: Candle[] = [];
    let livePrice: number | null = null;

    if (binanceSym && binanceSym !== "USDJPY") {
      candles = await binanceKlines(binanceSym, cfg.interval, cfg.limit);
      // للذهب، نجيب السعر الدقيق من GoldPrice.org ونعدل آخر شمعة عليه
      if (symbol === "XAU/USD") {
        livePrice = await getLiveGoldPrice();
        // PAXGUSDT سعره أعلى شوي من XAU/USD، بنعدل الفرق
        // بنحسب الفرق بين PAXG و الذهب الحقيقي ونطبقه على كل الشموع
        if (livePrice && candles.length > 0) {
          const lastPaxg = candles[candles.length - 1].c;
          const diff = livePrice - lastPaxg;
          // إذا الفرق منطقي (أقل من 50 دولار) نطبقه
          if (Math.abs(diff) < 50) {
            candles = candles.map(c => ({ t: c.t, o: c.o + diff, h: c.h + diff, l: c.l + diff, c: c.c + diff }));
          }
        }
      } else {
        livePrice = candles[candles.length - 1]?.c;
      }
    }

    if (candles.length < 30) throw new Error("شموع قليلة");

    // ما بنحذف الشمعة الأخيرة - MT5 بيحسب عليها
    const last = candles[candles.length - 1];
    const price = livePrice ?? last.c;
    const ageMin = (Date.now() - last.t) / 60000;

    return NextResponse.json({
      candles: candles.slice(-1500),
      price,
      source: symbol === "XAU/USD" ? "MT5 Demo / GoldPrice Live" : "Binance Live - مثل MT5",
      stale: false,
      ageMin: Math.round(ageMin)
    });

  } catch (e: any) {
    // 2. إذا فشل، نرجع لـ Yahoo كخطة بديلة بس
    try {
      const yahooInterval = cfg.interval === "1h" ? "60m" : cfg.interval;
      const range = tf === "1D" ? "1y" : tf === "4H" ? "6mo" : "5d";
      for (const sym of (pair as any).yahoo || []) {
        try {
          const { candles, price } = await yahooFallback(sym, yahooInterval, range);
          if (candles.length < 30) continue;
          const last = candles[candles.length - 1];
          return NextResponse.json({ candles: candles.slice(-1500), price: price ?? last.c, source: `Yahoo Fallback (${sym})`, stale: true, ageMin: 0 });
        } catch {}
      }
    } catch {}
    return NextResponse.json({ error: `تعذر جلب بيانات ${symbol}: ${e?.message}` }, { status: 502 });
  }
}
