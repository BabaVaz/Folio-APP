import { useState, useEffect, useRef, useCallback } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";

// ─── Finnhub config ───────────────────────────────────────────────────────────
// API key is read from environment variable (set in Netlify dashboard)
// Fallback to hardcoded key for local dev
const FINNHUB_KEY  = import.meta.env.VITE_FINNHUB_KEY || "d88dampr01qq4342m6ug";
const FINNHUB_BASE = "https://finnhub.io/api/v1";

async function fh(endpoint) {
  const sep = endpoint.includes("?") ? "&" : "?";
  const res = await fetch(`${FINNHUB_BASE}${endpoint}${sep}token=${FINNHUB_KEY}`);
  if (!res.ok) {
    if (res.status === 401) throw new Error("Invalid API key — check VITE_FINNHUB_KEY in Netlify");
    if (res.status === 403) throw new Error("Endpoint requires premium plan");
    if (res.status === 429) throw new Error("Rate limit hit — wait a moment");
    throw new Error(`Finnhub error ${res.status}`);
  }
  return res.json();
}

const fhSearch  = q   => fh(`/search?q=${encodeURIComponent(q)}`);
const fhQuote   = sym => fh(`/quote?symbol=${encodeURIComponent(sym)}`);
const fhProfile = sym => fh(`/stock/profile2?symbol=${encodeURIComponent(sym)}`);

// ─── Design tokens ────────────────────────────────────────────────────────────
const C = {
  bg:"#0d1117", surface:"#161b22", border:"#21262d",
  text:"#e6edf3", muted:"#8b949e", faint:"#30363d",
  green:"#26c97a", red:"#f04a68", accent:"#3b82f6",
  accentDim:"rgba(59,130,246,.12)",
};
const $    = n => n == null ? "—" : Math.abs(n).toLocaleString("en-US", { style:"currency", currency:"USD", maximumFractionDigits:2 });
const pct  = n => (n >= 0 ? "+" : "") + n?.toFixed(2) + "%";
const clr  = n => n >= 0 ? C.green : C.red;
const DAYS = { "1W":7, "1M":30, "3M":90, "6M":180, "1Y":365, "ALL":9999 };

// ─── Seed data ────────────────────────────────────────────────────────────────
const SEED = [
  { id:1, name:"NVIDIA Corporation",    ticker:"NVDA", exchange:"NASDAQ", shares:5,  purchasePrice:480, currentPrice:131.5, thematic:"AI & Compute", domain:"nvidia.com" },
  { id:2, name:"Taiwan Semiconductor",  ticker:"TSM",  exchange:"NYSE",   shares:20, purchasePrice:98,  currentPrice:175.2, thematic:"AI & Compute", domain:"tsmc.com" },
  { id:3, name:"Palantir Technologies", ticker:"PLTR", exchange:"NYSE",   shares:80, purchasePrice:15,  currentPrice:119.4, thematic:"AI & Compute", domain:"palantir.com" },
  { id:4, name:"Tesla Inc.",            ticker:"TSLA", exchange:"NASDAQ", shares:8,  purchasePrice:200, currentPrice:338.9, thematic:"EV & Energy",  domain:"tesla.com" },
  { id:5, name:"Intuitive Surgical",    ticker:"ISRG", exchange:"NASDAQ", shares:4,  purchasePrice:320, currentPrice:541.2, thematic:"HealthTech",   domain:"intuitivesurgical.com" },
];
const SEED_T = ["AI & Compute", "EV & Energy", "HealthTech"];

function genHistory(endPrice, days = 365) {
  const arr = []; let v = endPrice * 0.72;
  for (let i = days; i >= 0; i--) {
    v *= 1 + (Math.random() - 0.487) * 0.021;
    const d = new Date(); d.setDate(d.getDate() - i);
    arr.push({ date: d.toISOString().slice(0, 10), price: +v.toFixed(2) });
  }
  arr[arr.length - 1].price = endPrice;
  return arr;
}

function pushPrice(history, price) {
  const today = new Date().toISOString().slice(0, 10);
  const h = [...(history || [])];
  if (h.at(-1)?.date === today) h[h.length - 1].price = price;
  else h.push({ date: today, price });
  return h;
}

// ─── Logo ─────────────────────────────────────────────────────────────────────
function Logo({ logoUrl, domain, ticker, name, size = 40 }) {
  const [step, setStep] = useState(0);
  const initials = (name || ticker || "?").split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const bg = ["#3b82f6","#8b5cf6","#ec4899","#f59e0b","#10b981","#06b6d4","#ef4444","#0ea5e9"][(ticker?.charCodeAt(0) || 0) % 8];
  const fallback = (
    <div style={{ width:size, height:size, borderRadius:size*.22, background:bg, display:"flex", alignItems:"center", justifyContent:"center", fontSize:size*.36, fontWeight:800, color:"#fff", flexShrink:0, fontFamily:"'Syne',sans-serif", letterSpacing:"-0.02em" }}>
      {initials}
    </div>
  );
  const sources = [logoUrl, domain && `https://logo.clearbit.com/${domain}`, domain && `https://www.google.com/s2/favicons?domain=${domain}&sz=128`].filter(Boolean);
  if (!sources.length || step >= sources.length) return fallback;
  return (
    <img src={sources[step]} alt={ticker} onError={() => setStep(s => s + 1)}
      style={{ width:size, height:size, borderRadius:size*.22, objectFit:"contain", background:"#fff", padding:size*.04, flexShrink:0 }} />
  );
}

// ─── Chart tooltip ────────────────────────────────────────────────────────────
function CTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:8, padding:"8px 14px" }}>
      <div style={{ color:C.muted, fontSize:11, marginBottom:2 }}>{label}</div>
      <div style={{ color:C.text, fontSize:15, fontWeight:700, fontFamily:"'DM Mono',monospace" }}>{$(payload[0]?.value)}</div>
    </div>
  );
}

