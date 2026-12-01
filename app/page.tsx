"use client";
import { useState, useEffect, useRef } from "react";
import { PAIRS, STRAT_OPTIONS, analyze, type Analysis, type Pair } from "@/lib/analysis";

const HTF: Record<string, string | null> = { "5M": "15M", "15M": "1H", "1H": "4H", "4H": "1D", "1D": null };
const TFS: [string, string][] = [["5M", "⚡ 5 دقايق"], ["15M", "⚡ 15 دقيقة"], ["1H", "🚀 ساعة"], ["4H", "📈 4 ساعات"], ["1D", "📅 يومي"]];

// MT5 Demo = OANDA على TradingView - نفس السعر
const TV_SYMBOL: Record<string, string> = {
  "XAU/USD": "OANDA:XAUUSD",
  "EUR/USD": "OANDA:EURUSD",
  "GBP/USD": "OANDA:GBPUSD",
  "BTC/USD": "BINANCE:BTCUSDT",
  "USD/JPY": "OANDA:USDJPY",
};

const TV_INTERVAL: Record<string, string> = {
  "5M": "5",
  "15M": "15",
  "1H": "60",
  "4H": "240",
  "1D": "D",
};

type Full = Analysis & { news: any; source: string; blocked: string | null };

async function getJSON(url: string) {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

async function runAnalysis(pair: Pair, tf: string, strat: string): Promise<Full> {
  const q = encodeURIComponent(pair.value);
  const htfTf = HTF[tf];
  const [mk, hk, nw] = await Promise.all([
    getJSON(`/api/market?symbol=${q}&tf=${tf}`),
    htfTf ? getJSON(`/api/market?symbol=${q}&tf=${htfTf}`).catch(() => null) : Promise.resolve(null),
    getJSON(`/api/news?symbol=${q}`).catch(() => null),
  ]);
  const block: string | null = mk.stale
    ? `⏸️ السوق غالباً مغلق (آخر شمعة قبل ${Math.round(mk.ageMin / 60)} ساعة)`
    : nw?.blackout ?? null;
  const a = analyze(pair, tf, htfTf, mk.candles, mk.price, hk?.candles ?? null, nw?.bias ?? 0, block, strat);
  return { ...a, news: nw, source: mk.source, blocked: block };
}

const rank = (x: Full) => (x.type === "WAIT" ? -1 : x.strength);

// --- شارت TradingView - نفس شارت MT5 ---
function TradingViewChart({ pairVal, tf }: { pairVal: string; tf: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () => {
      if (!ref.current || !(window as any).TradingView) return;
      ref.current.innerHTML = "";
      const div = document.createElement("div");
      div.style.height = "380px";
      ref.current.appendChild(div);
      new (window as any).TradingView.widget({
        autosize: true,
        symbol: TV_SYMBOL[pairVal] || "OANDA:XAUUSD",
        interval: TV_INTERVAL[tf] || "15",
        timezone: "Asia/Hebron",
        theme: "dark",
        style: "1",
        locale: "ar",
        toolbar_bg: "#131a2e",
        enable_publishing: false,
        hide_top_toolbar: false,
        save_image: false,
        container_id: div.id,
        // بنعطيه id عشان يشتغل
        container: div,
      });
      // TradingView بيحتاج container_id - بنحط id يدوي
      div.id = "tv_" + Date.now();
      // إعادة إنشاء بعد ما نحط id
      new (window as any).TradingView.widget({
        autosize: true,
        symbol: TV_SYMBOL[pairVal] || "OANDA:XAUUSD",
        interval: TV_INTERVAL[tf] || "15",
        timezone: "Asia/Hebron",
        theme: "dark",
        style: "1",
        locale: "ar",
        container_id: div.id,
      });
    };

    if (!(window as any).TradingView) {
      const s = document.createElement("script");
      s.src = "https://s3.tradingview.com/tv.js";
      s.onload = load;
      document.head.appendChild(s);
    } else {
      load();
    }
  }, [pairVal, tf]);

  return (
    <div className="bg-[#131a2e] rounded-2xl p-2 mt-4 overflow-hidden">
      <div className="flex justify-between items-center px-2 py-1">
        <span className="text-sm font-bold">📊 شارت لايف - مثل MT5 (OANDA)</span>
        <span className="text-xs text-green-400">● LIVE</span>
      </div>
      <div ref={ref} className="w-full h-[380px] rounded-xl overflow-hidden" />
      <p className="text-[11px] text-gray-500 text-center mt-1">الشارت من TradingView - OANDA = نفس سعر MT5 Demo، فرق 1-2$ بالكتير</p>
    </div>
  );
}

