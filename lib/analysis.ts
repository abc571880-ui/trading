// lib/analysis.ts
// مؤشرات + استراتيجيات + خطة صفقة + باك تست. بدون أي عشوائية.

export type Candle = { t: number; o: number; h: number; l: number; c: number };
export type Pair = { value: string; label: string; yahoo: string[]; dec: number; ccy: string[] };

const fx = (b: string, q: string, label = ""): Pair => ({
  value: `${b}/${q}`,
  label: `${label} ${b}/${q}`.trim(),
  yahoo: [`${b}${q}=X`],
  dec: q === "JPY" ? 3 : 5,
  ccy: [b, q],
});

export const PAIRS: Pair[] = [
  { value: "XAU/USD", label: "🥇 الذهب XAU/USD", yahoo: ["XAUUSD=X", "GC=F"], dec: 2, ccy: ["XAU", "USD"] },
  { value: "XAG/USD", label: "🥈 الفضة XAG/USD", yahoo: ["XAGUSD=X", "SI=F"], dec: 3, ccy: ["XAG", "USD"] },
  { value: "BTC/USD", label: "₿ بيتكوين BTC/USD", yahoo: ["BTC-USD"], dec: 2, ccy: ["BTC", "USD"] },
  fx("EUR", "USD", "💶"), fx("GBP", "USD", "💷"), fx("USD", "JPY", "💵"), fx("AUD", "USD", "🇦🇺"),
  fx("USD", "CAD", "🇨🇦"), fx("NZD", "USD", "🇳🇿"), fx("USD", "CHF", "🇨🇭"),
  fx("EUR", "GBP"), fx("EUR", "JPY"), fx("GBP", "JPY"), fx("EUR", "CHF"), fx("EUR", "AUD"),
  fx("EUR", "CAD"), fx("AUD", "JPY"), fx("CAD", "JPY"), fx("CHF", "JPY"), fx("NZD", "JPY"),
  fx("GBP", "CHF"), fx("AUD", "NZD"), fx("GBP", "AUD"), fx("GBP", "CAD"),
];

const ok = Number.isFinite;