// ─── Price chart ──────────────────────────────────────────────────────────────
function PriceChart({ history, period, onPeriodChange, gavLine }) {
  const slice = history.slice(-(DAYS[period] || 90));
  const vals  = slice.map(d => d.price);
  if (!vals.length) return <div style={{ height:160, display:"flex", alignItems:"center", justifyContent:"center", color:C.faint, fontSize:13 }}>No price history yet — press Refresh</div>;
  const first = vals[0] || 0, last = vals[vals.length - 1] || 0;
  const chg   = first > 0 ? (last - first) / first * 100 : 0;
  const stroke = clr(chg);
  const minV = Math.min(...vals), maxV = Math.max(...vals);
  const domain = gavLine ? [Math.min(minV, gavLine) * 0.99, Math.max(maxV, gavLine) * 1.01] : [minV * 0.995, maxV * 1.005];
  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
        <div style={{ color:clr(chg), fontFamily:"'DM Mono',monospace", fontSize:13, fontWeight:600 }}>
          {chg >= 0 ? "+" : ""}{$(last - first)} · {pct(chg)}
        </div>
        <div style={{ display:"flex", gap:3 }}>
          {["1W","1M","3M","6M","1Y","ALL"].map(p => (
            <button key={p} onClick={() => onPeriodChange(p)}
              style={{ padding:"4px 9px", borderRadius:20, border:"none", background:period === p ? stroke : "transparent", color:period === p ? "#0d1117" : C.muted, fontSize:11, fontWeight:600, cursor:"pointer" }}>
              {p}
            </button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={160}>
        <AreaChart data={slice} margin={{ top:4, right:0, bottom:0, left:0 }}>
          <defs>
            <linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.3} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="date" hide />
          <YAxis hide domain={domain} />
          <Tooltip content={<CTip />} />
          {gavLine && <ReferenceLine y={gavLine} stroke={C.muted} strokeDasharray="4 3" strokeWidth={1.5}
            label={{ value:`GAV ${$(gavLine)}`, fill:C.muted, fontSize:10, position:"insideTopRight" }} />}
          <Area type="monotone" dataKey="price" stroke={stroke} strokeWidth={2} fill="url(#cg)" dot={false}
            activeDot={{ r:4, fill:stroke, stroke:C.bg, strokeWidth:2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Sheet modal ──────────────────────────────────────────────────────────────
function Sheet({ onClose, children }) {
  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.72)", backdropFilter:"blur(8px)", zIndex:300, display:"flex", alignItems:"flex-end", justifyContent:"center" }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:"22px 22px 0 0", width:"100%", maxWidth:600, maxHeight:"92vh", overflowY:"auto", padding:"10px 20px 40px", boxShadow:"0 -24px 64px rgba(0,0,0,.7)" }}>
        <div style={{ width:40, height:4, background:C.faint, borderRadius:2, margin:"0 auto 18px" }} />
        {children}
      </div>
    </div>
  );
}

const iStyle = { width:"100%", boxSizing:"border-box", background:"#0d1117", border:`1px solid ${C.border}`, borderRadius:10, padding:"13px 14px", color:C.text, fontSize:15, outline:"none", fontFamily:"'DM Sans',sans-serif", WebkitAppearance:"none" };

// ─── Stock Search (Finnhub-powered) ───────────────────────────────────────────
function AddStock({ thematics, defaultThematic, onAdd, onClose }) {
  const [picked, setPicked] = useState(null);
  if (picked) return <ConfirmHolding stock={picked} thematics={thematics} defaultThematic={defaultThematic} onBack={() => setPicked(null)} onAdd={onAdd} onClose={onClose} />;
  return (
    <div>
      <div style={{ fontFamily:"'Syne',sans-serif", fontSize:18, fontWeight:800, marginBottom:14 }}>Add Stock</div>
      <StockSearch onPick={setPicked} />
    </div>
  );
}

function StockSearch({ onPick }) {
  const [query,   setQuery]   = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");
  const debounceRef = useRef(null);
  const reqIdRef    = useRef(0);

  const runSearch = useCallback(async (q) => {
    if (!q.trim() || q.trim().length < 1) { setResults([]); setError(""); return; }
    const myId = ++reqIdRef.current;
    setLoading(true); setError("");
    try {
      const data = await fhSearch(q);
      if (myId !== reqIdRef.current) return;
      const candidates = (data.result || [])
        .filter(r => r.symbol && !r.symbol.includes(":") && !r.symbol.includes("."))
        .slice(0, 5);
      if (!candidates.length) { setResults([]); setError(`No US listings for "${q}"`); setLoading(false); return; }
      setResults(candidates.map(r => ({ symbol:r.symbol, description:r.description, type:r.type, loading:true })));
      setLoading(false);
      candidates.forEach(async (r) => {
        try {
          const [q2, p] = await Promise.all([fhQuote(r.symbol), fhProfile(r.symbol)]);
          if (myId !== reqIdRef.current) return;
          setResults(prev => prev.map(x => x.symbol === r.symbol ? { ...x, quote:q2, profile:p, loading:false } : x));
        } catch (e) {
          if (myId !== reqIdRef.current) return;
          setResults(prev => prev.map(x => x.symbol === r.symbol ? { ...x, loading:false, failed:true } : x));
        }
      });
    } catch (e) {
      if (myId !== reqIdRef.current) return;
      setError(e.message); setLoading(false); setResults([]);
    }
  }, []);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runSearch(query), 350);
    return () => clearTimeout(debounceRef.current);
  }, [query, runSearch]);

  return (
    <div>
      <div style={{ position:"relative", marginBottom:14 }}>
        <input style={{ ...iStyle, paddingLeft:40 }} placeholder="Search ticker or company name…" value={query} onChange={e => setQuery(e.target.value)} autoFocus />
        <span style={{ position:"absolute", left:13, top:"50%", transform:"translateY(-50%)", color:C.muted, fontSize:15, pointerEvents:"none" }}>⌕</span>
        {loading && <span style={{ position:"absolute", right:13, top:"50%", transform:"translateY(-50%)", color:C.muted, fontSize:12, animation:"spin .7s linear infinite", display:"inline-block" }}>↻</span>}
      </div>
      {error && (
        <div style={{ color:C.red, fontSize:12, marginBottom:12, padding:"10px 12px", background:"rgba(240,74,104,.08)", borderRadius:8, border:`1px solid rgba(240,74,104,.2)` }}>
          {error}
        </div>
      )}
      {results.map(r => {
        const price   = r.quote?.c;
        const change  = r.quote?.dp;
        const logoUrl = r.profile?.logo;
        const name    = r.profile?.name || r.description;
        const exchange = r.profile?.exchange || "";
        const domain  = (r.profile?.weburl || "").replace(/^https?:\/\//,"").replace(/^www\./,"").replace(/\/$/,"");
        return (
          <div key={r.symbol} onClick={() => { if (!r.loading && price) onPick({ ticker:r.symbol, name, exchange:exchange.split(" ")[0]||exchange, currentPrice:price, domain, logoUrl }); }}
            style={{ display:"flex", alignItems:"center", gap:12, padding:"12px 14px", background:C.bg, borderRadius:12, marginBottom:8, border:`1px solid ${C.border}`, cursor:(!r.loading && price)?"pointer":"default", opacity:r.loading?0.6:1 }}>
            <Logo logoUrl={logoUrl} domain={domain} ticker={r.symbol} name={name} size={40} />
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontWeight:600, fontSize:14, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{name || r.description}</div>
              <div style={{ color:C.muted, fontSize:12 }}>{r.symbol}{exchange ? ` · ${exchange.split(" ")[0]}` : ""}</div>
            </div>
            <div style={{ textAlign:"right", flexShrink:0, minWidth:72 }}>
              {r.loading ? <span style={{ color:C.faint, fontSize:11 }}>loading…</span>
               : price  ? <><div style={{ fontFamily:"'DM Mono',monospace", fontSize:15, fontWeight:600 }}>{$(price)}</div>
                            {change != null && <div style={{ color:clr(change), fontSize:11 }}>{pct(change)}</div>}</>
               : <span style={{ color:C.faint, fontSize:11 }}>no data</span>}
            </div>
          </div>
        );
      })}
      {!loading && !error && !query && (
        <div style={{ textAlign:"center", padding:"30px 12px", color:C.faint, fontSize:13, lineHeight:1.6 }}>
          Type a company name or ticker<br />
          <span style={{ fontSize:11 }}>Powered by Finnhub</span>
        </div>
      )}
    </div>
  );
}

function ConfirmHolding({ stock, thematics, defaultThematic, onBack, onAdd, onClose }) {
  const [shares,   setShares]   = useState("");
  const [buyPrice, setBuyPrice] = useState(stock.currentPrice?.toFixed(2) || "");
  const [thematic, setThematic] = useState(defaultThematic || "");
  const canSave = +shares > 0 && +buyPrice > 0;
  const val    = +shares * stock.currentPrice;
  const retPct = +buyPrice > 0 ? (stock.currentPrice - +buyPrice) / +buyPrice * 100 : 0;
  return (
    <div>
      <button onClick={onBack} style={{ background:"none", border:"none", color:C.muted, fontSize:14, marginBottom:14, display:"flex", alignItems:"center", gap:6, cursor:"pointer", padding:0 }}>← Back</button>
      <div style={{ display:"flex", alignItems:"center", gap:12, padding:"14px 16px", background:C.bg, borderRadius:12, marginBottom:18, border:`1px solid ${C.border}` }}>
        <Logo logoUrl={stock.logoUrl} domain={stock.domain} ticker={stock.ticker} name={stock.name} size={44} />
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontWeight:700, fontSize:15 }}>{stock.name}</div>
          <div style={{ color:C.muted, fontSize:12 }}>{stock.ticker} · {stock.exchange}</div>
        </div>
        <div style={{ fontFamily:"'DM Mono',monospace", color:C.green, fontSize:14 }}>{$(stock.currentPrice)}</div>
      </div>
      <div style={{ fontSize:11, color:C.muted, textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:6 }}>Your Position</div>
      <input style={{ ...iStyle, marginBottom:10 }} type="number" placeholder="Shares owned" value={shares} onChange={e => setShares(e.target.value)} step="0.01" autoFocus />
      <input style={{ ...iStyle, marginBottom:10 }} type="number" placeholder="Avg. buy price (GAV)" value={buyPrice} onChange={e => setBuyPrice(e.target.value)} step="0.01" />
      <div style={{ fontSize:11, color:C.muted, textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:6, marginTop:4 }}>Thematic</div>
      <select style={{ ...iStyle, marginBottom:14 }} value={thematic} onChange={e => setThematic(e.target.value)}>
        <option value="">No Thematic</option>
        {thematics.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      {canSave && (
        <div style={{ background:C.bg, borderRadius:10, padding:"11px 14px", marginBottom:14, fontSize:13, display:"flex", justifyContent:"space-between", border:`1px solid ${C.border}` }}>
          <span style={{ color:C.muted }}>Value · Return</span>
          <span style={{ fontFamily:"'DM Mono',monospace" }}>{$(val)} · <span style={{ color:clr(retPct) }}>{pct(retPct)}</span></span>
        </div>
      )}
      <button disabled={!canSave}
        onClick={() => { onAdd({ ...stock, shares:+shares, purchasePrice:+buyPrice, thematic }); onClose(); }}
        style={{ width:"100%", background:canSave ? C.accent : "#21262d", border:"none", borderRadius:12, padding:15, color:canSave ? "#fff" : C.faint, fontWeight:700, fontSize:16, cursor:canSave ? "pointer" : "default" }}>
        Add to Portfolio
      </button>
    </div>
  );
}