export default function Page() {
  const [pairVal, setPairVal] = useState("XAU/USD");
  const [tf, setTf] = useState("15M");
  const [strat, setStrat] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<Full | null>(null);
  const [scan, setScan] = useState<Full[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(0);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  // سعر لايف كل 10 ثواني - مثل MT5
  useEffect(() => {
    let stop = false;
    const fetchPrice = async () => {
      try {
        const j = await getJSON(`/api/market?symbol=${encodeURIComponent(pairVal)}&tf=${tf}`);
        if (!stop) setLivePrice(j.price);
      } catch {}
    };
    fetchPrice();
    const id = setInterval(fetchPrice, 10000);
    return () => { stop = true; clearInterval(id); };
  }, [pairVal, tf]);

  async function run(p = pairVal) {
    const pair = PAIRS.find((x) => x.value === p)!;
    setLoading(true); setErr(""); setRes(null);
    try { setRes(await runAnalysis(pair, tf, strat)); }
    catch (e: any) { setErr("❌ " + (e?.message || "خطأ غير معروف")); }
    setLoading(false);
  }

  async function scanAll() {
    setScanning(true); setScan([]); setRes(null); setErr(""); setProgress(0); setFailed(0);
    const out: Full[] = [];
    let next = 0, done = 0, bad = 0;
    const worker = async () => {
      while (next < PAIRS.length) {
        const p = PAIRS[next++];
        try { out.push(await runAnalysis(p, tf, strat)); } catch { bad++; }
        done++;
        setProgress(done); setFailed(bad);
        setScan([...out].sort((a, b) => rank(b) - rank(a)));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setScanning(false);
  }

  const color = (t: string) => (t === "BUY" ? "text-green-400" : t === "SELL" ? "text-red-400" : "text-yellow-400");
  const f = (v: number | null, d = 2) => (v === null ? "∞" : v.toFixed(d));

  return (
    <div className="p-4 max-w-2xl mx-auto bg-[#0a0f1e] min-h-screen text-white" dir="rtl">
      <h1 className="text-2xl font-bold text-center">⚡ محلل التداول - بيانات حقيقية + أخبار</h1>
      <p className="text-gray-400 text-xs text-center mb-4">أداة تحليل فني، مو توصية مالية. التداول فيه مخاطرة خسارة رأس المال.</p>

      {/* سعر لايف مثل MT5 */}
      <div className="bg-[#131a2e] rounded-2xl p-3 text-center mb-3 border border-yellow-500/30">
        <p className="text-xs text-gray-400">{pairVal} - سعر لايف (مطابق لـ MT5 Demo)</p>
        <p className="text-3xl font-bold text-yellow-400">{livePrice ? livePrice.toFixed(2) : "جار التحميل..."}</p>
        <p className="text-[11px] text-green-400">● LIVE - يتحدث كل 10 ثواني</p>
      </div>

      <div className="bg-[#131a2e] p-4 rounded-2xl space-y-3">
        <select value={pairVal} onChange={(e) => setPairVal(e.target.value)} className="w-full bg-[#0a0f1e] border border-white/20 rounded-xl p-3">
          {PAIRS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-3">
          <select value={tf} onChange={(e) => setTf(e.target.value)} className="bg-[#0a0f1e] border border-white/20 rounded-xl p-3">
            {TFS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select value={strat} onChange={(e) => setStrat(e.target.value)} className="bg-[#0a0f1e] border border-white/20 rounded-xl p-3">
            {STRAT_OPTIONS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <button onClick={() => run()} disabled={loading || scanning} className="w-full bg-green-500 disabled:opacity-50 font-bold py-3 rounded-xl text-lg">
          {loading ? "⏳ عم بحلل..." : `🔍 حلل ${pairVal}`}
        </button>
        <button onClick={scanAll} disabled={loading || scanning} className="w-full bg-blue-500 disabled:opacity-50 font-bold py-3 rounded-xl">
          {scanning ? `⏳ مسح ${progress}/${PAIRS.length}...` : `📡 امسح كل الأزواج (${PAIRS.length}) ورتّبها`}
        </button>
      </div>

      {/* الشارت الجديد */}
      <TradingViewChart pairVal={pairVal} tf={tf} />

      {err && <p className="text-red-400 text-center mt-3 text-sm">{err}</p>}

      {scan.length > 0 && (
        <div className="bg-[#131a2e] rounded-2xl p-3 mt-4">
          <p className="text-sm text-gray-300 mb-2">نتيجة المسح ({tf}){failed > 0 && ` - فشل ${failed}`}</p>
          <div className="space-y-1">
            {scan.map((s) => (
              <button key={s.pair} onClick={() => { setPairVal(s.pair); setRes(s); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                className="w-full flex justify-between items-center bg-black/30 hover:bg-black/50 rounded-lg px-3 py-2 text-sm">
                <span>{s.pair}</span>
                <span className={`font-bold ${color(s.type)}`}>{s.type === "WAIT" ? "انتظار" : `${s.type} ${s.strength}%`}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {res && <Result r={res} color={color} f={f} />}

      {res && (
        <button onClick={() => run()} className="w-full bg-yellow-500 text-black font-bold py-3 rounded-xl mt-3">🔄 حدّث التحليل</button>
      )}
    </div>
  );
}

function Result({ r, color, f }: { r: Full; color: (t: string) => string; f: (v: number | null, d?: number) => string }) {
  const nb = r.newsBias;
  return (
    <div className="bg-[#131a2e] border border-white/10 rounded-2xl p-4 mt-4 space-y-3">
      <div className="flex justify-between items-center">
        <b>{r.pair} - {r.tf}</b>
        <span className={`font-bold text-lg ${color(r.type)}`}>{r.type === "WAIT" ? "⏸️ انتظار" : `${r.type} 🔥 ${r.strength}%`}</span>
      </div>
      <p className="text-xs text-gray-400">
        السعر: {r.price} | ATR: {r.atr.toFixed(r.dec)} | آخر شمعة مغلقة: {new Date(r.lastCandle).toLocaleString("ar-EG")} | المصدر: {r.source}
      </p>
      <p className="text-xs text-gray-500">"القوة" = مدى توافق الإشارات، مو احتمال ربح.</p>

      {r.waitReason && <div className="bg-yellow-500/10 border border-yellow-500/40 text-yellow-300 text-sm rounded-xl p-3">{r.waitReason}</div>}

      {r.type !== "WAIT" && (
        <div className="bg-black/50 p-3 rounded-xl space-y-2 text-center">
          <div className="bg-white/10 p-2 rounded-xl">🎯 الدخول: <b>{r.entry}</b></div>
          <div className="bg-red-500/15 p-2 rounded-xl text-red-400">🛑 SL: <b>{r.sl}</b></div>
          <div className="bg-green-500/10 p-2 rounded-xl">✅ TP1 (1R): <b>{r.tp1}</b></div>
          <div className="bg-green-500/10 p-2 rounded-xl">✅ TP2 (2R): <b>{r.tp2}</b></div>
          <div className="bg-green-500/15 p-2 rounded-xl text-green-400">🏆 TP3 (3R): <b>{r.tp3}</b></div>
          <p className="text-xs text-gray-400">الوقف مبني على آخر قاع/قمة + ATR. خاطر بـ 1% أو أقل من رصيدك للصفقة.</p>
        </div>
      )}

      <div>
        <p className="text-sm font-bold mb-1">الاستراتيجيات</p>
        <div className="space-y-1">
          {r.votes.map((v) => (
            <div key={v.id} className="bg-black/30 rounded-lg p-2 text-xs">
              <div className="flex justify-between">
                <span>{v.name}</span>
                <span className={v.score > 0.2 ? "text-green-400" : v.score < -0.2 ? "text-red-400" : "text-gray-400"}>
                  {v.score > 0.2 ? "شراء" : v.score < -0.2 ? "بيع" : "محايد"} ({v.score.toFixed(2)})
                </span>
              </div>
              <p className="text-gray-400">{v.why}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-400 mt-2">
          {r.htf ? `الاتجاه على ${r.htf.tf}: ${r.htf.label} | ` : ""}
          الأخبار: {nb > 0.15 ? "داعمة للشراء" : nb < -0.15 ? "داعمة للبيع" : "محايدة"} | النتيجة الكلية: {r.total.toFixed(2)}
        </p>
      </div>

      <div className="bg-black/30 rounded-xl p-3 text-sm">
        <p className="font-bold mb-1">🧪 باك تست على بيانات هذا الزوج ({r.candles} شمعة)</p>
        {r.bt.trades === 0 ? <p className="text-gray-400 text-xs">ما طلعت صفقات.</p> : (
          <p className="text-xs text-gray-300">
            صفقات: {r.bt.trades} | نسبة النجاح: {r.bt.winRate.toFixed(0)}% | متوسط R: {r.bt.avgR.toFixed(2)} | Profit Factor: {f(r.bt.profitFactor)} | المجموع: {r.bt.totalR.toFixed(1)}R
          </p>
        )}
        <p className="text-xs text-gray-500 mt-1">
          {r.bt.trades < 20 ? "⚠️ العينة صغيرة، لا تعتمد عليها. " : ""}الأداء السابق ما يضمن المستقبل، ولا يشمل السبريد والانزلاق.
        </p>
      </div>

      {r.news?.events?.length > 0 && (
        <div className="bg-black/30 rounded-xl p-3 text-xs">
          <p className="font-bold text-sm mb-1">📅 أخبار اقتصادية قوية قريبة</p>
          {r.news.events.slice(0, 5).map((e: any, i: number) => (
            <p key={i} className="text-gray-300">
              {e.country} - {e.title} ({e.mins >= 0 ? `بعد ${e.mins} د` : `قبل ${-e.mins} د`}){e.forecast ? ` | متوقع: ${e.forecast}` : ""}
            </p>
          ))}
        </div>
      )}

      {r.news?.headlines?.length > 0 && (
        <div className="bg-black/30 rounded-xl p-3 text-xs">
          <p className="font-bold text-sm mb-1">📰 آخر العناوين</p>
          <div className="space-y-1">
            {r.news.headlines.slice(0, 8).map((h: any, i: number) => (
              <p key={i} className="text-gray-300">
                {h.s > 0 ? "🟢" : h.s < 0 ? "🔴" : "⚪"} {h.title}
              </p>
            ))}
          </div>
          <p className="text-gray-500 mt-1">تحليل المشاعر بالكلمات المفتاحية، تقريبي.</p>
        </div>
      )}
    </div>
  );
}