/* ---------------- المؤشرات ---------------- */
export function ema(v: number[], p: number): number[] {
  const out: number[] = Array(v.length).fill(NaN);
  if (v.length < p) return out;
  const k = 2 / (p + 1);
  let prev = v.slice(0, p).reduce((a, b) => a + b, 0) / p;
  out[p - 1] = prev;
  for (let i = p; i < v.length; i++) {
    prev = v[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(v: number[], p = 14): number[] {
  const out: number[] = Array(v.length).fill(NaN);
  if (v.length <= p) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) {
    const d = v[i] - v[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  g /= p; l /= p;
  out[p] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = p + 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    g = (g * (p - 1) + (d > 0 ? d : 0)) / p;
    l = (l * (p - 1) + (d < 0 ? -d : 0)) / p;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

export function atr(c: Candle[], p = 14): number[] {
  const out: number[] = Array(c.length).fill(NaN);
  if (c.length <= p) return out;
  const tr = c.map((x, i) =>
    i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c))
  );
  let a = 0;
  for (let i = 1; i <= p; i++) a += tr[i];
  a /= p;
  out[p] = a;
  for (let i = p + 1; i < c.length; i++) {
    a = (a * (p - 1) + tr[i]) / p;
    out[i] = a;
  }
  return out;
}

export type Ind = {
  c: Candle[]; close: number[];
  e20: number[]; e50: number[]; e200: number[];
  rsi: number[]; atr: number[]; hist: number[];
  bbU: number[]; bbM: number[]; bbL: number[];
};

export function indicators(c: Candle[]): Ind {
  const close = c.map((x) => x.c);
  const e12 = ema(close, 12), e26 = ema(close, 26);
  const line = close.map((_, i) => (ok(e26[i]) ? e12[i] - e26[i] : NaN));
  const first = line.findIndex(ok);
  const sig = first < 0 ? [] : ema(line.slice(first), 9);
  const hist = line.map((v, i) => (first >= 0 && i >= first && ok(sig[i - first]) ? v - sig[i - first] : NaN));

  const bbU: number[] = Array(c.length).fill(NaN), bbM = [...bbU], bbL = [...bbU];
  const P = 20;
  for (let i = P - 1; i < close.length; i++) {
    const w = close.slice(i - P + 1, i + 1);
    const m = w.reduce((a, b) => a + b, 0) / P;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / P);
    bbM[i] = m; bbU[i] = m + 2 * sd; bbL[i] = m - 2 * sd;
  }
  return { c, close, e20: ema(close, 20), e50: ema(close, 50), e200: ema(close, 200), rsi: rsi(close), atr: atr(c), hist, bbU, bbM, bbL };
}

/* ---------------- الاستراتيجيات ---------------- */
type Vote = { score: number; why: string }; // score بين -1 (بيع قوي) و +1 (شراء قوي)
type Strat = { id: string; name: string; weight: number; fn: (I: Ind, i: number) => Vote };

const NA: Vote = { score: 0, why: "بيانات غير كافية" };

export const STRATS: Strat[] = [
  {
    id: "trend", name: "📈 اتجاه (EMA 20/50/200)", weight: 0.3,
    fn: (I, i) => {
      const { close, e20, e50, e200 } = I;
      if (!ok(e20[i]) || !ok(e50[i])) return NA;
      const up = e20[i] > e50[i];
      let s = (up ? 0.4 : -0.4) + (close[i] > e50[i] ? 0.2 : -0.2);
      let why = `EMA20 ${up ? "فوق" : "تحت"} EMA50، السعر ${close[i] > e50[i] ? "فوق" : "تحت"} EMA50`;
      if (ok(e200[i])) {
        s += close[i] > e200[i] ? 0.4 : -0.4;
        why += `، ${close[i] > e200[i] ? "فوق" : "تحت"} EMA200`;
      } else s = s / 0.6;
      return { score: s, why };
    },
  },
  {
    id: "momentum", name: "⚡ زخم (MACD + RSI)", weight: 0.25,
    fn: (I, i) => {
      const h = I.hist[i], hp = I.hist[i - 1], r = I.rsi[i];
      if (!ok(h) || !ok(hp) || !ok(r)) return NA;
      let s = (h > 0 ? 0.35 : -0.35) + (h > hp ? 0.25 : -0.25);
      if (r > 50 && r < 70) s += 0.4;
      else if (r < 50 && r > 30) s -= 0.4;
      else if (r >= 70) s -= 0.2;
      else if (r <= 30) s += 0.2;
      return { score: s, why: `MACD ${h > 0 ? "موجب" : "سالب"} و${h > hp ? "يزيد" : "ينقص"}، RSI=${r.toFixed(0)}` };
    },
  },
  {
    id: "meanrev", name: "🔄 ارتداد (Bollinger + RSI)", weight: 0.1,
    fn: (I, i) => {
      const c = I.close[i], u = I.bbU[i], l = I.bbL[i], r = I.rsi[i];
      if (!ok(u) || !ok(l) || !ok(r)) return NA;
      if (c < l) return r < 35 ? { score: 1, why: `تحت البولنجر السفلي وRSI=${r.toFixed(0)} (تشبع بيع)` } : { score: 0.5, why: "تحت البولنجر السفلي" };
      if (c > u) return r > 65 ? { score: -1, why: `فوق البولنجر العلوي وRSI=${r.toFixed(0)} (تشبع شراء)` } : { score: -0.5, why: "فوق البولنجر العلوي" };
      return { score: 0, why: "السعر داخل البولنجر" };
    },
  },
  {
    id: "breakout", name: "💥 اختراق (Donchian 20)", weight: 0.15,
    fn: (I, i) => {
      if (i < 21) return NA;
      const w = I.c.slice(i - 20, i);
      const hh = Math.max(...w.map((x) => x.h)), ll = Math.min(...w.map((x) => x.l));
      if (I.close[i] > hh) return { score: 1, why: "إغلاق فوق أعلى 20 شمعة" };
      if (I.close[i] < ll) return { score: -1, why: "إغلاق تحت أدنى 20 شمعة" };
      return { score: 0, why: "لا يوجد اختراق" };
    },
  },
  {
    id: "priceaction", name: "🕯️ حركة السعر (شموع عند دعم/مقاومة)", weight: 0.2,
    fn: (I, i) => {
      if (i < 21 || !ok(I.atr[i])) return NA;
      const k = I.c[i], p = I.c[i - 1], a = I.atr[i];
      const w = I.c.slice(i - 20, i + 1);
      const lo = Math.min(...w.map((x) => x.l)), hi = Math.max(...w.map((x) => x.h));
      const body = Math.abs(k.c - k.o) || 1e-9;
      const up = k.h - Math.max(k.c, k.o), dn = Math.min(k.c, k.o) - k.l;
      const nearLow = k.l <= lo + 0.5 * a, nearHigh = k.h >= hi - 0.5 * a;
      if (nearLow && p.c < p.o && k.c > k.o && k.c > p.o && k.o < p.c) return { score: 1, why: "ابتلاع صاعد عند دعم" };
      if (nearHigh && p.c > p.o && k.c < k.o && k.c < p.o && k.o > p.c) return { score: -1, why: "ابتلاع هابط عند مقاومة" };
      if (nearLow && dn > 2 * body && dn > 2 * up) return { score: 0.7, why: "شمعة مطرقة عند دعم" };
      if (nearHigh && up > 2 * body && up > 2 * dn) return { score: -0.7, why: "نجمة هابطة عند مقاومة" };
      return { score: 0, why: "لا نموذج شموع واضح" };
    },
  },
];

export const STRAT_OPTIONS = [{ id: "auto", name: "🧠 دمج كل الاستراتيجيات (Auto)" }, ...STRATS.map((s) => ({ id: s.id, name: s.name }))];

export function rawScore(I: Ind, i: number, id: string): number {
  if (id === "auto") return STRATS.reduce((s, x) => s + x.weight * x.fn(I, i).score, 0);
  const st = STRATS.find((x) => x.id === id) || STRATS[0];
  return st.fn(I, i).score;
}

/* ---------------- خطة الصفقة ---------------- */
// المسافة للوقف: أبعد من آخر قاع/قمة (10 شموع) + 0.2 ATR، محصورة بين 1 و 2.5 ATR
export function stopDistance(c: Candle[], i: number, dir: 1 | -1, a: number): number {
  const w = c.slice(Math.max(0, i - 9), i + 1);
  const swing = dir > 0 ? Math.min(...w.map((x) => x.l)) : Math.max(...w.map((x) => x.h));
  const d = Math.abs(c[i].c - swing) + 0.2 * a;
  return Math.min(Math.max(d, a), 2.5 * a);
}

/* ---------------- باك تست ---------------- */
export type BT = { trades: number; winRate: number; avgR: number; profitFactor: number | null; totalR: number };

export function backtest(I: Ind, id: string): BT {
  const n = I.c.length;
  const rs: number[] = [];
  let i = 60;
  while (i < n - 1) {
    const raw = rawScore(I, i, id);
    const dir: 1 | -1 | 0 = raw >= 0.5 ? 1 : raw <= -0.5 ? -1 : 0;
    const a = I.atr[i];
    if (!dir || !ok(a) || a <= 0) { i++; continue; }
    const entry = I.c[i].c;
    const dist = stopDistance(I.c, i, dir, a);
    const sl = entry - dir * dist, tp = entry + dir * dist * 2;
    let end = Math.min(i + 60, n - 1), done = false, r = 0;
    for (let j = i + 1; j <= end; j++) {
      const b = I.c[j];
      const hitSL = dir > 0 ? b.l <= sl : b.h >= sl;
      const hitTP = dir > 0 ? b.h >= tp : b.l <= tp;
      if (hitSL) { r = -1; end = j; done = true; break; } // الوقف أولاً عند التعارض (متحفظ)
      if (hitTP) { r = 2; end = j; done = true; break; }
    }
    if (!done) r = ((I.c[end].c - entry) * dir) / dist;
    rs.push(r);
    i = end + 1;
  }
  const gp = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const gl = -rs.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  const total = rs.reduce((a, b) => a + b, 0);
  return {
    trades: rs.length,
    winRate: rs.length ? (rs.filter((r) => r > 0).length / rs.length) * 100 : 0,
    avgR: rs.length ? total / rs.length : 0,
    profitFactor: gl > 0 ? gp / gl : null,
    totalR: total,
  };
}

/* ---------------- التحليل النهائي ---------------- */
export type NewsData = { bias: number; headlines: any[]; events: any[]; blackout: string | null };

export type Analysis = {
  type: "BUY" | "SELL" | "WAIT";
  pair: string; tf: string; dec: number;
  price: number; entry: number; sl: number; tp1: number; tp2: number; tp3: number;
  strength: number; total: number;
  votes: { id: string; name: string; weight: number; score: number; why: string }[];
  htf: { tf: string; score: number; label: string } | null;
  newsBias: number;
  waitReason: string | null;
  atr: number; bt: BT; lastCandle: number; candles: number;
};

export function analyze(
  pair: Pair, tf: string, htfTf: string | null,
  candles: Candle[], price: number, htfCandles: Candle[] | null,
  newsBias: number, block: string | null, stratId: string
): Analysis {
  const I = indicators(candles);
  const i = candles.length - 1;
  const votes = STRATS.map((s) => ({ id: s.id, name: s.name, weight: s.weight, ...s.fn(I, i) }));
  const raw = rawScore(I, i, stratId);

  let htf: Analysis["htf"] = null;
  if (htfCandles && htfCandles.length >= 60 && htfTf) {
    const H = indicators(htfCandles);
    const s = STRATS[0].fn(H, htfCandles.length - 1).score;
    htf = { tf: htfTf, score: s, label: s > 0.3 ? "صاعد" : s < -0.3 ? "هابط" : "محايد" };
  }

  const total = raw * 0.7 + (htf ? htf.score : 0) * 0.2 + newsBias * 0.1;
  const a = I.atr[i];
  const strength = Math.round(Math.min(1, Math.abs(total) / 0.8) * 100);

  let type: Analysis["type"] = "WAIT";
  let waitReason: string | null = null;
  if (candles.length < 80 || !ok(a)) waitReason = "بيانات تاريخية غير كافية";
  else if (block) waitReason = block;
  else if (Math.abs(total) < 0.35) waitReason = "الإشارات متضاربة أو ضعيفة، الأفضل ما تدخل";
  else type = total > 0 ? "BUY" : "SELL";

  const dir: 1 | -1 = total >= 0 ? 1 : -1;
  const dist = ok(a) ? stopDistance(candles, i, dir, a) : 0;
  const fix = (v: number) => Number(v.toFixed(pair.dec));
  const lv = (r: number) => fix(price + dir * dist * r);

  return {
    type, pair: pair.value, tf, dec: pair.dec,
    price: fix(price), entry: fix(price), sl: fix(price - dir * dist), tp1: lv(1), tp2: lv(2), tp3: lv(3),
    strength, total, votes, htf, newsBias, waitReason,
    atr: ok(a) ? a : 0, bt: backtest(I, stratId),
    lastCandle: candles[i]?.t ?? 0, candles: candles.length,
  };
}