// ─── Manual price update ──────────────────────────────────────────────────────
function BulkRefresh({ companies, onSave, onClose }) {
  const [prices, setPrices] = useState(() => Object.fromEntries(companies.map(c => [c.id, String(c.currentPrice)])));
  return (
    <div>
      <div style={{ fontFamily:"'Syne',sans-serif", fontSize:18, fontWeight:800, marginBottom:6 }}>Update Prices Manually</div>
      <div style={{ color:C.muted, fontSize:13, marginBottom:18, lineHeight:1.5 }}>Enter the latest price for each holding.</div>
      {companies.map(c => (
        <div key={c.id} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 0", borderBottom:`1px solid ${C.border}` }}>
          <Logo logoUrl={c.logoUrl} domain={c.domain} ticker={c.ticker} name={c.name} size={34} />
          <div style={{ flex:1 }}>
            <div style={{ fontSize:14, fontWeight:600 }}>{c.ticker}</div>
            <div style={{ color:C.muted, fontSize:11 }}>was {$(c.currentPrice)}</div>
          </div>
          <input type="number" step="0.01" value={prices[c.id] || ""} onChange={e => setPrices(p => ({ ...p, [c.id]:e.target.value }))}
            style={{ width:110, background:"#0d1117", border:`1px solid ${C.border}`, borderRadius:8, padding:"9px 12px", color:C.text, fontSize:14, fontFamily:"'DM Mono',monospace", textAlign:"right", outline:"none" }} />
        </div>
      ))}
      <div style={{ display:"flex", gap:10, marginTop:20 }}>
        <button onClick={() => onSave(prices)} style={{ flex:1, background:C.accent, border:"none", borderRadius:12, padding:14, color:"#fff", fontWeight:700, fontSize:15, cursor:"pointer" }}>Save Prices</button>
        <button onClick={onClose} style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:12, padding:"14px 18px", color:C.muted, fontWeight:600, fontSize:15, cursor:"pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Edit holding ─────────────────────────────────────────────────────────────
function EditHolding({ company, thematics, onSave, onClose }) {
  const [f, setF] = useState({ ...company, shares:String(company.shares), purchasePrice:String(company.purchasePrice), currentPrice:String(company.currentPrice || "") });
  const upd = k => e => setF(p => ({ ...p, [k]:e.target.value }));
  const val    = (+f.shares || 0) * (+f.currentPrice || company.currentPrice || 0);
  const cost   = (+f.shares || 0) * (+f.purchasePrice || 0);
  const retPct = cost > 0 ? (val - cost) / cost * 100 : 0;
  return (
    <div>
      <div style={{ fontFamily:"'Syne',sans-serif", fontSize:18, fontWeight:800, marginBottom:6 }}>Edit Position</div>
      <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:18, padding:"12px 14px", background:C.bg, borderRadius:10, border:`1px solid ${C.border}` }}>
        <Logo logoUrl={company.logoUrl} domain={company.domain} ticker={company.ticker} name={company.name} size={38} />
        <div>
          <div style={{ fontWeight:600 }}>{company.name}</div>
          <div style={{ color:C.muted, fontSize:12 }}>{company.ticker} · {company.exchange}</div>
        </div>
      </div>
      <input style={{ ...iStyle, marginBottom:10 }} type="number" placeholder="Shares" value={f.shares} onChange={upd("shares")} step="0.01" />
      <input style={{ ...iStyle, marginBottom:10 }} type="number" placeholder="Avg. Buy Price (GAV)" value={f.purchasePrice} onChange={upd("purchasePrice")} step="0.01" />
      <input style={{ ...iStyle, marginBottom:10 }} type="number" placeholder="Current Market Price" value={f.currentPrice} onChange={upd("currentPrice")} step="0.01" />
      <select style={{ ...iStyle, marginBottom:14 }} value={f.thematic} onChange={upd("thematic")}>
        <option value="">No Thematic</option>
        {thematics.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      {f.shares && f.purchasePrice && (
        <div style={{ background:C.bg, borderRadius:10, padding:"11px 14px", marginBottom:14, fontSize:13, display:"flex", justifyContent:"space-between", border:`1px solid ${C.border}` }}>
          <span style={{ color:C.muted }}>Value · Return</span>
          <span style={{ fontFamily:"'DM Mono',monospace" }}>{$(val)} <span style={{ color:clr(retPct) }}>{pct(retPct)}</span></span>
        </div>
      )}
      <div style={{ display:"flex", gap:10 }}>
        <button onClick={() => onSave(f)} style={{ flex:1, background:C.accent, border:"none", borderRadius:12, padding:14, color:"#fff", fontWeight:700, fontSize:15, cursor:"pointer" }}>Save</button>
        <button onClick={onClose} style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:12, padding:"14px 18px", color:C.muted, fontWeight:600, fontSize:15, cursor:"pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Mini sparkline ───────────────────────────────────────────────────────────
function MiniSpark({ data, positive }) {
  if (!data?.length) return <div style={{ width:60, height:28 }} />;
  const vals = data.map(d => d.price);
  const min = Math.min(...vals), max = Math.max(...vals), range = max - min || 1;
  const W = 60, H = 28;
  const pts = vals.map((v, i) => `${i / (vals.length - 1) * W},${H - ((v - min) / range) * (H - 4) + 2}`).join(" ");
  return <svg width={W} height={H} style={{ flexShrink:0 }}><polyline points={pts} fill="none" stroke={positive ? C.green : C.red} strokeWidth={1.6} /></svg>;
}

function StockCard({ company:c, totalValue, basketValue, onClick, onEdit, onDelete }) {
  const val    = c.shares * (c.currentPrice || 0);
  const cost   = c.shares * c.purchasePrice;
  const retPct = cost > 0 ? (val - cost) / cost * 100 : 0;
  const wP     = totalValue > 0 ? val / totalValue * 100 : 0;
  const wB     = basketValue > 0 ? val / basketValue * 100 : 0;
  return (
    <div style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:14, marginBottom:10, overflow:"hidden" }}>
      <div onClick={onClick} style={{ padding:"14px 16px", cursor:"pointer" }}>
        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
          <Logo logoUrl={c.logoUrl} domain={c.domain} ticker={c.ticker} name={c.name} size={38} />
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ display:"flex", alignItems:"baseline", gap:6, flexWrap:"wrap" }}>
              <span style={{ fontWeight:600, fontSize:15 }}>{c.name}</span>
              <span style={{ fontFamily:"'DM Mono',monospace", color:C.accent, fontSize:12 }}>{c.ticker}</span>
            </div>
            <div style={{ color:C.muted, fontSize:12, marginTop:1 }}>{c.exchange} · {c.shares} shares · GAV {$(c.purchasePrice)}</div>
          </div>
          <div style={{ textAlign:"right", flexShrink:0 }}>
            <div style={{ fontFamily:"'DM Mono',monospace", fontSize:15, fontWeight:600 }}>{$(c.currentPrice)}</div>
            <div style={{ color:clr(retPct), fontSize:13, fontWeight:600 }}>{pct(retPct)}</div>
          </div>
        </div>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
            <Chip label="Value"     value={$(val)} />
            <Chip label="Portfolio" value={wP.toFixed(1) + "%"} />
            {basketValue > 0 && <Chip label="Basket" value={wB.toFixed(1) + "%"} />}
          </div>
          <MiniSpark data={(c.history || []).slice(-30)} positive={retPct >= 0} />
        </div>
      </div>
      <div style={{ display:"flex", borderTop:`1px solid ${C.border}` }}>
        <button onClick={onEdit}   style={{ flex:1, background:"none", border:"none", padding:"11px", color:C.muted, fontSize:13, borderRight:`1px solid ${C.border}`, cursor:"pointer" }}>✎ Edit</button>
        <button onClick={onDelete} style={{ background:"none", border:"none", padding:"11px 16px", color:C.red, fontSize:13, cursor:"pointer" }}>✕ Remove</button>
      </div>
    </div>
  );
}

function Chip({ label, value }) {
  return (
    <div style={{ background:C.bg, borderRadius:7, padding:"4px 9px", display:"flex", gap:4, alignItems:"center", border:`1px solid ${C.border}` }}>
      <span style={{ fontSize:10, color:C.faint, textTransform:"uppercase", letterSpacing:"0.06em" }}>{label}</span>
      <span style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color:C.text }}>{value}</span>
    </div>
  );
}

function SectionHead({ title, action }) {
  return (
    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
      <span style={{ fontFamily:"'Syne',sans-serif", fontSize:16, fontWeight:700 }}>{title}</span>
      {action}
    </div>
  );
}

function NavItem({ active, onClick, icon, label, right }) {
  return (
    <button onClick={onClick} style={{ display:"flex", alignItems:"center", gap:8, width:"100%", background:active ? C.accentDim : "none", border:`1px solid ${active ? "rgba(59,130,246,.3)" : "transparent"}`, borderRadius:10, padding:"11px 12px", color:active ? C.text : C.muted, fontSize:14, textAlign:"left", marginBottom:4, cursor:"pointer" }}>
      <span style={{ fontSize:12, opacity:.7 }}>{icon}</span>
      <span style={{ flex:1 }}>{label}</span>
      {right}
    </button>
  );
}

function TabBtn({ label, icon, active, onClick }) {
  return (
    <button onClick={onClick} style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:3, background:"none", border:"none", color:active ? C.accent : C.faint, flex:1, fontSize:10, fontWeight:active ? 700 : 400, cursor:"pointer", minHeight:44, justifyContent:"center" }}>
      <span style={{ fontSize:18 }}>{icon}</span>{label}
    </button>
  );
}

function ThematicForm({ onSave, onClose }) {
  const [name, setName] = useState("");
  return (
    <div>
      <div style={{ fontFamily:"'Syne',sans-serif", fontSize:18, fontWeight:800, marginBottom:16 }}>New Thematic Basket</div>
      <input style={{ ...iStyle, marginBottom:14 }} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. AI & Compute, HealthTech…" autoFocus />
      <div style={{ display:"flex", gap:10 }}>
        <button onClick={() => onSave(name)} style={{ flex:1, background:C.accent, border:"none", borderRadius:12, padding:14, color:"#fff", fontWeight:700, fontSize:15, cursor:"pointer" }}>Create</button>
        <button onClick={onClose} style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:12, padding:"14px 18px", color:C.muted, fontWeight:600, fontSize:15, cursor:"pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════════════════════════════════════════════
export default function App() {
  const [companies,  setCompanies]  = useState([]);
  const [thematics,  setThematics]  = useState([]);
  const [view,       setView]       = useState({ page:"dashboard" });
  const [modal,      setModal]      = useState(null);
  const [editTarget, setEditTarget] = useState(null);
  const [menuOpen,   setMenuOpen]   = useState(false);
  const [chartPeriod,setChartPeriod]= useState("3M");
  const [stockPeriod,setStockPeriod]= useState("3M");
  const [themPeriod, setThemPeriod] = useState("3M");
  const [loading,    setLoading]    = useState(false);
  const [toast,      setToast]      = useState({ msg:"", type:"ok" });

  useEffect(() => {
    try {
      const s = localStorage.getItem("pf_v8");
      if (s) { const p = JSON.parse(s); setCompanies(p.companies || []); setThematics(p.thematics || []); }
      else { setCompanies(SEED.map(c => ({ ...c, history:genHistory(c.currentPrice) }))); setThematics(SEED_T); }
    } catch(e) {}
  }, []);

  useEffect(() => { try { localStorage.setItem("pf_v8", JSON.stringify({ companies, thematics })); } catch(e) {} }, [companies, thematics]);

  const showToast = (msg, type = "ok") => { setToast({ msg, type }); setTimeout(() => setToast({ msg:"", type:"ok" }), 3500); };

  const portfolioHistory = (() => {
    if (!companies.length) return [];
    const map = {};
    companies.forEach(c => (c.history || []).forEach(h => { map[h.date] = (map[h.date] || 0) + h.price * c.shares; }));
    return Object.entries(map).sort(([a],[b]) => a.localeCompare(b)).map(([date,price]) => ({ date, price:+price.toFixed(2) }));
  })();

  const thematicHistory = name => {
    const cc = companies.filter(c => c.thematic === name);
    if (!cc.length) return [];
    const map = {};
    cc.forEach(c => (c.history || []).forEach(h => { map[h.date] = (map[h.date] || 0) + h.price * c.shares; }));
    return Object.entries(map).sort(([a],[b]) => a.localeCompare(b)).map(([date,price]) => ({ date, price:+price.toFixed(2) }));
  };

  const totalValue = companies.reduce((s,c) => s + c.shares * (c.currentPrice || 0), 0);
  const totalCost  = companies.reduce((s,c) => s + c.shares * c.purchasePrice, 0);
  const totalRet   = totalValue - totalCost;
  const totalPct   = totalCost > 0 ? totalRet / totalCost * 100 : 0;

  const tMeta = name => {
    const cc   = companies.filter(c => c.thematic === name);
    const val  = cc.reduce((s,c) => s + c.shares * (c.currentPrice || 0), 0);
    const cost = cc.reduce((s,c) => s + c.shares * c.purchasePrice, 0);
    return { cc, val, cost, ret:val-cost, rPct:cost > 0 ? (val-cost)/cost*100 : 0 };
  };

  // ── Live refresh via Finnhub ─────────────────────────────────────────────
  const refresh = async () => {
    if (!companies.length) return;
    setLoading(true);
    try {
      const results = await Promise.allSettled(companies.map(c => fhQuote(c.ticker).then(q => ({ id:c.id, price:q.c }))));
      let ok = 0, fail = 0;
      setCompanies(prev => prev.map(c => {
        const r = results.find(x => x.status === "fulfilled" && x.value.id === c.id);
        if (!r?.value?.price) { fail++; return c; }
        ok++;
        return { ...c, currentPrice:r.value.price, history:pushPrice(c.history, r.value.price) };
      }));
      if (ok === 0) { showToast("API failed — check key in Netlify env vars", "err"); setTimeout(() => setModal("bulkRefresh"), 400); }
      else showToast(`${ok} price${ok === 1 ? "" : "s"} updated ✓`);
    } catch(e) {
      showToast(`Refresh failed: ${e.message}`, "err");
      setTimeout(() => setModal("bulkRefresh"), 400);
    }
    setLoading(false);
  };

  const addStock        = data   => { setCompanies(p => [...p, { ...data, id:Date.now(), history:genHistory(data.currentPrice) }]); showToast(`Added ${data.ticker} ✓`); };
  const saveEdit        = data   => { setCompanies(p => p.map(c => c.id === data.id ? { ...c, ...data, shares:+data.shares, purchasePrice:+data.purchasePrice, currentPrice:+data.currentPrice || c.currentPrice } : c)); setModal(null); };
  const saveBulkPrices  = prices => { setCompanies(prev => prev.map(c => { const np = +prices[c.id]; if (!np || np === c.currentPrice) return c; return { ...c, currentPrice:np, history:pushPrice(c.history, np) }; })); setModal(null); showToast("Prices updated ✓"); };
  const deleteCompany   = id     => setCompanies(p => p.filter(c => c.id !== id));
  const addThematic     = name   => { if (name && !thematics.includes(name)) setThematics(p => [...p, name]); setModal(null); };
  const deleteThematic  = name   => { setThematics(p => p.filter(t => t !== name)); setCompanies(p => p.map(c => c.thematic === name ? { ...c, thematic:"" } : c)); if (view.page === "thematic" && view.name === name) setView({ page:"dashboard" }); };
  const navigate        = (page, extra = {}) => { setView({ page, ...extra }); setMenuOpen(false); };

  const activeStock = view.page === "stock" ? companies.find(c => c.id === view.id) : null;
  const goBack = () => { if (view.page === "stock" && activeStock?.thematic) navigate("thematic", { name:activeStock.thematic }); else navigate("dashboard"); };

  return (
    <div style={{ minHeight:"100vh", background:C.bg, color:C.text, fontFamily:"'DM Sans',sans-serif", maxWidth:600, margin:"0 auto" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Syne:wght@700;800&family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap');
        *{box-sizing:border-box;margin:0;padding:0;}
        button{cursor:pointer;font-family:'DM Sans',sans-serif;}
        input,select{font-family:'DM Sans',sans-serif;}
        ::-webkit-scrollbar{width:4px;} ::-webkit-scrollbar-thumb{background:#30363d;border-radius:2px;}
        @keyframes slideUp{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:none;}}
        @keyframes fadeIn{from{opacity:0}to{opacity:1}}
        @keyframes spin{to{transform:rotate(360deg)}}
        .page{animation:slideUp .22s ease both;}
        .spin{animation:spin .7s linear infinite;display:inline-block;}
      `}</style>

      {/* Top bar */}
      <div style={{ position:"sticky", top:0, zIndex:100, background:"rgba(13,17,23,.94)", backdropFilter:"blur(14px)", borderBottom:`1px solid ${C.border}` }}>
        <div style={{ display:"flex", alignItems:"center", padding:"0 8px" }}>
          {view.page !== "dashboard" && (
            <button onClick={goBack} style={{ background:"none", border:"none", color:C.text, fontSize:26, padding:"14px 14px 14px 10px", lineHeight:1, minWidth:52, minHeight:52, display:"flex", alignItems:"center", justifyContent:"center" }}>‹</button>
          )}
          <span style={{ fontFamily:"'Syne',sans-serif", fontSize:17, fontWeight:800, letterSpacing:"-0.02em", flex:1, padding:view.page === "dashboard" ? "14px 8px" : "0" }}>
            {view.page === "dashboard" ? <>FOLIO<span style={{ color:C.accent }}>.</span></> : view.page === "thematic" ? view.name : activeStock?.ticker}
          </span>
          <button onClick={refresh} disabled={loading}
            style={{ background:"none", border:`1px solid ${loading ? C.border : C.accent}`, borderRadius:20, padding:"7px 13px", color:loading ? C.muted : C.accent, fontSize:13, fontWeight:600, display:"flex", alignItems:"center", gap:5, margin:"0 6px" }}>
            <span className={loading ? "spin" : ""}>↻</span>{loading ? "…" : "Refresh"}
          </button>
          <button onClick={() => setMenuOpen(!menuOpen)}
            style={{ background:menuOpen ? C.surface : "none", border:`1px solid ${menuOpen ? C.border : "transparent"}`, borderRadius:8, padding:"10px 12px", color:C.text, fontSize:18, lineHeight:1, minWidth:44, minHeight:44 }}>
            {menuOpen ? "✕" : "≡"}
          </button>
        </div>
      </div>

      {/* Slide-down menu */}
      {menuOpen && (
        <div style={{ position:"fixed", top:53, left:0, right:0, maxWidth:600, margin:"0 auto", zIndex:99, background:"rgba(13,17,23,.97)", backdropFilter:"blur(14px)", borderBottom:`1px solid ${C.border}`, padding:"10px 14px 16px", animation:"fadeIn .15s ease" }}>
          <NavItem active={view.page === "dashboard"} onClick={() => navigate("dashboard")} icon="▦" label="Dashboard" />
          <div style={{ padding:"10px 8px 4px", fontSize:10, color:C.faint, letterSpacing:"0.1em", textTransform:"uppercase" }}>Thematics</div>
          {thematics.map(t => { const { rPct } = tMeta(t); return (
            <NavItem key={t} active={view.page === "thematic" && view.name === t} onClick={() => navigate("thematic", { name:t })} icon="◈" label={t}
              right={<span style={{ color:clr(rPct), fontFamily:"'DM Mono',monospace", fontSize:12 }}>{pct(rPct)}</span>} />
          ); })}
          <button onClick={() => { setMenuOpen(false); setModal("addThematic"); }}
            style={{ display:"flex", alignItems:"center", gap:8, width:"100%", background:"none", border:`1px dashed ${C.border}`, borderRadius:10, padding:"10px 12px", color:C.faint, fontSize:13, marginTop:6 }}>
            + New Thematic
          </button>
          <button onClick={() => { setMenuOpen(false); setModal("bulkRefresh"); }}
            style={{ display:"flex", alignItems:"center", gap:8, width:"100%", background:"none", border:`1px solid ${C.border}`, borderRadius:10, padding:"10px 12px", color:C.muted, fontSize:13, marginTop:6 }}>
            ✎ Update prices manually
          </button>
        </div>
      )}

      {/* Toast */}
      {toast.msg && (
        <div style={{ position:"fixed", bottom:80, left:"50%", transform:"translateX(-50%)", background:toast.type === "err" ? C.red : C.green, color:"#0d1117", borderRadius:20, padding:"10px 20px", fontWeight:700, fontSize:13, zIndex:400, animation:"fadeIn .2s ease", whiteSpace:"nowrap", maxWidth:"90%" }}>
          {toast.msg}
        </div>
      )}

      <div style={{ paddingBottom:80 }}>

        {/* DASHBOARD */}
        {view.page === "dashboard" && (
          <div className="page">
            <div style={{ padding:"20px 16px 16px", borderBottom:`1px solid ${C.border}` }}>
              <div style={{ fontSize:11, color:C.muted, letterSpacing:"0.07em", textTransform:"uppercase", marginBottom:6 }}>Total Portfolio</div>
              <div style={{ fontFamily:"'Syne',sans-serif", fontSize:38, fontWeight:800, letterSpacing:"-0.03em", marginBottom:5 }}>{$(totalValue)}</div>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ color:clr(totalPct), fontSize:15, fontWeight:600 }}>{totalRet >= 0 ? "+" : ""}{$(totalRet)}</span>
                <span style={{ background:clr(totalPct) + "22", color:clr(totalPct), borderRadius:20, padding:"2px 10px", fontSize:13, fontWeight:600 }}>{pct(totalPct)}</span>
              </div>
            </div>
            <div style={{ padding:"16px 16px 8px", borderBottom:`1px solid ${C.border}` }}>
              <PriceChart history={portfolioHistory} period={chartPeriod} onPeriodChange={setChartPeriod} />
            </div>
            {thematics.length > 0 && (
              <div style={{ padding:"20px 16px 0" }}>
                <SectionHead title="Thematic Baskets" action={<button onClick={() => setModal("addThematic")} style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8, padding:"5px 12px", color:C.muted, fontSize:12, cursor:"pointer" }}>+ Add</button>} />
                {thematics.map(t => {
                  const { cc, val, rPct } = tMeta(t);
                  return (
                    <div key={t} onClick={() => navigate("thematic", { name:t })}
                      style={{ display:"flex", alignItems:"center", gap:12, background:C.surface, border:`1px solid ${C.border}`, borderRadius:14, padding:"14px 16px", marginBottom:10, cursor:"pointer" }}>
                      <div style={{ flex:1 }}>
                        <div style={{ fontFamily:"'Syne',sans-serif", fontSize:15, fontWeight:700, marginBottom:2 }}>{t}</div>
                        <div style={{ color:C.muted, fontSize:12 }}>{cc.length} stocks · {totalValue > 0 ? (val/totalValue*100).toFixed(1) : 0}% of portfolio</div>
                        <div style={{ marginTop:6 }}>
                          <span style={{ fontFamily:"'DM Mono',monospace", fontSize:17, fontWeight:500 }}>{$(val)}</span>
                          <span style={{ marginLeft:8, color:clr(rPct), fontSize:13, fontWeight:600 }}>{pct(rPct)}</span>
                        </div>
                      </div>
                      <MiniSpark data={thematicHistory(t).slice(-30)} positive={rPct >= 0} />
                      <span style={{ color:C.faint, fontSize:20 }}>›</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div style={{ padding:"20px 16px 0" }}>
              <SectionHead title="All Holdings" action={<button onClick={() => setModal("addStock")} style={{ background:C.accent, border:"none", borderRadius:8, padding:"7px 14px", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer" }}>+ Add Stock</button>} />
              {companies.map(c => <StockCard key={c.id} company={c} totalValue={totalValue} basketValue={tMeta(c.thematic || "").val} onClick={() => navigate("stock", { id:c.id })} onEdit={() => { setEditTarget(c); setModal("edit"); }} onDelete={() => deleteCompany(c.id)} />)}
              {!companies.length && <div style={{ textAlign:"center", padding:"40px 0", color:C.faint }}>No holdings yet — tap + Add Stock</div>}
            </div>
          </div>
        )}

        {/* THEMATIC */}
        {view.page === "thematic" && (() => {
          const { cc, val, cost, ret, rPct } = tMeta(view.name);
          return (
            <div className="page">
              <div style={{ padding:"20px 16px 16px", borderBottom:`1px solid ${C.border}` }}>
                <div style={{ fontFamily:"'Syne',sans-serif", fontSize:36, fontWeight:800, letterSpacing:"-0.03em", marginBottom:5 }}>{$(val)}</div>
                <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                  <span style={{ color:clr(rPct), fontSize:15, fontWeight:600 }}>{ret >= 0 ? "+" : ""}{$(ret)}</span>
                  <span style={{ background:clr(rPct)+"22", color:clr(rPct), borderRadius:20, padding:"2px 10px", fontSize:13, fontWeight:600 }}>{pct(rPct)}</span>
                </div>
              </div>
              <div style={{ padding:"16px 16px 8px", borderBottom:`1px solid ${C.border}` }}>
                <PriceChart history={thematicHistory(view.name)} period={themPeriod} onPeriodChange={setThemPeriod} gavLine={cost} />
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", borderBottom:`1px solid ${C.border}` }}>
                {[["Cost Basis",$(cost)],["Ptf Weight",(totalValue>0?val/totalValue*100:0).toFixed(1)+"%"],["Holdings",cc.length+" stocks"]].map(([l,v]) => (
                  <div key={l} style={{ padding:"13px 14px", borderRight:`1px solid ${C.border}` }}>
                    <div style={{ fontSize:10, color:C.muted, marginBottom:4, textTransform:"uppercase", letterSpacing:"0.06em" }}>{l}</div>
                    <div style={{ fontFamily:"'DM Mono',monospace", fontSize:13, fontWeight:500 }}>{v}</div>
                  </div>
                ))}
              </div>
              <div style={{ padding:"16px 16px 0" }}>
                <SectionHead title="Holdings" action={<button onClick={() => setModal("addStock")} style={{ background:C.accent, border:"none", borderRadius:8, padding:"7px 14px", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer" }}>+ Add</button>} />
                {cc.map(c => <StockCard key={c.id} company={c} totalValue={totalValue} basketValue={val} onClick={() => navigate("stock", { id:c.id })} onEdit={() => { setEditTarget(c); setModal("edit"); }} onDelete={() => deleteCompany(c.id)} />)}
                <button onClick={() => deleteThematic(view.name)} style={{ width:"100%", background:"none", border:`1px solid rgba(240,74,104,.25)`, borderRadius:10, padding:"11px", color:C.red, fontSize:13, cursor:"pointer", marginTop:8 }}>Delete "{view.name}" Basket</button>
              </div>
            </div>
          );
        })()}

        {/* STOCK DETAIL */}
        {view.page === "stock" && activeStock && (() => {
          const c = activeStock;
          const val    = c.shares * (c.currentPrice || 0);
          const cost   = c.shares * c.purchasePrice;
          const ret    = val - cost;
          const retPct = cost > 0 ? ret / cost * 100 : 0;
          const { val:bVal } = tMeta(c.thematic || "");
          const wP = totalValue > 0 ? val / totalValue * 100 : 0;
          const wB = bVal > 0 ? val / bVal * 100 : 0;
          const hist  = c.history || [];
          const slice = hist.slice(-(DAYS[stockPeriod] || 90));
          const pFirst = slice[0]?.price || c.currentPrice;
          const pRet   = pFirst > 0 ? (c.currentPrice - pFirst) / pFirst * 100 : 0;
          return (
            <div className="page">
              <div style={{ padding:"20px 16px 16px", borderBottom:`1px solid ${C.border}` }}>
                <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:14 }}>
                  <Logo logoUrl={c.logoUrl} domain={c.domain} ticker={c.ticker} name={c.name} size={52} />
                  <div>
                    <div style={{ fontFamily:"'Syne',sans-serif", fontSize:17, fontWeight:800 }}>{c.name}</div>
                    <div style={{ color:C.muted, fontSize:13 }}>{c.ticker} · {c.exchange}</div>
                  </div>
                </div>
                <div style={{ fontFamily:"'Syne',sans-serif", fontSize:42, fontWeight:800, letterSpacing:"-0.03em", lineHeight:1, marginBottom:7 }}>{$(c.currentPrice)}</div>
                <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                  <span style={{ color:clr(pRet), fontSize:14, fontWeight:600 }}>{c.currentPrice - pFirst >= 0 ? "+" : ""}{$(c.currentPrice - pFirst)}</span>
                  <span style={{ background:clr(pRet)+"22", color:clr(pRet), borderRadius:20, padding:"2px 10px", fontSize:13, fontWeight:600 }}>{pct(pRet)}</span>
                  <span style={{ color:C.faint, fontSize:12 }}>this period</span>
                </div>
              </div>
              <div style={{ padding:"16px 16px 8px", borderBottom:`1px solid ${C.border}` }}>
                <PriceChart history={hist} period={stockPeriod} onPeriodChange={setStockPeriod} gavLine={c.purchasePrice} />
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr" }}>
                {[["Shares",c.shares],["Avg Buy (GAV)",$(c.purchasePrice)],["Total Value",$(val)],["Total Return",<span style={{color:clr(retPct)}}>{ret>=0?"+":""}{$(ret)}</span>],["Return %",<span style={{color:clr(retPct)}}>{pct(retPct)}</span>],["Portfolio Wt",wP.toFixed(1)+"%"],["Basket Wt",wB.toFixed(1)+"%"],["Thematic",c.thematic||"—"]].map(([l,v]) => (
                  <div key={l} style={{ padding:"13px 16px", borderRight:`1px solid ${C.border}`, borderBottom:`1px solid ${C.border}` }}>
                    <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:4 }}>{l}</div>
                    <div style={{ fontFamily:"'DM Mono',monospace", fontSize:14, fontWeight:500 }}>{v}</div>
                  </div>
                ))}
              </div>
              <div style={{ padding:"16px", display:"flex", gap:10 }}>
                <button onClick={() => { setEditTarget(c); setModal("edit"); }} style={{ flex:1, background:C.surface, border:`1px solid ${C.border}`, borderRadius:12, padding:14, color:C.text, fontWeight:600, fontSize:14, cursor:"pointer" }}>✎ Edit Position</button>
                <button onClick={() => { deleteCompany(c.id); navigate("dashboard"); }} style={{ background:"none", border:`1px solid rgba(240,74,104,.3)`, borderRadius:12, padding:"14px 18px", color:C.red, fontWeight:600, fontSize:14, cursor:"pointer" }}>✕</button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Bottom tabs */}
      <div style={{ position:"fixed", bottom:0, left:"50%", transform:"translateX(-50%)", width:"100%", maxWidth:600, background:"rgba(13,17,23,.96)", backdropFilter:"blur(14px)", borderTop:`1px solid ${C.border}`, display:"flex", justifyContent:"space-around", padding:"10px 0 18px", zIndex:100 }}>
        <TabBtn label="Portfolio" icon="▦" active={view.page === "dashboard"} onClick={() => navigate("dashboard")} />
        {thematics.slice(0, 3).map(t => <TabBtn key={t} label={t.length > 9 ? t.slice(0, 9)+"…" : t} icon="◈" active={view.page === "thematic" && view.name === t} onClick={() => navigate("thematic", { name:t })} />)}
      </div>

      {/* Modals */}
      {modal === "addStock"    && <Sheet onClose={() => setModal(null)}><AddStock thematics={thematics} defaultThematic={view.page === "thematic" ? view.name : ""} onAdd={addStock} onClose={() => setModal(null)} /></Sheet>}
      {modal === "edit"        && editTarget && <Sheet onClose={() => setModal(null)}><EditHolding company={editTarget} thematics={thematics} onSave={saveEdit} onClose={() => setModal(null)} /></Sheet>}
      {modal === "addThematic" && <Sheet onClose={() => setModal(null)}><ThematicForm onSave={addThematic} onClose={() => setModal(null)} /></Sheet>}
      {modal === "bulkRefresh" && <Sheet onClose={() => setModal(null)}><BulkRefresh companies={companies} onSave={saveBulkPrices} onClose={() => setModal(null)} /></Sheet>}
    </div>
  );
}
