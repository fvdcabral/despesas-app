const { useState, useEffect } = React;

const MONTHS = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho",
  "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

const LS = {
  get:(k,fb)=>{ try{ const v=localStorage.getItem(k); return v?JSON.parse(v):fb; }catch{ return fb; } },
  set:(k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch{} }
};

const fmtKpi = v => {
  const a=Math.abs(v||0), sg=v<0?"-":"";
  if(a>=1e6) return `${sg}R$ ${(a/1e6).toFixed(2).replace(".",",")} mi`;
  if(a>=1e5) return `${sg}R$ ${Math.round(a/1e3)} mil`;
  return fmtBRL(v);
};
const fmtBRL = v => new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(v||0);

// Currency input: armazena centavos como string, exibe formatado em pt-BR
// Ex: digitar "150" → "R$ 1,50" | "15000" → "R$ 150,00"
function CurrencyInput({value, onChange, placeholder="R$ 0,00", style:st}){
  // value é float (ex: 29.90). Convertemos para centavos ao inicializar.
  const [raw,setRaw] = useState(()=> value ? String(Math.round(value*100)) : "");
  const display = raw===""?"": new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(parseInt(raw||"0")/100);
  const handleChange = e => {
    const digits = e.target.value.replace(/\D/g,"");
    setRaw(digits);
    onChange(digits===""?"":(parseInt(digits)/100));
  };
  return <input style={st} inputMode="numeric" value={display} onChange={handleChange} placeholder={placeholder}/>;
}
const fmtDate = d => { if(!d) return ""; return new Date(d+"T12:00:00").toLocaleDateString("pt-BR"); };
const monthKey = (y,m) => `${y}-${String(m+1).padStart(2,"0")}`;
const todayStr = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const daysUntil = day => { const n=new Date(); const d=new Date(n.getFullYear(),n.getMonth(),day); if(d<n) d.setMonth(d.getMonth()+1); return Math.ceil((d-n)/86400000); };

const DEFAULT_CATEGORIES = [
  {id:"cat-moradia",     name:"Moradia",     color:"var(--danger)"},
  {id:"cat-alimentacao", name:"Alimentação", color:"var(--warning)"},
  {id:"cat-transporte",  name:"Transporte",  color:"var(--info-strong)"},
  {id:"cat-lazer",       name:"Lazer",       color:"var(--accent-soft)"},
  {id:"cat-saude",       name:"Saúde",       color:"var(--success)"},
  {id:"cat-outros",      name:"Outros",      color:"var(--text-muted)"},
];
const CATEGORY_COLORS = ["var(--danger)","#fb923c","var(--warning)","#a3e635","var(--success)","#22d3ee","var(--info-strong)","var(--accent-soft)","var(--accent-soft)","#e879f9","#f472b6","var(--text-muted)"];

const isActiveInMonth = (exp, year, month) => {
  const mk = `${year}-${String(month+1).padStart(2,"0")}`;
  if(exp.type === "single") return exp.yearMonth === mk;
  if(exp.skipMonths && exp.skipMonths.includes(mk)) return false;
  if(exp.endYearMonth && mk > exp.endYearMonth) return false;
  const start = exp.startYearMonth || "2020-01";
  const [sy,sm] = start.split("-").map(Number);
  const diff = (year-sy)*12 + (month-(sm-1));
  if(diff < 0) return false;
  if(exp.type === "parceled") return diff < (exp.repetitions||1) && diff % (exp.every||1) === 0;
  return diff % (exp.every||1) === 0;
};

const isIncomeActiveInMonth = (inc, year, month) => {
  const t = inc.type || "single";
  const mk = `${year}-${String(month+1).padStart(2,"0")}`;
  if(t === "single") return inc.yearMonth === mk;
  if(inc.skipMonths && inc.skipMonths.includes(mk)) return false;
  if(inc.endYearMonth && mk > inc.endYearMonth) return false;
  const start = inc.startYearMonth || inc.yearMonth || "2020-01";
  const [sy,sm] = start.split("-").map(Number);
  const diff = (year-sy)*12 + (month-(sm-1));
  if(diff < 0) return false;
  if(t === "parceled") return diff < (inc.repetitions||1) && diff % (inc.every||1) === 0;
  return diff % (inc.every||1) === 0;
};

// Retorna o mês anterior a mk (formato YYYY-MM). Ex: "2026-01" → "2025-12"
const prevMonthKey = (mk) => {
  const [y,m] = mk.split("-").map(Number);
  if(m === 1) return `${y-1}-12`;
  return `${y}-${String(m-1).padStart(2,"0")}`;
};

const incomeParcelIndex = (inc, year, month) => {
  if((inc.type||"single") === "single") return null;
  const start = inc.startYearMonth || inc.yearMonth || "2020-01";
  const [sy,sm] = start.split("-").map(Number);
  const diff = (year-sy)*12 + (month-(sm-1));
  return Math.floor(diff/(inc.every||1)) + 1;
};

// Parser de extrato em CSV/TSV. Detecta separador (tab, ;, ,) e mapeia colunas
// pelo nome (date/data, title/description/estabelecimento/histórico, amount/valor).
// Retorna {transactions:[{date:"YYYY-MM-DD",description,amount}], skippedPayment, skippedCredit, errors:[]}.
const parseStatementCSV = (text) => {
  const out = {transactions:[],skippedPayment:0,skippedCredit:0,errors:[]};
  const rawLines = text.split(/\r?\n/).filter(l=>l.trim().length>0);
  if(rawLines.length < 2){ out.errors.push("Arquivo vazio ou sem linhas suficientes."); return out; }
  const first = rawLines[0];
  const sep = first.includes("\t") ? "\t" : (first.includes(";") ? ";" : ",");
  const split = l => l.split(sep).map(c=>c.trim().replace(/^"|"$/g,""));
  const header = split(rawLines[0]).map(h=>h.toLowerCase());
  const dateNames = ["date","data"];
  const titleNames = ["title","description","descrição","descricao","estabelecimento","historico","histórico","memo"];
  const amountNames = ["amount","valor","value"];
  let dateIdx=-1,titleIdx=-1,amountIdx=-1;
  header.forEach((h,i)=>{
    if(dateIdx<0 && dateNames.includes(h)) dateIdx=i;
    if(titleIdx<0 && titleNames.includes(h)) titleIdx=i;
    if(amountIdx<0 && amountNames.includes(h)) amountIdx=i;
  });
  if(dateIdx<0||titleIdx<0||amountIdx<0){
    out.errors.push("Não achei as colunas. Cabeçalho deve conter 'date'/'data', 'title'/'description'/'estabelecimento' e 'amount'/'valor'.");
    return out;
  }
  for(let i=1;i<rawLines.length;i++){
    const cols = split(rawLines[i]);
    const dateRaw=(cols[dateIdx]||"").trim();
    const title=(cols[titleIdx]||"").trim();
    const amountRaw=(cols[amountIdx]||"").trim();
    if(!dateRaw||!title||amountRaw==="") continue;
    let date;
    if(/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) date=dateRaw;
    else if(/^\d{2}\/\d{2}\/\d{4}$/.test(dateRaw)){ const[d,m,y]=dateRaw.split("/"); date=`${y}-${m}-${d}`; }
    else if(/^\d{2}\/\d{2}\/\d{2}$/.test(dateRaw)){ const[d,m,y]=dateRaw.split("/"); date=`20${y}-${m}-${d}`; }
    else continue;
    let amount;
    if(/^-?\d+(\.\d+)?$/.test(amountRaw)) amount=parseFloat(amountRaw);
    else amount=parseFloat(amountRaw.replace(/\./g,"").replace(",","."));
    if(isNaN(amount)) continue;
    if(/^pagamento\s+(de\s+fatura|recebido)/i.test(title)){ out.skippedPayment++; continue; }
    if(amount<0){ out.skippedCredit++; continue; }
    out.transactions.push({date,description:title,amount});
  }
  return out;
};

// ── Icons ─────────────────────────────────────────────────────────────────────
const Ic = {
  Plus:()=><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  Check:()=><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>,
  Edit:()=><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>,
  Trash:()=><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>,
  ChevL:()=><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>,
  ChevR:()=><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="9 18 15 12 9 6"/></svg>,
  ChevD:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>,
  X:()=><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  Bank:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 9l9-6 9 6"/><line x1="9" y1="9" x2="9" y2="21"/><line x1="15" y1="9" x2="15" y2="21"/></svg>,
  Income:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>,
  Dash:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>,
  List:()=><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>,
  All:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>,
  IncNav:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>,
  ExpNav:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/><line x1="6" y1="15" x2="10" y2="15"/></svg>,
  Eye:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>,
  EyeOff:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>,
  Home:()=><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>,
  Sliders:()=><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.5" fill="var(--surface)"/><circle cx="15" cy="17" r="2.5" fill="var(--surface)"/></svg>,
  LockS:()=><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>,
  Sun:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M4.93 19.07l1.41-1.41"/><path d="M17.66 6.34l1.41-1.41"/></svg>,
  Moon:()=><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>,
  Lock:()=><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>,
  Logo:()=><svg width="28" height="28" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#lg1)"/>
    <path d="M16 24L10 32L16 40" stroke="rgba(255,255,255,0.3)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M48 24L54 32L48 40" stroke="rgba(255,255,255,0.3)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M24 18H40C41.1 18 42 18.9 42 20V21" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M24 18V46" stroke="white" strokeWidth="3.5" strokeLinecap="round"/>
    <path d="M24 33H36" stroke="white" strokeWidth="3.5" strokeLinecap="round"/>
    <circle cx="42" cy="21" r="2.5" fill="white" opacity="0.8"/>
    <circle cx="36" cy="33" r="2.5" fill="white" opacity="0.8"/>
    <circle cx="24" cy="46" r="2.5" fill="white" opacity="0.8"/>
    <path d="M42 23.5V28C42 29.1 41.1 30 40 30H38.5" stroke="rgba(255,255,255,0.4)" strokeWidth="1.5" strokeLinecap="round"/>
    <path d="M36 35.5V41C36 42.1 35.1 43 34 43H27" stroke="rgba(255,255,255,0.4)" strokeWidth="1.5" strokeLinecap="round"/>
    <defs><linearGradient id="lg1" x1="2" y1="2" x2="62" y2="62" gradientUnits="userSpaceOnUse">
      <stop stopColor="#3B82F6"/><stop offset="0.5" stopColor="#6366F1"/><stop offset="1" stopColor="#8B5CF6"/>
    </linearGradient></defs>
  </svg>,
};

// ── Shared styles ─────────────────────────────────────────────────────────────
const F = {
  width:"100%",backgroundColor:"var(--surface-2)",border:"1.5px solid var(--border)",
  borderRadius:14,padding:"13px 14px",minHeight:50,lineHeight:"20px",color:"var(--text)",fontSize:16,
  outline:"none",boxSizing:"border-box",WebkitAppearance:"none",appearance:"none",display:"block",minWidth:0,
};
const L = {color:"var(--text-muted)",fontSize:13,fontWeight:600,marginBottom:6,display:"block"};
// Botão: cor sólida (primeira cor do par recebido), texto com contraste no tema atual
const Btn = (g="var(--accent),var(--accent-2)") => ({border:"none",borderRadius:15,padding:"0 16px",minHeight:52,color:"var(--on-accent)",fontSize:16,fontWeight:650,cursor:"pointer",width:"100%",background:g.split(",")[0]});
const Card = (b="var(--border)") => ({background:"var(--surface)",borderRadius:18,padding:"14px 16px",border:`1px solid ${b}`,boxShadow:"var(--shadow)"});

// ── FilterChip ────────────────────────────────────────────────────────────────
const CHIP_BG_MAP = {
  "var(--danger)": "var(--danger-bg)",
  "var(--danger-strong)": "var(--danger-bg)",
  "var(--success)": "var(--success-bg)",
  "var(--success-strong)": "var(--success-bg)",
  "var(--warning)": "var(--warning-bg)",
  "var(--warning-strong)": "var(--warning-bg)",
  "var(--info)": "var(--info-bg)",
  "var(--info-strong)": "var(--info-bg)",
  "var(--accent-soft)": "var(--accent-bg)",
  "var(--accent)": "var(--accent-bg)",
  "var(--accent-2)": "var(--accent-bg)",
};
function FilterChip({label,active,onClick,color}){
  const c = color || "var(--accent-soft)";
  const bg = c.startsWith("#") ? c+"22" : (CHIP_BG_MAP[c] || "var(--accent-bg)");
  return(
    <button onClick={onClick} style={{
      flexShrink:0,border:active?`1.5px solid ${c}`:"1px solid var(--border)",
      background:active?bg:"var(--surface)",color:active?c:"var(--text-muted)",
      borderRadius:999,height:36,padding:"0 14px",fontSize:14,fontWeight:600,cursor:"pointer",
      whiteSpace:"nowrap"
    }}>{label}</button>
  );
}

function Accordion({title,count,defaultOpen,storageKey,children,action}){
  const [open,setOpen] = useState(()=>{
    if(storageKey){ const v=LS.get("acc-"+storageKey,null); if(v!==null) return v; }
    return !!defaultOpen;
  });
  const toggle = () => setOpen(o=>{ const nv=!o; if(storageKey) LS.set("acc-"+storageKey,nv); return nv; });
  return(
    <div style={{marginBottom:12}}>
      <div role="button" tabIndex={0} onClick={toggle} onKeyDown={e=>{ if(e.key==="Enter"||e.key===" "){e.preventDefault();toggle();} }} style={{
        width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,
        background:"var(--surface)",border:"1px solid var(--border)",borderRadius:16,
        padding:"12px 14px",cursor:"pointer",color:"var(--text)",boxShadow:"var(--shadow)",minHeight:52
      }}>
        <span style={{display:"flex",alignItems:"center",gap:9,fontSize:16,fontWeight:650}}>
          {title}
          {count!==undefined&&<span className="count">{count}</span>}
        </span>
        <span style={{display:"flex",alignItems:"center",gap:10}}>
          {action}
          <span style={{color:"var(--text-muted)",lineHeight:0,transition:"transform .18s",transform:open?"rotate(180deg)":"rotate(0)"}}><Ic.ChevD/></span>
        </span>
      </div>
      {open&&<div style={{marginTop:10}}>{children}</div>}
    </div>
  );
}

// ── Modal ─────────────────────────────────────────────────────────────────────
function Modal({open,onClose,title,children}){
  useEffect(()=>{
    if(!open) return;
    const h=e=>{ if(e.key==="Escape") onClose(); };
    window.addEventListener("keydown",h);
    return ()=>window.removeEventListener("keydown",h);
  },[open]);
  if(!open) return null;
  return(
    <div className="backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}>
        <div className="grab"/>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><Ic.X/></button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ── PIN Screen ────────────────────────────────────────────────────────────────
function PinScreen({mode,onSuccess,storedPin,storedWord}){
  const [pin,setPin]=useState("");
  const [step,setStep]=useState(mode==="setup"?"create":"enter");
  const [firstPin,setFirstPin]=useState("");
  const [word,setWord]=useState("");
  const [wordInput,setWordInput]=useState("");
  const [newPin,setNewPin]=useState("");
  const [err,setErr]=useState("");

  const press = d => {
    if(d==="⌫"){ setPin(p=>p.slice(0,-1)); setErr(""); return; }
    if(pin.length>=6) return;
    const np=pin+d;
    setPin(np);
    if(np.length===6){
      setTimeout(()=>{
        if(step==="create"){ setFirstPin(np); setPin(""); setStep("confirm"); }
        else if(step==="confirm"){
          if(np===firstPin){ setStep("word"); setPin(""); }
          else{ setErr("PINs diferentes"); setPin(""); }
        }
        else if(step==="enter"){
          if(np===storedPin) onSuccess();
          else{ setErr("PIN incorreto"); setPin(""); }
        }
        else if(step==="newpin"){ setNewPin(np); setPin(""); setStep("newconfirm"); }
        else if(step==="newconfirm"){
          if(np===newPin) onSuccess(newPin, wordInput);
          else{ setErr("PINs diferentes"); setPin(""); }
        }
      },80);
    }
  };

  const titles = {create:"Crie seu PIN",confirm:"Confirme o PIN",enter:"Bem-vindo",newpin:"Novo PIN",newconfirm:"Confirme o PIN"};
  const subs = {create:"Escolha um PIN de 6 dígitos",confirm:"Digite novamente para confirmar",enter:"Digite seu PIN de 6 dígitos",newpin:"Escolha um novo PIN",newconfirm:"Digite novamente"};

  const forceRefresh = async () => {
    if(!confirm("Limpar cache e atualizar o app agora? Seus dados (PIN, despesas, receitas) não são apagados.")) return;
    try{
      if("serviceWorker" in navigator){
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r=>r.unregister()));
      }
      if("caches" in window){
        const keys = await caches.keys();
        await Promise.all(keys.map(k=>caches.delete(k)));
      }
      location.reload();
    }catch(e){ alert("Erro ao limpar cache: "+e.message); }
  };
  return(
    <div style={{minHeight:"100vh",background:"var(--bg)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"32px 24px",position:"relative"}}>
      <button onClick={forceRefresh} aria-label="Limpar cache e atualizar"
        style={{position:"absolute",top:"calc(14px + env(safe-area-inset-top,0px))",right:14,background:"var(--surface)",border:"1.5px solid var(--border)",borderRadius:9,padding:"5px 7px",cursor:"pointer",color:"var(--text-muted)",lineHeight:0,opacity:0.6}}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
      </button>
      <div style={{marginBottom:28,display:"flex",flexDirection:"column",alignItems:"center",gap:10}}>
        <Ic.Logo/>
        <span style={{fontSize:20,color:"var(--text)",letterSpacing:0.5}}>FSoluções · Despesas</span>
      </div>

      {step==="word"?(
        <div style={{width:"100%",maxWidth:320}}>
          <div style={{fontSize:20,color:"var(--text)",marginBottom:6,textAlign:"center"}}>Palavra-chave secreta</div>
          <div style={{color:"var(--text-muted)",fontSize:13,marginBottom:20,textAlign:"center"}}>Usada para recuperar acesso se esquecer o PIN</div>
          <label style={L}>Palavra-chave</label>
          <input style={F} value={word} onChange={e=>setWord(e.target.value)} placeholder="Ex: nome do pet, cidade natal..." autoCapitalize="none"/>
          {err&&<div style={{color:"var(--danger)",fontSize:13,marginTop:8,textAlign:"center"}}>{err}</div>}
          <button onClick={()=>{ if(!word.trim()){setErr("Informe a palavra-chave");return;} onSuccess(firstPin,word.trim().toLowerCase()); }} style={{...Btn(),marginTop:16}}>Salvar e Entrar</button>
        </div>
      ):step==="recover"?(
        <div style={{width:"100%",maxWidth:320}}>
          <div style={{fontSize:20,color:"var(--text)",marginBottom:6,textAlign:"center"}}>Recuperar acesso</div>
          <div style={{color:"var(--text-muted)",fontSize:13,marginBottom:20,textAlign:"center"}}>Digite sua palavra-chave secreta</div>
          <label style={L}>Palavra-chave</label>
          <input style={F} value={wordInput} onChange={e=>setWordInput(e.target.value)} placeholder="Sua palavra secreta..." autoCapitalize="none"/>
          {err&&<div style={{color:"var(--danger)",fontSize:13,marginTop:8,textAlign:"center"}}>{err}</div>}
          <button onClick={()=>{ if(wordInput.trim().toLowerCase()===storedWord){setStep("newpin");setErr("");}else setErr("Palavra-chave incorreta"); }} style={{...Btn(),marginTop:16}}>Verificar</button>
          <button onClick={()=>{setStep("enter");setErr("");}} style={{background:"none",border:"none",color:"var(--text-muted)",cursor:"pointer",fontSize:13,marginTop:12,width:"100%"}}>Voltar</button>
        </div>
      ):(
        <>
          <div style={{color:"var(--text-dim)",marginBottom:8,lineHeight:0}}><Ic.Lock/></div>
          <div style={{fontSize:20,color:"var(--text)",marginBottom:4,textAlign:"center"}}>{titles[step]}</div>
          <div style={{color:"var(--text-muted)",fontSize:13,marginBottom:24,textAlign:"center"}}>{subs[step]}</div>
          <div style={{display:"flex",gap:14,marginBottom:20,animation:err?"shake .3s ease":undefined}}>
            {[0,1,2,3,4,5].map(i=>(
              <div key={i} style={{width:14,height:14,borderRadius:"50%",background:pin.length>i?"var(--accent-2)":"var(--border)",border:`2px solid ${pin.length>i?"var(--accent-2)":"var(--border-strong)"}`,transition:"all .15s"}}/>
            ))}
          </div>
          {err&&<div style={{color:"var(--danger)",fontSize:13,marginBottom:14,textAlign:"center"}}>{err}</div>}
          <div style={{display:"grid",gridTemplateColumns:"repeat(3,80px)",gap:12}}>
            {[1,2,3,4,5,6,7,8,9,"⌫",0,"✓"].map((d,i)=>(
              <button key={i} onClick={()=>press(String(d)==="✓"?"✓":String(d)==="⌫"?"⌫":String(d))} style={{
                height:72,background:d==="✓"?"var(--bg-alt)":"var(--surface)",
                border:`1.5px solid ${d==="✓"?"var(--accent-2)":"var(--border)"}`,
                borderRadius:18,fontSize:d==="⌫"?18:d==="✓"?20:24,fontWeight:600,
                color:d==="✓"?"var(--accent-2)":"var(--text)",cursor:"pointer",
                display:"flex",alignItems:"center",justifyContent:"center"
              }}>{d}</button>
            ))}
          </div>
          {step==="enter"&&<button onClick={()=>setStep("recover")} style={{background:"none",border:"none",color:"var(--text-muted)",cursor:"pointer",fontSize:13,marginTop:20}}>Esqueci meu PIN</button>}
        </>
      )}
    </div>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────
function ExpenseForm({initial,accounts,categories,defaultMK,onSave}){
  const [f,setF]=useState(()=>initial?{...initial}:{description:"",amount:"",type:"recurring",dueDay:String(new Date().getDate()),date:todayStr(),every:"1",repetitions:"2",startYearMonth:defaultMK,accountId:"",categoryId:"cat-outros",notes:""});
  const [err,setErr]=useState("");
  const s=(k,v)=>setF(p=>({...p,[k]:v}));
  const setType=newT=>setF(p=>{
    const next={...p,type:newT};
    if(newT==="single"&&!next.date) next.date=todayStr();
    if(newT!=="single"&&!next.dueDay) next.dueDay=String(new Date().getDate());
    if(newT!=="single"&&!next.startYearMonth) next.startYearMonth=defaultMK;
    return next;
  });
  const t = f.type || "recurring";
  const save=()=>{
    if(!f.description.trim()){setErr("Informe a descrição");return;}
    if(!f.amount){setErr("Informe o valor");return;}
    const base={...f,id:f.id||Date.now().toString(),amount:parseFloat(f.amount)||0,accountId:f.accountId||"",categoryId:f.categoryId||"cat-outros",notes:(f.notes||"").slice(0,255)};
    if(t==="single"){
      if(!f.date){setErr("Informe a data");return;}
      const day=parseInt(f.date.substring(8,10));
      const ym=f.date.substring(0,7);
      setErr("");
      onSave({...base,type:"single",dueDay:day,yearMonth:ym,startYearMonth:ym});
    }else{
      if(!f.dueDay){setErr("Informe o dia de vencimento");return;}
      const day=parseInt(f.dueDay);
      if(isNaN(day)||day<1||day>31){setErr("Dia inválido (1–31)");return;}
      setErr("");
      onSave({...base,type:t,dueDay:day,every:parseInt(f.every)||1,repetitions:parseInt(f.repetitions)||1});
    }
  };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div><label style={L}>Descrição</label><input style={F} value={f.description} onChange={e=>s("description",e.target.value)} placeholder="Ex: Netflix, Aluguel, mercado..."/></div>
      <div><label style={L}>Tipo</label>
        <select style={F} value={t} onChange={e=>setType(e.target.value)}>
          <option value="single">Única</option>
          <option value="recurring">Recorrente (sem prazo)</option>
          <option value="parceled">Parcelada / repetições fixas</option>
        </select>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={L}>Valor</label><CurrencyInput style={F} value={f.amount} onChange={v=>s("amount",v)}/></div>
        {t==="single"?(
          <div><label style={L}>Data</label><input style={F} type="date" value={f.date||todayStr()} onChange={e=>s("date",e.target.value)}/></div>
        ):(
          <div><label style={L}>Dia vencimento *</label><input style={{...F,borderColor:!f.dueDay?"var(--border-strong)":undefined}} type="number" inputMode="numeric" min="1" max="31" value={f.dueDay} onChange={e=>s("dueDay",e.target.value)} placeholder="Ex: 10"/></div>
        )}
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13,marginTop:-6}}>{err}</div>}
      {t==="parceled"&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={L}>Nº repetições</label><input style={F} type="number" inputMode="numeric" min="1" value={f.repetitions} onChange={e=>s("repetitions",e.target.value)}/></div>
          <div><label style={L}>Mês inicial</label><input style={F} type="month" value={f.startYearMonth} onChange={e=>s("startYearMonth",e.target.value)}/></div>
        </div>
      )}
      {t==="recurring"&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={L}>Periodicidade</label>
            <select style={F} value={f.every} onChange={e=>s("every",e.target.value)}>
              <option value="1">Mensal</option><option value="2">Bimestral</option>
              <option value="3">Trimestral</option><option value="6">Semestral</option>
              <option value="12">Anual</option>
            </select>
          </div>
          {parseInt(f.every)>1&&<div><label style={L}>Mês inicial</label><input style={F} type="month" value={f.startYearMonth} onChange={e=>s("startYearMonth",e.target.value)}/></div>}
        </div>
      )}
      <div><label style={L}>Categoria</label>
        <select style={F} value={f.categoryId||"cat-outros"} onChange={e=>s("categoryId",e.target.value)}>
          {(categories||DEFAULT_CATEGORIES).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {accounts.length>0&&<div><label style={L}>Conta (opcional)</label>
        <select style={F} value={f.accountId} onChange={e=>s("accountId",e.target.value)}>
          <option value="">— Selecionar depois —</option>
          {accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>}
      <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:6}}>
          <label style={{...L,marginBottom:0}}>Observação (opcional)</label>
          <span style={{fontSize:10,color:(f.notes||"").length>240?"var(--warning)":"var(--text-dim)",fontWeight:600}}>{(f.notes||"").length}/255</span>
        </div>
        <textarea style={{...F,minHeight:70,resize:"vertical",fontFamily:"inherit",lineHeight:1.4}} maxLength={255} value={f.notes||""} onChange={e=>s("notes",e.target.value.slice(0,255))} placeholder="Ex: cartão do crédito no final 1234, dividir com fulano..."/>
      </div>
      <button onClick={save} style={Btn()}>{initial?"Salvar Alterações":"Adicionar Despesa"}</button>
    </div>
  );
}

function IncomeForm({initial,accounts,defaultMK,onSave}){
  const [f,setF]=useState(initial||{description:"",amount:"",type:"single",date:todayStr(),dueDay:String(new Date().getDate()),every:"1",repetitions:"2",startYearMonth:defaultMK,accountId:"",yearMonth:defaultMK});
  const [err,setErr]=useState("");
  const s=(k,v)=>setF(p=>({...p,[k]:v}));
  const t = f.type || "single";
  const save=()=>{
    if(!f.description.trim()){setErr("Informe a descrição");return;}
    if(!f.amount){setErr("Informe o valor");return;}
    if(t==="single"){
      if(!f.date){setErr("Informe a data");return;}
      setErr("");
      onSave({...f,type:"single",id:f.id||Date.now().toString(),amount:parseFloat(f.amount)||0,yearMonth:f.date.substring(0,7)});
    }else{
      if(!f.dueDay){setErr("Informe o dia de recebimento");return;}
      const day=parseInt(f.dueDay);
      if(isNaN(day)||day<1||day>31){setErr("Dia inválido (1–31)");return;}
      const start=f.startYearMonth||defaultMK;
      setErr("");
      onSave({...f,type:t,id:f.id||Date.now().toString(),amount:parseFloat(f.amount)||0,dueDay:day,every:parseInt(f.every)||1,repetitions:parseInt(f.repetitions)||1,startYearMonth:start,yearMonth:start});
    }
  };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div><label style={L}>Descrição</label><input style={F} value={f.description} onChange={e=>s("description",e.target.value)} placeholder="Ex: Salário, Freelance..."/></div>
      <div><label style={L}>Tipo</label>
        <select style={F} value={t} onChange={e=>s("type",e.target.value)}>
          <option value="single">Única</option>
          <option value="recurring">Recorrente (sem prazo)</option>
          <option value="parceled">Parcelada / Nº recebimentos</option>
        </select>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={L}>Valor</label><CurrencyInput style={F} value={f.amount} onChange={v=>s("amount",v)}/></div>
        {t==="single"?(
          <div><label style={L}>Data</label><input style={F} type="date" value={f.date} onChange={e=>s("date",e.target.value)}/></div>
        ):(
          <div><label style={L}>Dia recebimento *</label><input style={{...F,borderColor:!f.dueDay?"var(--border-strong)":undefined}} type="number" inputMode="numeric" min="1" max="31" value={f.dueDay} onChange={e=>s("dueDay",e.target.value)} placeholder="Ex: 5"/></div>
        )}
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13,marginTop:-6}}>{err}</div>}
      {t==="parceled"&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={L}>Nº recebimentos</label><input style={F} type="number" inputMode="numeric" min="1" value={f.repetitions} onChange={e=>s("repetitions",e.target.value)}/></div>
          <div><label style={L}>Mês inicial</label><input style={F} type="month" value={f.startYearMonth} onChange={e=>s("startYearMonth",e.target.value)}/></div>
        </div>
      )}
      {t==="recurring"&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={L}>Periodicidade</label>
            <select style={F} value={f.every} onChange={e=>s("every",e.target.value)}>
              <option value="1">Mensal</option><option value="2">Bimestral</option>
              <option value="3">Trimestral</option><option value="6">Semestral</option>
              <option value="12">Anual</option>
            </select>
          </div>
          {parseInt(f.every)>1&&<div><label style={L}>Mês inicial</label><input style={F} type="month" value={f.startYearMonth} onChange={e=>s("startYearMonth",e.target.value)}/></div>}
        </div>
      )}
      {accounts.length>0&&<div><label style={L}>Conta</label>
        <select style={F} value={f.accountId} onChange={e=>s("accountId",e.target.value)}>
          <option value="">— Sem conta —</option>
          {accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>}
      <button onClick={save} style={Btn("var(--success-strong),var(--success)")}>{initial?"Salvar Alterações":"Adicionar Receita"}</button>
    </div>
  );
}

function AccountForm({initial,onSave}){
  const [name,setName]=useState(initial?.name||"");
  const save=()=>{ if(!name.trim()) return; onSave({id:initial?.id||Date.now().toString(),name:name.trim()}); };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div><label style={L}>Nome da Conta</label><input style={F} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex: Nubank, Itaú, C6..."/></div>
      <button onClick={save} style={Btn("var(--info-strong),var(--info)")}>{initial?"Salvar Alterações":"Adicionar Conta"}</button>
    </div>
  );
}

function CategoryForm({initial,onSave}){
  const [name,setName]=useState(initial?.name||"");
  const [color,setColor]=useState(initial?.color||CATEGORY_COLORS[0]);
  const save=()=>{ if(!name.trim()) return; onSave({id:initial?.id||("cat-"+Date.now().toString()),name:name.trim(),color}); };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div><label style={L}>Nome da Categoria</label><input style={F} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex: Moradia, Pet, Educação..."/></div>
      <div><label style={L}>Cor</label>
        <div style={{display:"grid",gridTemplateColumns:"repeat(6,1fr)",gap:8}}>
          {CATEGORY_COLORS.map(c=>(
            <button key={c} type="button" onClick={()=>setColor(c)} style={{
              height:38,borderRadius:11,border:color===c?"2.5px solid var(--text)":"1.5px solid var(--border)",
              background:c,cursor:"pointer"
            }}/>
          ))}
        </div>
      </div>
      <button onClick={save} style={Btn(`${color},${color}`)}>{initial?"Salvar Alterações":"Adicionar Categoria"}</button>
    </div>
  );
}

function ImportForm({onImport,onCancel}){
  const [file,setFile]=useState(null);
  const [mode,setMode]=useState("merge");
  const [err,setErr]=useState("");
  const submit=()=>{ if(!file){setErr("Selecione um arquivo");return;} onImport(file,mode); };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div style={{...Card("var(--info-border)"),fontSize:12,color:"var(--info)",lineHeight:1.5}}>
        Importe um arquivo <b>.json</b> exportado do app (seu ou de outra pessoa que compartilhou). O PIN não é alterado.
      </div>
      <div><label style={L}>Arquivo JSON</label>
        <input style={F} type="file" accept="application/json,.json" onChange={e=>{setFile(e.target.files[0]);setErr("");}}/>
      </div>
      <div><label style={L}>Modo de importação</label>
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          <label style={{...Card(mode==="merge"?"var(--accent-2)":"var(--border)"),display:"flex",gap:10,alignItems:"flex-start",cursor:"pointer"}}>
            <input type="radio" name="mode" checked={mode==="merge"} onChange={()=>setMode("merge")} style={{marginTop:3}}/>
            <div>
              <div style={{fontWeight:700,fontSize:14}}>Mesclar (recomendado)</div>
              <div style={{fontSize:11,color:"var(--text-muted)",marginTop:2}}>Combina com seus dados. Em conflito, vence o mais recente.</div>
            </div>
          </label>
          <label style={{...Card(mode==="replace"?"var(--danger-border)":"var(--border)"),display:"flex",gap:10,alignItems:"flex-start",cursor:"pointer"}}>
            <input type="radio" name="mode" checked={mode==="replace"} onChange={()=>setMode("replace")} style={{marginTop:3}}/>
            <div>
              <div style={{fontWeight:700,fontSize:14,color:"var(--danger)"}}>Substituir tudo</div>
              <div style={{fontSize:11,color:"var(--text-muted)",marginTop:2}}>Apaga seus dados atuais e usa só os do arquivo.</div>
            </div>
          </label>
        </div>
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13}}>{err}</div>}
      <button onClick={submit} style={Btn()}>Importar</button>
    </div>
  );
}

function StatementImport({accounts,categories,existingExpenses,onImport,onClose}){
  const [step,setStep]=useState("upload");
  const [accountId,setAccountId]=useState(accounts.length===1?accounts[0].id:"");
  const [defaultCategoryId,setDefaultCategoryId]=useState("cat-outros");
  const [text,setText]=useState("");
  const [fileName,setFileName]=useState("");
  const [transactions,setTransactions]=useState([]);
  const [bulkCat,setBulkCat]=useState("");
  const [skipped,setSkipped]=useState({payment:0,credit:0});
  const [err,setErr]=useState("");

  const handleFile = file => {
    if(!file) return;
    setFileName(file.name||"");
    const reader = new FileReader();
    reader.onload = e => setText(e.target.result||"");
    reader.onerror = () => setErr("Erro ao ler o arquivo.");
    reader.readAsText(file);
  };

  const isDup = (date,description,amount) => existingExpenses.some(e =>
    e.type==="single" && e.date===date && e.amount===amount &&
    e.description.trim().toLowerCase() === description.trim().toLowerCase()
  );

  const analyze = () => {
    if(!accountId){setErr("Selecione a conta/cartão");return;}
    if(!text.trim()){setErr("Cole o conteúdo ou selecione um arquivo CSV");return;}
    const r = parseStatementCSV(text);
    if(r.errors.length){setErr(r.errors[0]);return;}
    if(!r.transactions.length){setErr("Nenhuma transação detectada. Confira o cabeçalho do CSV.");return;}
    setSkipped({payment:r.skippedPayment,credit:r.skippedCredit});
    setTransactions(r.transactions.map((t,i)=>({
      ...t, _id:i, include:true,
      categoryId:defaultCategoryId,
      duplicate: isDup(t.date,t.description,t.amount)
    })));
    setErr("");
    setStep("review");
  };

  const updateTx = (id,patch) => setTransactions(p=>p.map(t=>t._id===id?{...t,...patch}:t));
  const setAllInclude = v => setTransactions(p=>p.map(t=>({...t,include:v})));
  const applyBulkCat = () => {
    if(!bulkCat) return;
    setTransactions(p=>p.map(t=>t.include?{...t,categoryId:bulkCat}:t));
    setBulkCat("");
  };

  const selected = transactions.filter(t=>t.include);
  const selectedTotal = selected.reduce((s,t)=>s+t.amount,0);

  const commit = () => {
    if(!selected.length){setErr("Marque ao menos uma transação");return;}
    onImport(selected,accountId);
  };

  if(step==="upload") return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div style={{...Card("var(--info-border)"),fontSize:12,color:"var(--info)",lineHeight:1.5}}>
        Importe uma fatura como CSV/TSV (ex.: export do app do Nubank). Cada linha vira uma despesa única, vinculada à conta escolhida. Linhas tipo "Pagamento de fatura" e créditos negativos são ignoradas automaticamente.
      </div>
      {accounts.length===0?(
        <div style={{...Card("var(--danger-border)"),fontSize:13,color:"var(--danger)"}}>Cadastre uma conta primeiro (ex.: "Cartão Nubank") em Cadastros → Contas.</div>
      ):(
        <div><label style={L}>Conta / cartão *</label>
          <select style={F} value={accountId} onChange={e=>setAccountId(e.target.value)}>
            <option value="">— Selecione —</option>
            {accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      )}
      <div><label style={L}>Categoria padrão</label>
        <select style={F} value={defaultCategoryId} onChange={e=>setDefaultCategoryId(e.target.value)}>
          {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div style={{fontSize:11,color:"var(--text-muted)",marginTop:6}}>Aplicada a todas; você ajusta linha a linha na próxima tela.</div>
      </div>
      <div><label style={L}>Arquivo CSV</label>
        <input style={F} type="file" accept="text/csv,text/plain,.csv,.txt,.tsv" onChange={e=>handleFile(e.target.files[0])}/>
        {fileName&&<div style={{fontSize:11,color:"var(--text-muted)",marginTop:6}}>Selecionado: {fileName}</div>}
      </div>
      <div><label style={L}>...ou cole o conteúdo</label>
        <textarea style={{...F,minHeight:100,fontFamily:"monospace",fontSize:12,resize:"vertical"}} value={text} onChange={e=>setText(e.target.value)} placeholder={"date\\ttitle\\tamount\\n2026-05-02\\tIfood\\t28.50\\n..."}/>
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13}}>{err}</div>}
      <button onClick={analyze} style={Btn()} disabled={accounts.length===0}>Analisar</button>
    </div>
  );

  return(
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div style={{...Card(),fontSize:12,color:"var(--text-muted)",lineHeight:1.5}}>
        <div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}>
          <span><b style={{color:"var(--text)"}}>{transactions.length}</b> transações detectadas</span>
          <span><b style={{color:"var(--success)"}}>{selected.length}</b> selecionadas</span>
        </div>
        {(skipped.payment>0||skipped.credit>0)&&(
          <div style={{fontSize:11,marginTop:4}}>
            {skipped.payment>0&&<>↳ {skipped.payment} pagamento(s) de fatura ignorado(s){skipped.credit>0&&" · "}</>}
            {skipped.credit>0&&<>↳ {skipped.credit} crédito(s)/estorno(s) ignorado(s)</>}
          </div>
        )}
      </div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
        <button onClick={()=>setAllInclude(true)} style={{flex:1,background:"var(--surface-elev)",border:"1.5px solid var(--border)",borderRadius:9,padding:"7px 10px",color:"var(--accent-soft)",fontSize:11,fontWeight:700,cursor:"pointer"}}>Marcar todas</button>
        <button onClick={()=>setAllInclude(false)} style={{flex:1,background:"var(--surface-elev)",border:"1.5px solid var(--border)",borderRadius:9,padding:"7px 10px",color:"var(--text-muted)",fontSize:11,fontWeight:700,cursor:"pointer"}}>Desmarcar todas</button>
      </div>
      <div style={{display:"flex",gap:6,alignItems:"center"}}>
        <select style={{...F,padding:"8px 10px",fontSize:13}} value={bulkCat} onChange={e=>setBulkCat(e.target.value)}>
          <option value="">Aplicar categoria às marcadas...</option>
          {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={applyBulkCat} disabled={!bulkCat} style={{background:bulkCat?"var(--accent-2)":"var(--border)",border:"none",borderRadius:9,padding:"9px 12px",color:"white",fontSize:12,fontWeight:700,cursor:bulkCat?"pointer":"not-allowed",whiteSpace:"nowrap"}}>Aplicar</button>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:6,maxHeight:"50vh",overflowY:"auto"}}>
        {transactions.map(t=>{
          const cat = categories.find(c=>c.id===t.categoryId)||categories[0];
          return(
            <div key={t._id} style={{...Card(t.duplicate?"var(--warning-border)":t.include?cat.color+"55":"var(--bg-alt)"),padding:"10px 12px",opacity:t.include?1:0.55}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <input type="checkbox" checked={t.include} onChange={e=>updateTx(t._id,{include:e.target.checked})} style={{width:18,height:18,accentColor:"var(--accent-2)",flexShrink:0}}/>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:600,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{t.description}</div>
                  <div style={{fontSize:11,color:"var(--text-muted)",marginTop:2}}>{fmtDate(t.date)}{t.duplicate&&<span style={{color:"var(--warning)",fontWeight:600}}> · ⚠ duplicada</span>}</div>
                </div>
                <div style={{fontSize:13,fontWeight:700,color:"var(--accent-soft)",flexShrink:0}}>{fmtBRL(t.amount)}</div>
              </div>
              <select style={{...F,marginTop:8,padding:"7px 10px",fontSize:12,borderColor:cat.color+"77"}} value={t.categoryId} onChange={e=>updateTx(t._id,{categoryId:e.target.value})}>
                {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          );
        })}
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13}}>{err}</div>}
      <div style={{...Card(),display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div>
          <div style={{fontSize:11,color:"var(--text-muted)",fontWeight:700,letterSpacing:1}}>TOTAL SELECIONADO</div>
          <div style={{fontSize:18,fontWeight:700,color:"var(--accent-soft)"}}>{fmtBRL(selectedTotal)}</div>
        </div>
        <div style={{fontSize:13,color:"var(--text-muted)"}}>{selected.length} despesa(s)</div>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 2fr",gap:9}}>
        <button onClick={()=>setStep("upload")} style={{background:"var(--surface-elev)",border:"1.5px solid var(--border)",borderRadius:13,padding:"14px",color:"var(--text-muted)",fontSize:14,fontWeight:700,cursor:"pointer"}}>Voltar</button>
        <button onClick={commit} style={Btn("var(--success-strong),var(--success)")} disabled={!selected.length}>Importar {selected.length} despesa{selected.length===1?"":"s"}</button>
      </div>
    </div>
  );
}

function EditScopeForm({original,newData,kind,mk,onEditThisMonth,onEditFromNow}){
  const monthLabel = (()=>{ const [y,m]=mk.split("-").map(Number); return `${MONTHS[m-1]}/${y}`; })();
  const kindLabel = kind==="expense"?"despesa":"receita";
  const typeLabel = original.type==="parceled"?"parcelada":"recorrente";
  return(
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div style={{...Card(),textAlign:"center"}}>
        <div style={{fontSize:11,color:"var(--text-muted)",fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>{kindLabel} {typeLabel}</div>
        <div style={{fontSize:15,fontWeight:700,color:"var(--text)"}}>{newData.description||original.description}</div>
        <div style={{fontSize:12,color:"var(--text-muted)",marginTop:4}}>{fmtBRL(newData.amount||original.amount)}</div>
      </div>
      <div style={{fontSize:13,color:"var(--text-muted)",lineHeight:1.5}}>
        Onde a alteração deve valer? Meses passados não são afetados.
      </div>
      <button onClick={onEditThisMonth} style={{...Card("var(--warning-border)"),background:"var(--warning-bg)",cursor:"pointer",textAlign:"left"}}>
        <div style={{fontSize:14,fontWeight:700,color:"var(--warning)"}}>Só este mês</div>
        <div style={{fontSize:11,color:"var(--text-muted)",marginTop:3}}>Aplica em <b>{monthLabel}</b> como um lançamento único. Nos outros meses continua o valor original.</div>
      </button>
      <button onClick={onEditFromNow} style={{...Card("var(--accent-bg)"),background:"var(--accent-bg)",cursor:"pointer",textAlign:"left"}}>
        <div style={{fontSize:14,fontWeight:700,color:"var(--accent-soft)"}}>Deste mês em diante</div>
        <div style={{fontSize:11,color:"var(--text-muted)",marginTop:3}}>A partir de <b>{monthLabel}</b> vale a nova versão. Histórico anterior fica preservado.</div>
      </button>
    </div>
  );
}

function DeleteChoiceForm({item,kind,mk,onDeleteThisMonth,onDeleteFromNow}){
  const monthLabel = (()=>{
    const [y,m] = mk.split("-").map(Number);
    return `${MONTHS[m-1]}/${y}`;
  })();
  const kindLabel = kind === "expense" ? "despesa" : "receita";
  const typeLabel = item.type === "parceled" ? "parcelada" : "recorrente";
  return(
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div style={{...Card(),textAlign:"center"}}>
        <div style={{fontSize:11,color:"var(--text-muted)",fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>{kindLabel} {typeLabel}</div>
        <div style={{fontSize:15,fontWeight:700,color:"var(--text)"}}>{item.description}</div>
        <div style={{fontSize:12,color:"var(--text-muted)",marginTop:4}}>{fmtBRL(item.amount)}</div>
      </div>
      <div style={{fontSize:13,color:"var(--text-muted)",lineHeight:1.5}}>
        O que deseja remover? Meses passados não são afetados.
      </div>
      <button onClick={onDeleteThisMonth} style={{...Card("var(--warning-border)"),background:"var(--warning-bg)",cursor:"pointer",textAlign:"left"}}>
        <div style={{fontSize:14,fontWeight:700,color:"var(--warning)"}}>Só este mês</div>
        <div style={{fontSize:11,color:"var(--text-muted)",marginTop:3}}>Remove apenas em <b>{monthLabel}</b>. Continua aparecendo nos outros meses.</div>
      </button>
      <button onClick={onDeleteFromNow} style={{...Card("var(--danger-border)"),background:"var(--danger-bg)",cursor:"pointer",textAlign:"left"}}>
        <div style={{fontSize:14,fontWeight:700,color:"var(--danger)"}}>Deste mês em diante</div>
        <div style={{fontSize:11,color:"var(--text-muted)",marginTop:3}}>Encerra a partir de <b>{monthLabel}</b>. Histórico anterior fica preservado.</div>
      </button>
    </div>
  );
}

function PayForm({expense,accounts,onPay}){
  const [accountId,setAccountId]=useState(expense.accountId||"");
  const [date,setDate]=useState(todayStr());
  const [err,setErr]=useState("");
  const pay=()=>{
    if(!accountId){setErr("Selecione a conta");return;}
    if(!date){setErr("Informe a data de pagamento");return;}
    onPay(expense.id,accountId,date);
  };
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div style={{...Card("var(--success-border)"),textAlign:"center"}}>
        <div style={{fontSize:13,color:"var(--text-muted)",marginBottom:4}}>{expense.description}</div>
        <div style={{fontSize:22,fontWeight:700,color:"var(--success)"}}>{fmtBRL(expense.amount)}</div>
        <div style={{fontSize:12,color:"var(--text-muted)",marginTop:2}}>Vencimento: dia {expense.dueDay}</div>
      </div>
      <div><label style={L}>Data do pagamento</label>
        <input style={F} type="date" value={date} onChange={e=>setDate(e.target.value)}/>
      </div>
      <div><label style={L}>Conta utilizada *</label>
        {accounts.length===0?(
          <div style={{color:"var(--danger)",fontSize:13,padding:"10px 0"}}>Nenhuma conta cadastrada. Vá em Cadastros e adicione uma conta primeiro.</div>
        ):(
          <select style={F} value={accountId} onChange={e=>{setAccountId(e.target.value);setErr("");}}>
            <option value="">— Selecione a conta —</option>
            {accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
      </div>
      {err&&<div style={{color:"var(--danger)",fontSize:13}}>{err}</div>}
      {accounts.length>0&&<button onClick={pay} style={Btn("var(--success-strong),var(--success)")}>✓ Confirmar Pagamento</button>}
    </div>
  );
}

// ── MonthlyCompareChart ───────────────────────────────────────────────────────
function MonthlyCompareChart({expenses,incomes,year,month,hideIncome}){
  const [metric,setMetric] = useState("despesas");
  const [range,setRange]   = useState(3);
  const buckets = [];
  for(let i=range-1;i>=0;i--){
    let y=year,m=month-i;
    while(m<0){ y--; m+=12; }
    const receitas = incomes.filter(inc=>isIncomeActiveInMonth(inc,y,m)).reduce((s,i)=>s+i.amount,0);
    const despesas = expenses.filter(exp=>isActiveInMonth(exp,y,m)).reduce((s,e)=>s+e.amount,0);
    buckets.push({y,m,label:MONTHS[m].substring(0,3),receitas,despesas});
  }
  const values = buckets.map(b=>b[metric]);
  const maxVal = Math.max(...values,1);
  const isReceita = metric==="receitas";
  const color = isReceita?"var(--success)":"var(--danger)";
  const masked = hideIncome;
  const current = buckets[buckets.length-1];
  const previous = buckets.length>=2?buckets[buckets.length-2]:null;
  const delta = previous?(current[metric]-previous[metric]):0;
  const deltaPct = previous&&previous[metric]>0?Math.round((delta/previous[metric])*100):0;
  const W=300, H=170, PAD_X=18, PAD_TOP=26, PAD_BOTTOM=26;
  const chartW = W-2*PAD_X;
  const chartH = H-PAD_TOP-PAD_BOTTOM;
  const slot = chartW/buckets.length;
  const barW = Math.min(slot*0.5, 48);
  const shortBRL = v => {
    if(masked) return "•••";
    if(v>=1000000) return (v/1000000).toFixed(1).replace(".",",")+"M";
    if(v>=1000) return (v/1000).toFixed(1).replace(".",",")+"k";
    return v.toFixed(0);
  };
  return(
    <div style={{...Card(),marginTop:9}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
        <span style={{fontSize:11,color:"var(--text-muted)",fontWeight:700,textTransform:"uppercase",letterSpacing:0.8}}>Comparativo mensal</span>
        {previous&&!masked&&(
          <span style={{fontSize:11,fontWeight:700,color:delta===0?"var(--text-muted)":(isReceita?(delta>0?"var(--success)":"var(--danger)"):(delta>0?"var(--danger)":"var(--success)"))}}>
            {delta>0?"▲":delta<0?"▼":"·"} {Math.abs(deltaPct)}% vs {previous.label}
          </span>
        )}
      </div>
      <div style={{display:"flex",gap:6,marginBottom:10,flexWrap:"wrap"}}>
        <FilterChip label="Despesas" active={metric==="despesas"} onClick={()=>setMetric("despesas")} color="var(--danger)"/>
        <FilterChip label="Receitas" active={metric==="receitas"} onClick={()=>setMetric("receitas")} color="var(--success)"/>
        <div style={{flex:1,minWidth:8}}/>
        <FilterChip label="3m" active={range===3} onClick={()=>setRange(3)}/>
        <FilterChip label="6m" active={range===6} onClick={()=>setRange(6)}/>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{display:"block"}}>
        <line x1={PAD_X} y1={H-PAD_BOTTOM} x2={W-PAD_X} y2={H-PAD_BOTTOM} stroke="var(--border)" strokeWidth="1"/>
        {buckets.map((b,i)=>{
          const val = b[metric];
          const barH = (val/maxVal)*chartH;
          const cx = PAD_X + i*slot + slot/2;
          const x = cx - barW/2;
          const y = H-PAD_BOTTOM-barH;
          const isCurrent = b.y===year && b.m===month;
          return(
            <g key={`${b.y}-${b.m}`}>
              <rect x={x} y={y} width={barW} height={Math.max(barH,2)} fill={color} opacity={isCurrent?1:0.5} rx="4"/>
              <text x={cx} y={y-6} fill={color} fontSize="10" fontWeight="700" textAnchor="middle" opacity={isCurrent?1:0.75}>{shortBRL(val)}</text>
              <text x={cx} y={H-8} fill={isCurrent?"var(--text)":"var(--text-muted)"} fontSize="10" fontWeight={isCurrent?700:500} textAnchor="middle">{b.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
function App(){
  const now = new Date();
  const [pinData]  = useState(()=>LS.get("pin-data",null));
  const [authed,   setAuthed]   = useState(false);
  const [expenses, setExpenses] = useState(()=>LS.get("exp-v2",[]));
  const [incomes,  setIncomes]  = useState(()=>LS.get("inc-v2",[]));
  const [accounts, setAccounts] = useState(()=>LS.get("acc-v2",[]));
  const [payments, setPayments] = useState(()=>LS.get("pay-v2",{}));
  const [categories,setCategories]=useState(()=>LS.get("cat-v1",DEFAULT_CATEGORIES));
  const [year,  setYear]  = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [tab,   setTab]   = useState("home");
  const [modal, setModal] = useState(null);
  const [editing,   setEditing]   = useState(null);
  const [payTarget, setPayTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [editScope,    setEditScope]    = useState(null);
  const [filterCat,   setFilterCat]    = useState("");
  const [filterAcc,   setFilterAcc]    = useState("");
  const [filterStatus,setFilterStatus] = useState("");
  const [hideIncome,  setHideIncome]   = useState(()=>LS.get("hide-inc",false));
  const [theme,       setTheme]        = useState(()=>LS.get("theme",null)||(window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"));
  const [seg,setSeg]=useState("exp");
  const [showFilters,setShowFilters]=useState(false);
  const [detail,setDetail]=useState(null);

  useEffect(()=>LS.set("exp-v2",expenses),[expenses]);
  useEffect(()=>LS.set("inc-v2",incomes),[incomes]);
  useEffect(()=>LS.set("acc-v2",accounts),[accounts]);
  useEffect(()=>LS.set("pay-v2",payments),[payments]);
  useEffect(()=>LS.set("cat-v1",categories),[categories]);
  useEffect(()=>LS.set("hide-inc",hideIncome),[hideIncome]);
  useEffect(()=>{
    LS.set("theme",theme);
    document.documentElement.setAttribute("data-theme",theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if(meta) meta.setAttribute("content", "#0B1B4A");
    
  },[theme]);

  const handleAuth=(pin,word)=>{ if(!pinData||( pin&&word)) LS.set("pin-data",{pin,word}); setAuthed(true); };

  if(!authed){
    if(!pinData) return <PinScreen mode="setup" onSuccess={handleAuth}/>;
    return <PinScreen mode="enter" storedPin={pinData.pin} storedWord={pinData.word} onSuccess={(np,nw)=>{ if(np&&nw) LS.set("pin-data",{pin:np,word:nw}); setAuthed(true); }}/>;
  }

  const mk = monthKey(year,month);
  const isCurr = year===now.getFullYear()&&month===now.getMonth();
  const dueMonth = expenses.filter(e=>isActiveInMonth(e,year,month)).sort((a,b)=>a.dueDay-b.dueDay);
  const incMonth = incomes.filter(i=>isIncomeActiveInMonth(i,year,month));
  const payKey = id=>`${id}_${mk}`;
  const isPaid = id=>!!payments[payKey(id)];
  const getPayInfo = id=>payments[payKey(id)];
  const accName = id=>accounts.find(a=>a.id===id)?.name||"—";
  const catOf = id=>categories.find(c=>c.id===id)||categories.find(c=>c.id==="cat-outros")||DEFAULT_CATEGORIES[5];
  const filteredDue = dueMonth.filter(e=>{
    if(filterCat&&(e.categoryId||"cat-outros")!==filterCat) return false;
    if(filterAcc&&e.accountId!==filterAcc) return false;
    if(filterStatus==="open"&&isPaid(e.id)) return false;
    if(filterStatus==="paid"&&!isPaid(e.id)) return false;
    return true;
  });
  const hasFilter = filterCat||filterAcc||filterStatus;
  const clearFilters = ()=>{setFilterCat("");setFilterAcc("");setFilterStatus("");};

  const catTotals = (()=>{
    const map = {};
    dueMonth.forEach(e=>{ const cid=e.categoryId||"cat-outros"; map[cid]=(map[cid]||0)+e.amount; });
    return Object.entries(map).map(([id,value])=>{ const c=catOf(id); return {id,name:c.name,color:c.color,value}; }).sort((a,b)=>b.value-a.value);
  })();
  const catTotalSum = catTotals.reduce((s,c)=>s+c.value,0);

  const totalInc = incMonth.reduce((s,i)=>s+i.amount,0);
  const totalDue = dueMonth.reduce((s,e)=>s+e.amount,0);
  const totalPaid = dueMonth.filter(e=>isPaid(e.id)).reduce((s,e)=>s+e.amount,0);
  const totalPending = totalDue-totalPaid;
  const realBalance = totalInc-totalPaid;
  const prevBalance = totalInc-totalDue;
  const commitment = totalInc>0?Math.min(100,Math.round((totalDue/totalInc)*100)):0;
  const critical = [...dueMonth].filter(e=>!isPaid(e.id)).sort((a,b)=>b.amount-a.amount||a.dueDay-b.dueDay).slice(0,5);

  const prevMonth=()=>{ if(month===0){setYear(y=>y-1);setMonth(11);}else setMonth(m=>m-1); };
  const nextMonth=()=>{ if(month===11){setYear(y=>y+1);setMonth(0);}else setMonth(m=>m+1); };

  const stamp = d => ({...d, updatedAt: Date.now()});
  const upsert = (list, dd) => { const i=list.findIndex(e=>e.id===dd.id); if(i>=0){const a=[...list];a[i]=dd;return a;} return [...list,dd]; };
  const saveExpense=d=>{
    const dd=stamp(d);
    const original = editing;
    if(original && (original.type==="recurring"||original.type==="parceled")){
      setDeleteTarget(null);
      setEditScope({kind:"expense",original,newData:dd});
      setModal("editScope");
      return;
    }
    setExpenses(p=>upsert(p,dd));
    setModal(null); setEditing(null);
  };
  const saveIncome=d=>{
    const dd=stamp(d);
    const original = editing;
    if(original && (original.type==="recurring"||original.type==="parceled")){
      setDeleteTarget(null);
      setEditScope({kind:"income",original,newData:dd});
      setModal("editScope");
      return;
    }
    setIncomes(p=>upsert(p,dd));
    setModal(null); setEditing(null);
  };
  const saveAccount=d=>{ const dd=stamp(d); setAccounts(p=>{ const i=p.findIndex(e=>e.id===dd.id); if(i>=0){const a=[...p];a[i]=dd;return a;} return [...p,dd]; }); setModal(null);setEditing(null); };
  const saveCategory=d=>{ const dd=stamp(d); setCategories(p=>{ const i=p.findIndex(e=>e.id===dd.id); if(i>=0){const a=[...p];a[i]=dd;return a;} return [...p,dd]; }); setModal(null);setEditing(null); };
  const delExpense=id=>{
    const exp = expenses.find(e=>e.id===id);
    if(!exp) return;
    if((exp.type||"single")==="single"){
      if(confirm("Remover despesa?")) setExpenses(p=>p.filter(e=>e.id!==id));
      return;
    }
    setDeleteTarget({kind:"expense",item:exp});
    setModal("delete");
  };
  const delIncome=id=>{
    const inc = incomes.find(i=>i.id===id);
    if(!inc) return;
    if((inc.type||"single")==="single"){
      if(confirm("Remover receita?")) setIncomes(p=>p.filter(i=>i.id!==id));
      return;
    }
    setDeleteTarget({kind:"income",item:inc});
    setModal("delete");
  };
  const applyDeleteThisMonth = () => {
    if(!deleteTarget) return;
    const {kind,item} = deleteTarget;
    const patch = { skipMonths: [...(item.skipMonths||[]), mk], updatedAt: Date.now() };
    if(kind==="expense") setExpenses(p=>p.map(e=>e.id===item.id?{...e,...patch}:e));
    else setIncomes(p=>p.map(i=>i.id===item.id?{...i,...patch}:i));
    setModal(null); setDeleteTarget(null);
  };
  const applyDeleteFromNow = () => {
    if(!deleteTarget) return;
    const {kind,item} = deleteTarget;
    const end = prevMonthKey(mk);
    const patch = { endYearMonth: end, updatedAt: Date.now() };
    if(kind==="expense") setExpenses(p=>p.map(e=>e.id===item.id?{...e,...patch}:e));
    else setIncomes(p=>p.map(i=>i.id===item.id?{...i,...patch}:i));
    setModal(null); setDeleteTarget(null);
  };

  const applyEditThisMonth = () => {
    if(!editScope) return;
    const {kind,original,newData} = editScope;
    const now = Date.now();
    const dueDay = newData.dueDay || parseInt((newData.date||"").substring(8,10)) || 1;
    const skipPatch = {...original, skipMonths:[...(original.skipMonths||[]), mk], updatedAt: now};
    const singleDate = `${mk}-${String(dueDay).padStart(2,"0")}`;
    const single = {
      description: newData.description,
      amount: newData.amount,
      accountId: newData.accountId||"",
      categoryId: newData.categoryId||original.categoryId||"cat-outros",
      notes: newData.notes||"",
      id: `${now}-only`,
      type: "single",
      date: singleDate,
      yearMonth: mk,
      startYearMonth: mk,
      dueDay,
      updatedAt: now
    };
    if(kind==="expense") setExpenses(p=>[...p.map(e=>e.id===original.id?skipPatch:e), single]);
    else                 setIncomes(p=>[...p.map(i=>i.id===original.id?skipPatch:i),  single]);
    setModal(null); setEditing(null); setEditScope(null);
  };

  const applyEditFromNow = () => {
    if(!editScope) return;
    const {kind,original,newData} = editScope;
    const now = Date.now();
    const end = prevMonthKey(mk);
    const closed = {...original, endYearMonth: end, updatedAt: now};
    let repetitions = newData.repetitions;
    if(original.type==="parceled" && newData.type==="parceled" && (newData.repetitions||0) === (original.repetitions||0)){
      const start = original.startYearMonth || "2020-01";
      const [sy,sm] = start.split("-").map(Number);
      const [y,mo] = mk.split("-").map(Number);
      const diff = (y-sy)*12 + ((mo-1)-(sm-1));
      const idx = Math.floor(diff/(original.every||1)) + 1;
      repetitions = Math.max(1, (original.repetitions||1) - idx + 1);
    }
    const created = {
      ...newData,
      id: `${now}-cont`,
      startYearMonth: mk,
      yearMonth: mk,
      repetitions,
      updatedAt: now
    };
    delete created.skipMonths;
    delete created.endYearMonth;
    if(kind==="expense") setExpenses(p=>[...p.map(e=>e.id===original.id?closed:e), created]);
    else                 setIncomes(p=>[...p.map(i=>i.id===original.id?closed:i),  created]);
    setModal(null); setEditing(null); setEditScope(null);
  };
  const delAccount=id=>{ if(confirm("Remover conta?"))  setAccounts(p=>p.filter(a=>a.id!==id)); };
  const delCategory=id=>{
    if(id==="cat-outros"){alert("A categoria 'Outros' não pode ser removida (é usada como padrão).");return;}
    const used=expenses.filter(e=>(e.categoryId||"cat-outros")===id).length;
    const msg=used>0?`Esta categoria está em ${used} despesa(s). Elas serão movidas para 'Outros'. Continuar?`:"Remover categoria?";
    if(!confirm(msg)) return;
    if(used>0) setExpenses(p=>p.map(e=>(e.categoryId||"cat-outros")===id?stamp({...e,categoryId:"cat-outros"}):e));
    setCategories(p=>p.filter(c=>c.id!==id));
  };
  const markPaid=(id,accId,payDate)=>{ setPayments(p=>({...p,[payKey(id)]:{paid:true,date:payDate||todayStr(),accountId:accId,updatedAt:Date.now()}})); setModal(null);setPayTarget(null); };
  const unmarkPaid=id=>{ setPayments(p=>{ const c={...p}; delete c[payKey(id)]; return c; }); };

  const exportData=()=>{
    const data = {version:1,exportedAt:new Date().toISOString(),expenses,incomes,accounts,payments,categories};
    const blob = new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `despesas-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const importStatement=(transactions,acctId)=>{
    const now = Date.now();
    const novas = transactions.map((t,i)=>({
      id: `${now}-${i}-${Math.random().toString(36).slice(2,7)}`,
      type: "single",
      description: t.description,
      amount: t.amount,
      date: t.date,
      yearMonth: t.date.substring(0,7),
      startYearMonth: t.date.substring(0,7),
      dueDay: parseInt(t.date.substring(8,10)),
      categoryId: t.categoryId||"cat-outros",
      accountId: acctId||"",
      notes: "",
      every: 1,
      repetitions: 1,
      updatedAt: now
    }));
    setExpenses(p=>[...p,...novas]);
    setModal(null);
    alert(`${novas.length} despesa${novas.length===1?"":"s"} importada${novas.length===1?"":"s"} com sucesso!`);
  };
  const importData=(file,mode)=>{
    const reader = new FileReader();
    reader.onload = ev => {
      try{
        const d = JSON.parse(ev.target.result);
        if(!d||typeof d!=="object") throw new Error("Formato inválido");
        if(mode==="replace"){
          setExpenses(d.expenses||[]); setIncomes(d.incomes||[]);
          setAccounts(d.accounts||[]); setPayments(d.payments||{});
          setCategories(d.categories&&d.categories.length?d.categories:DEFAULT_CATEGORIES);
        }else{
          const merge=(a,b)=>{ const m=new Map(); a.forEach(x=>m.set(x.id,x)); (b||[]).forEach(x=>{ const e=m.get(x.id); if(!e||(x.updatedAt||0)>(e.updatedAt||0)) m.set(x.id,x); }); return Array.from(m.values()); };
          setExpenses(p=>merge(p,d.expenses));
          setIncomes(p=>merge(p,d.incomes));
          setAccounts(p=>merge(p,d.accounts));
          setCategories(p=>merge(p,d.categories));
          setPayments(p=>{ const np={...p}; Object.entries(d.payments||{}).forEach(([k,v])=>{ const cur=np[k]; if(!cur||(v.updatedAt||0)>(cur.updatedAt||0)||(!cur.updatedAt&&(v.date||"")>(cur.date||""))) np[k]=v; }); return np; });
        }
        setModal(null);
        alert("Importado com sucesso!");
      }catch(err){ alert("Arquivo inválido: "+err.message); }
    };
    reader.readAsText(file);
  };

  // ── Apresentação (nova interface) ─────────────────────────────────────────
  const mask  = v => hideIncome ? "R$ ••••" : fmtBRL(v);
  const maskK = v => hideIncome ? "R$ ••••" : fmtKpi(v);
  const daysInM = (y,m) => new Date(y,m+1,0).getDate();
  const dueDateOf = e => (e.type==="single"&&e.date) ? e.date : `${mk}-${String(Math.min(e.dueDay||1,daysInM(year,month))).padStart(2,"0")}`;
  const statusOf = e => {
    if(isPaid(e.id)) return {kind:"paid",days:0};
    const t=new Date(); const today=new Date(t.getFullYear(),t.getMonth(),t.getDate());
    const [yy,mm,dd]=dueDateOf(e).split("-").map(Number);
    const days=Math.round((new Date(yy,mm-1,dd)-today)/86400000);
    if(days<0) return {kind:"overdue",days};
    if(days===0) return {kind:"today",days};
    if(days<=5) return {kind:"soon",days};
    return {kind:"open",days};
  };
  const tagFor = st => st.kind==="overdue"?{k:"bad",t:`Atrasada ${-st.days}d`}:st.kind==="today"?{k:"warn",t:"Vence hoje"}:st.kind==="soon"?{k:"warn",t:`Em ${st.days}d`}:null;
  const parcelOf = e => {
    if(e.type!=="parceled") return "";
    const [sy,sm]=(e.startYearMonth||"2020-01").split("-").map(Number);
    const diff=(year-sy)*12+(month-(sm-1));
    return `${Math.floor(diff/(e.every||1))+1}/${e.repetitions||1}`;
  };
  const periodOf = e => e.type==="single" ? `Única${e.date?" · "+fmtDate(e.date):""}`
    : e.type==="parceled" ? `Parcelada · ${e.repetitions}x desde ${(e.startYearMonth||"").split("-").reverse().join("/")}`
    : (e.every||1)===1 ? "Mensal" : `A cada ${e.every} meses`;
  const monthItems = dueMonth.map(e=>({e,paid:isPaid(e.id),st:statusOf(e)}));
  const attention = monthItems.filter(x=>!x.paid&&["overdue","today","soon"].includes(x.st.kind)).sort((a,b)=>a.st.days-b.st.days);
  const attIds = new Set(attention.map(x=>x.e.id));
  const biggest = monthItems.filter(x=>!x.paid&&!attIds.has(x.e.id)).sort((a,b)=>b.e.amount-a.e.amount).slice(0,3);
  const openCount = monthItems.filter(x=>!x.paid).length;
  const rawCommit = totalInc>0?Math.round((totalDue/totalInc)*100):null;
  let pill;
  if(totalInc===0&&totalDue===0) pill={k:"neutral",t:"Nada lançado neste mês"};
  else if(totalInc===0) pill={k:"neutral",t:"Lance as receitas do mês"};
  else if(prevBalance<0) pill={k:"bad",t:"Déficit previsto"};
  else if(rawCommit>=85) pill={k:"warn",t:"Caixa apertado"};
  else pill={k:"ok",t:"Caixa saudável"};
  const commitClass = rawCommit==null?"":rawCommit>90?"bad":rawCommit>70?"warn":"ok";
  const paidPct = totalDue>0?Math.round((totalPaid/totalDue)*100):0;
  const filtersActive = (filterCat?1:0)+(accounts.length&&filterAcc?1:0);
  const openNew = kind => { setEditing(null); setModal(kind); };
  const openDetail = (kind,id) => { setDetail({kind,id}); setModal("detail"); };
  const goToday = () => { setYear(now.getFullYear()); setMonth(now.getMonth()); };
  const onFab = () => {
    if(tab==="month") openNew(seg==="inc"?"income":"expense");
    else setModal("choose");
  };
  const dExp = detail&&detail.kind==="exp" ? expenses.find(e=>e.id===detail.id) : null;
  const dInc = detail&&detail.kind==="inc" ? incomes.find(i=>i.id===detail.id) : null;
  const closeAll = () => { setModal(null); setEditing(null); setPayTarget(null); setDeleteTarget(null); setEditScope(null); };

  const ExpRow = ({x,showCat}) => {
    const {e,paid,st}=x; const cat=catOf(e.categoryId); const info=getPayInfo(e.id); const tag=tagFor(st);
    const parts=[];
    if(paid&&info) parts.push(`Pago em ${fmtDate(info.date).slice(0,5)}`, accName(info.accountId));
    else{
      parts.push(e.type==="single"?fmtDate(e.date).slice(0,5):`Vence dia ${e.dueDay}`);
      const pc=parcelOf(e); if(pc) parts.push(`Parcela ${pc}`);
      if(e.accountId) parts.push(accName(e.accountId));
    }
    return(
      <div className="row" role="button" tabIndex={0} onClick={()=>openDetail("exp",e.id)} onKeyDown={ev=>{ if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();openDetail("exp",e.id);} }}>
        <button type="button" className="check-hit" aria-label={paid?`Desfazer pagamento de ${e.description}`:`Marcar ${e.description} como paga`}
          onClick={ev=>{ ev.stopPropagation(); if(paid) unmarkPaid(e.id); else{setPayTarget(e);setModal("pay");} }}>
          <span className={"check"+(paid?" on":"")}>{paid&&<Ic.Check/>}</span>
        </button>
        <div className="row-main">
          <div className={"row-title"+(paid?" done":"")}>{e.description}</div>
          <div className="row-sub"><span className="dot" style={{background:cat.color}}/>{parts.join(" · ")}</div>
        </div>
        <div className="row-side">
          <div className={"row-amt num"+(paid?" paid":"")}>{mask(e.amount)}</div>
          {tag&&<span className={"tag "+tag.k}>{tag.t}</span>}
        </div>
      </div>
    );
  };
  const IncRow = ({inc}) => {
    const it=inc.type||"single";
    const pi=it==="parceled"?incomeParcelIndex(inc,year,month):null;
    let when;
    if(it==="single") when=fmtDate(inc.date).slice(0,5);
    else if(it==="parceled") when=`Dia ${inc.dueDay} · ${pi}/${inc.repetitions}`;
    else when=`Dia ${inc.dueDay}${({1:" · mensal",2:" · bimestral",3:" · trimestral",6:" · semestral",12:" · anual"})[inc.every]||""}`;
    return(
      <div className="row" role="button" tabIndex={0} onClick={()=>openDetail("inc",inc.id)} onKeyDown={ev=>{ if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();openDetail("inc",inc.id);} }}>
        <span className="ico-circle ok"><Ic.Income/></span>
        <div className="row-main">
          <div className="row-title">{inc.description}</div>
          <div className="row-sub">{when}{inc.accountId?` · ${accName(inc.accountId)}`:""}</div>
        </div>
        <div className="row-side"><div className="row-amt inc num">{mask(inc.amount)}</div></div>
      </div>
    );
  };
  const titles = {home:"Despesas",month:"Lançamentos",settings:"Ajustes"};
  const tabs = [["home","Início",<Ic.Home/>],["month","Lançamentos",<Ic.List/>],["settings","Ajustes",<Ic.Sliders/>]];

  return(
    <div className="app">
      <header className={"hdr"+(tab==="settings"?" slim":"")}>
        <div className="top">
          {tab==="home"?<div className="brand"><Ic.Logo/><span>Despesas</span></div>:<div className="title">{titles[tab]}</div>}
          <div style={{display:"flex",gap:8}}>
            <button className="icon-btn light" onClick={()=>setHideIncome(h=>!h)} aria-label={hideIncome?"Mostrar valores":"Ocultar valores"}>{hideIncome?<Ic.EyeOff/>:<Ic.Eye/>}</button>
            <button className="icon-btn light" onClick={()=>setAuthed(false)} aria-label="Bloquear"><Ic.LockS/></button>
          </div>
        </div>

        {tab!=="settings"&&(
          <div className="monthnav">
            <button className="nav-btn" onClick={prevMonth} aria-label="Mês anterior"><Ic.ChevL/></button>
            <div className="monthnav-label">
              <b>{MONTHS[month]} <span>{year}</span></b>
              {!isCurr&&<button className="today-chip" onClick={goToday}>Voltar para hoje</button>}
            </div>
            <button className="nav-btn" onClick={nextMonth} aria-label="Próximo mês"><Ic.ChevR/></button>
          </div>
        )}

        {tab==="home"&&<>
          <div className="hero">
            <div className="hero-label">Saldo previsto</div>
            <div className={"hero-value num"+(prevBalance<0?" neg":"")}>{mask(prevBalance)}</div>
            <span className={"pill "+pill.k}>{pill.t}</span>
            <div className="hero-sub">Saldo atual <b className="num">{mask(realBalance)}</b> · receitas menos o que já foi pago</div>
          </div>
          <div className="kpis">
            <div className="kpi"><small>Receitas</small><b className="num">{maskK(totalInc)}</b></div>
            <div className="kpi"><small>Pagas</small><b className="num">{maskK(totalPaid)}</b></div>
            <div className="kpi"><small>A pagar</small><b className="num">{maskK(totalPending)}</b></div>
          </div>
        </>}

        {tab==="month"&&(
          <div className="seg dark">
            <button className={seg==="exp"?"on":""} onClick={()=>setSeg("exp")}>Despesas · {dueMonth.length}</button>
            <button className={seg==="inc"?"on":""} onClick={()=>setSeg("inc")}>Receitas · {incMonth.length}</button>
          </div>
        )}
      </header>

      <main className="body">
        {/* ══ INÍCIO ══ */}
        {tab==="home"&&<>
          {dueMonth.length===0&&incMonth.length===0?(
            <section className="card empty">
              <span className="empty-ico"><Ic.Income/></span>
              <b>Nada lançado em {MONTHS[month]}</b>
              <p>Comece pelas receitas do mês e depois cadastre as despesas.</p>
              <div className="empty-actions">
                <button className="btn primary" onClick={()=>openNew("income")}>Nova receita</button>
                <button className="btn ghost" onClick={()=>openNew("expense")}>Nova despesa</button>
              </div>
            </section>
          ):<>
            <section className="card pad">
              <div className="meter-row"><span>Receita comprometida</span><b className={"num "+commitClass}>{rawCommit==null?"—":`${rawCommit}%`}</b></div>
              <div className="meter" aria-hidden="true"><i className={commitClass} style={{width:`${Math.min(100,rawCommit||0)}%`}}/></div>
              <div className="meter-row mt"><span>Pago no mês</span><b className="num">{monthItems.length-openCount}/{monthItems.length} · {paidPct}%</b></div>
              <div className="meter" aria-hidden="true"><i className="ok" style={{width:`${paidPct}%`}}/></div>
            </section>

            {attention.length>0&&(
              <section>
                <div className="block-head"><h3>Atenção</h3><span className="count">{attention.length}</span></div>
                <div className="card list">
                  {attention.slice(0,5).map(x=><ExpRow key={x.e.id} x={x} showCat/>)}
                  {attention.length>5&&<button className="more" onClick={()=>{setTab("month");setSeg("exp");setFilterStatus("open");}}>Ver todas as {openCount} em aberto</button>}
                </div>
              </section>
            )}

            {biggest.length>0&&(
              <section>
                <div className="block-head"><h3>Maiores em aberto</h3></div>
                <div className="card list">{biggest.map(x=><ExpRow key={x.e.id} x={x} showCat/>)}</div>
              </section>
            )}

            {openCount===0&&dueMonth.length>0&&(
              <section className="card allset">
                <span className="ico-circle ok"><Ic.Check/></span>
                <div><b>Tudo pago em {MONTHS[month]}</b><span>Nenhuma despesa em aberto neste mês.</span></div>
              </section>
            )}

            {catTotalSum>0&&(()=>{
              const R=58, SW=20, C=2*Math.PI*R;
              let acc=0;
              return(
                <section>
                  <div className="block-head"><h3>Por categoria</h3></div>
                  <div className="card pad" style={{display:"flex",gap:14,alignItems:"center"}}>
                    <div style={{flexShrink:0,width:132,height:132}}>
                      <svg width="132" height="132" viewBox="0 0 150 150">
                        <circle cx="75" cy="75" r={R} fill="none" stroke="var(--surface-elev)" strokeWidth={SW}/>
                        <g transform="rotate(-90 75 75)">
                          {catTotals.map(c=>{ const len=(c.value/catTotalSum)*C; const off=-acc; acc+=len;
                            return <circle key={c.id} cx="75" cy="75" r={R} fill="none" stroke={c.color} strokeWidth={SW} strokeDasharray={`${len} ${C-len}`} strokeDashoffset={off}/>; })}
                        </g>
                      </svg>
                    </div>
                    <div style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",gap:8}}>
                      {catTotals.slice(0,5).map(c=>(
                        <div key={c.id} style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                          <span style={{width:10,height:10,borderRadius:3,background:c.color,flexShrink:0}}/>
                          <span style={{flex:1,minWidth:0,fontSize:14,fontWeight:600,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{c.name}</span>
                          <span className="num" style={{fontSize:14,color:"var(--text-muted)",fontWeight:600}}>{Math.round(c.value/catTotalSum*100)}%</span>
                        </div>
                      ))}
                      {catTotals.length>5&&<div style={{fontSize:13,color:"var(--text-muted)"}}>+{catTotals.length-5} categoria(s)</div>}
                    </div>
                  </div>
                </section>
              );
            })()}

            {(expenses.length>0||incomes.length>0)&&<MonthlyCompareChart expenses={expenses} incomes={incomes} year={year} month={month} hideIncome={hideIncome}/>}
          </>}
        </>}

        {/* ══ LANÇAMENTOS ══ */}
        {tab==="month"&&seg==="exp"&&<>
          <section className="card summary">
            <div><small>A pagar</small><b className="num bad">{mask(totalPending)}</b></div>
            <div><small>Pago</small><b className="num ok">{mask(totalPaid)}</b></div>
            <div><small>Total</small><b className="num">{mask(totalDue)}</b></div>
          </section>
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            <div className="chips">
              <FilterChip label="Todas" active={!filterStatus} onClick={()=>setFilterStatus("")}/>
              <FilterChip label="Em aberto" active={filterStatus==="open"} onClick={()=>setFilterStatus(filterStatus==="open"?"":"open")}/>
              <FilterChip label="Pagas" active={filterStatus==="paid"} onClick={()=>setFilterStatus(filterStatus==="paid"?"":"paid")}/>
              <div style={{flex:1}}/>
              <button className={"chip"+(showFilters||filtersActive?" on":"")} onClick={()=>setShowFilters(v=>!v)}>Filtros{filtersActive?` · ${filtersActive}`:""}</button>
            </div>
            {showFilters&&<>
              <div className="chips scroll">
                <FilterChip label="Todas categorias" active={!filterCat} onClick={()=>setFilterCat("")}/>
                {categories.map(c=><FilterChip key={c.id} label={c.name} active={filterCat===c.id} onClick={()=>setFilterCat(filterCat===c.id?"":c.id)} color={c.color}/>)}
              </div>
              {accounts.length>0&&<div className="chips scroll">
                <FilterChip label="Todas contas" active={!filterAcc} onClick={()=>setFilterAcc("")}/>
                {accounts.map(a=><FilterChip key={a.id} label={a.name} active={filterAcc===a.id} onClick={()=>setFilterAcc(filterAcc===a.id?"":a.id)} color="var(--info)"/>)}
              </div>}
            </>}
            {hasFilter&&<div className="hint" style={{marginTop:0,display:"flex",justifyContent:"space-between"}}>
              <span>Mostrando {filteredDue.length} de {dueMonth.length} · {mask(filteredDue.reduce((s,e)=>s+e.amount,0))}</span>
              <button className="link" onClick={clearFilters}>Limpar</button>
            </div>}
          </div>
          {filteredDue.length===0?(
            <section className="card empty">
              <span className="empty-ico"><Ic.List/></span>
              <b>{hasFilter?"Nada com esses filtros":`Sem despesas em ${MONTHS[month]}`}</b>
              {!hasFilter&&<p>Toque no + para adicionar.</p>}
            </section>
          ):(
            <div className="card list">
              {filteredDue.map(e=><ExpRow key={e.id} x={{e,paid:isPaid(e.id),st:statusOf(e)}} showCat/>)}
            </div>
          )}
        </>}

        {tab==="month"&&seg==="inc"&&<>
          <section className="card summary one"><div><small>Receitas em {MONTHS[month]}</small><b className="num ok big">{mask(totalInc)}</b></div></section>
          {incMonth.length===0?(
            <section className="card empty">
              <span className="empty-ico"><Ic.Income/></span>
              <b>Sem receitas em {MONTHS[month]}</b>
              <p>Lance o que você vai receber para ver o saldo do mês.</p>
            </section>
          ):<div className="card list">{incMonth.map(inc=><IncRow key={inc.id} inc={inc}/>)}</div>}
        </>}

        {/* ══ AJUSTES ══ */}
        {tab==="settings"&&<>
          <Accordion title="Aparência" storageKey="look" defaultOpen={true}>
            <div className="seg">
              <button className={theme==="light"?"on":""} onClick={()=>setTheme("light")}>Claro</button>
              <button className={theme==="dark"?"on":""} onClick={()=>setTheme("dark")}>Escuro</button>
            </div>
          </Accordion>

          <Accordion title="Contas bancárias" count={accounts.length} storageKey="acc" defaultOpen={true}
            action={<button className="btn primary sm" style={{minHeight:34,height:34,padding:"0 12px",fontSize:14}} onClick={e=>{e.stopPropagation();openNew("account");}}>+ Nova</button>}>
            {accounts.length===0?<div className="row-empty">Nenhuma conta cadastrada.</div>:(
              <div className="card list">
                {accounts.map(a=>(
                  <div key={a.id} className="row" style={{cursor:"default"}}>
                    <span className="ico-circle primary"><Ic.Bank/></span>
                    <div className="row-main"><div className="row-title">{a.name}</div></div>
                    <button className="icon-btn" aria-label={`Editar ${a.name}`} onClick={()=>{setEditing(a);setModal("account");}}><Ic.Edit/></button>
                    <button className="icon-btn" style={{color:"var(--danger)"}} aria-label={`Excluir ${a.name}`} onClick={()=>delAccount(a.id)}><Ic.Trash/></button>
                  </div>
                ))}
              </div>
            )}
          </Accordion>

          <Accordion title="Categorias" count={categories.length} storageKey="cat"
            action={<button className="btn primary sm" style={{minHeight:34,height:34,padding:"0 12px",fontSize:14}} onClick={e=>{e.stopPropagation();openNew("category");}}>+ Nova</button>}>
            <div className="card list">
              {categories.map(c=>{
                const used=expenses.filter(e=>(e.categoryId||"cat-outros")===c.id).length;
                return(
                  <div key={c.id} className="row" style={{cursor:"default"}}>
                    <span className="ico-circle" style={{background:"var(--surface-2)"}}><span style={{width:14,height:14,borderRadius:5,background:c.color}}/></span>
                    <div className="row-main"><div className="row-title">{c.name}</div><div className="row-sub">{used} despesa(s)</div></div>
                    <button className="icon-btn" aria-label={`Editar ${c.name}`} onClick={()=>{setEditing(c);setModal("category");}}><Ic.Edit/></button>
                    <button className="icon-btn" style={{color:"var(--danger)"}} aria-label={`Excluir ${c.name}`} onClick={()=>delCategory(c.id)}><Ic.Trash/></button>
                  </div>
                );
              })}
            </div>
          </Accordion>

          <Accordion title="Despesas cadastradas" count={expenses.length} storageKey="allexp">
            {expenses.length===0?<div className="row-empty">Nenhuma despesa cadastrada.</div>:(
              <div className="card list">
                {[...expenses].sort((a,b)=>(a.description||"").localeCompare(b.description||"","pt-BR")).map(e=>{
                  const c=catOf(e.categoryId);
                  return(
                    <div key={e.id} className="row" role="button" tabIndex={0} onClick={()=>openDetail("exp",e.id)}>
                      <div className="row-main">
                        <div className="row-title">{e.description}</div>
                        <div className="row-sub"><span className="dot" style={{background:c.color}}/>{periodOf(e)}{e.endYearMonth?" · encerrada":""}</div>
                      </div>
                      <div className="row-side"><div className="row-amt num">{mask(e.amount)}</div></div>
                    </div>
                  );
                })}
              </div>
            )}
          </Accordion>

          <Accordion title="Dados" storageKey="data">
            <div className="card pad" style={{display:"flex",flexDirection:"column",gap:12}}>
              <div className="hint" style={{marginTop:0}}>Exporte um arquivo <b>.json</b> com todos os seus dados para backup, ou importe para restaurar ou mesclar com outro aparelho.</div>
              <div className="grid2">
                <button className="btn ghost" onClick={exportData}>Exportar</button>
                <button className="btn ghost" onClick={()=>setModal("import")}>Importar</button>
              </div>
              <div className="hint" style={{marginTop:6}}>Fatura do cartão (CSV): cada compra vira uma despesa única no cartão escolhido. Você revisa antes de salvar.</div>
              <button className="btn primary" onClick={()=>setModal("statement")}>Importar fatura de cartão</button>
            </div>
          </Accordion>

          <div className="footer"><Ic.Logo/><span>FSoluções · Despesas v3</span></div>
        </>}
      </main>

      {tab!=="settings"&&(
        <div className="fab-rail"><button className="fab" onClick={onFab} aria-label={tab==="month"?(seg==="inc"?"Nova receita":"Nova despesa"):"Adicionar"}><Ic.Plus/></button></div>
      )}
      <nav className="tabbar"><div className="tabbar-in">
        {tabs.map(([id,label,icon])=>(
          <button key={id} className={"tab"+(tab===id?" on":"")} onClick={()=>setTab(id)} aria-current={tab===id?"page":undefined}>{icon}<span>{label}</span></button>
        ))}
      </div></nav>

      {/* Sheets */}
      <Modal open={modal==="choose"} onClose={closeAll} title="O que você quer adicionar?">
        <div className="choices">
          <button className="choice" onClick={()=>openNew("expense")}><span className="ico-circle bad"><Ic.ExpNav/></span><span className="choice-txt"><b>Despesa</b><small>Fixa, parcelada ou única</small></span></button>
          <button className="choice" onClick={()=>openNew("income")}><span className="ico-circle ok"><Ic.Income/></span><span className="choice-txt"><b>Receita</b><small>Salário, freelance, outros</small></span></button>
          <button className="choice" onClick={()=>setModal("statement")}><span className="ico-circle primary"><Ic.ExpNav/></span><span className="choice-txt"><b>Fatura de cartão</b><small>Importar CSV do cartão</small></span></button>
        </div>
      </Modal>

      <Modal open={modal==="detail"} onClose={closeAll} title={dInc?"Receita":"Despesa"}>
        {dExp&&(()=>{
          const paid=isPaid(dExp.id), info=getPayInfo(dExp.id), st=statusOf(dExp), tag=tagFor(st), c=catOf(dExp.categoryId);
          const act = dExp.type==="single" || isActiveInMonth(dExp,year,month);
          return <>
            <div className="detail-top">
              <small>{dExp.description}</small><b className="num">{mask(dExp.amount)}</b>
              {paid?<span className="tag ok">Paga em {fmtDate(info.date)}</span>:tag?<span className={"tag "+tag.k}>{tag.t}</span>:act?<span className="tag mute">Em aberto</span>:null}
            </div>
            <dl className="facts">
              <div><dt>{dExp.type==="single"?"Data":"Vencimento"}</dt><dd>{dExp.type==="single"?fmtDate(dExp.date):`Dia ${dExp.dueDay}`}</dd></div>
              <div><dt>Tipo</dt><dd>{periodOf(dExp)}</dd></div>
              {dExp.type==="parceled"&&act&&<div><dt>Parcela neste mês</dt><dd>{parcelOf(dExp)}</dd></div>}
              <div><dt>Categoria</dt><dd>{c.name}</dd></div>
              <div><dt>Conta</dt><dd>{paid&&info?accName(info.accountId):(dExp.accountId?accName(dExp.accountId):"Não definida")}</dd></div>
              {dExp.endYearMonth&&<div><dt>Encerrada em</dt><dd>{dExp.endYearMonth.split("-").reverse().join("/")}</dd></div>}
              {dExp.notes&&<div><dt>Observação</dt><dd style={{whiteSpace:"pre-wrap"}}>{dExp.notes}</dd></div>}
            </dl>
            <div className="actions">
              {act&&(paid
                ?<button className="btn ghost" onClick={()=>{unmarkPaid(dExp.id);closeAll();}}>Desfazer pagamento</button>
                :<button className="btn ok" onClick={()=>{setPayTarget(dExp);setModal("pay");}}>Registrar pagamento</button>)}
              <button className="btn ghost" onClick={()=>{setEditing(dExp);setModal("expense");}}>Editar</button>
              <button className="btn danger" onClick={()=>{setModal(null);delExpense(dExp.id);}}>Excluir</button>
            </div>
          </>;
        })()}
        {dInc&&(()=>{
          const it=dInc.type||"single";
          return <>
            <div className="detail-top"><small>{dInc.description}</small><b className="num" style={{color:"var(--success)"}}>{mask(dInc.amount)}</b></div>
            <dl className="facts">
              <div><dt>{it==="single"?"Data":"Dia do recebimento"}</dt><dd>{it==="single"?fmtDate(dInc.date):`Dia ${dInc.dueDay}`}</dd></div>
              <div><dt>Tipo</dt><dd>{it==="single"?"Única":it==="parceled"?`Parcelada · ${dInc.repetitions}x`:(dInc.every||1)===1?"Mensal":`A cada ${dInc.every} meses`}</dd></div>
              <div><dt>Conta</dt><dd>{dInc.accountId?accName(dInc.accountId):"Não definida"}</dd></div>
            </dl>
            <div className="actions">
              <button className="btn ghost" onClick={()=>{setEditing(dInc);setModal("income");}}>Editar</button>
              <button className="btn danger" onClick={()=>{setModal(null);delIncome(dInc.id);}}>Excluir</button>
            </div>
          </>;
        })()}
      </Modal>

      <Modal open={modal==="expense"} onClose={closeAll} title={editing?"Editar despesa":"Nova despesa"}>
        <ExpenseForm initial={editing} accounts={accounts} categories={categories} defaultMK={mk} onSave={saveExpense}/>
      </Modal>
      <Modal open={modal==="income"} onClose={closeAll} title={editing?"Editar receita":"Nova receita"}>
        <IncomeForm initial={editing} accounts={accounts} defaultMK={mk} onSave={saveIncome}/>
      </Modal>
      <Modal open={modal==="account"} onClose={closeAll} title={editing?"Editar conta":"Nova conta"}>
        <AccountForm initial={editing} onSave={saveAccount}/>
      </Modal>
      <Modal open={modal==="category"} onClose={closeAll} title={editing?"Editar categoria":"Nova categoria"}>
        <CategoryForm initial={editing} onSave={saveCategory}/>
      </Modal>
      <Modal open={modal==="import"} onClose={closeAll} title="Importar dados">
        <ImportForm onImport={importData} onCancel={()=>setModal(null)}/>
      </Modal>
      <Modal open={modal==="statement"} onClose={closeAll} title="Importar fatura de cartão">
        <StatementImport accounts={accounts} categories={categories} existingExpenses={expenses} onImport={importStatement} onClose={()=>setModal(null)}/>
      </Modal>
      <Modal open={modal==="delete"} onClose={closeAll} title={deleteTarget?.kind==="income"?"Remover receita":"Remover despesa"}>
        {deleteTarget&&<DeleteChoiceForm item={deleteTarget.item} kind={deleteTarget.kind} mk={mk} onDeleteThisMonth={applyDeleteThisMonth} onDeleteFromNow={applyDeleteFromNow}/>}
      </Modal>
      <Modal open={modal==="editScope"} onClose={closeAll} title={editScope?.kind==="income"?"Editar receita":"Editar despesa"}>
        {editScope&&<EditScopeForm original={editScope.original} newData={editScope.newData} kind={editScope.kind} mk={mk} onEditThisMonth={applyEditThisMonth} onEditFromNow={applyEditFromNow}/>}
      </Modal>
      <Modal open={modal==="pay"} onClose={closeAll} title="Registrar pagamento">
        {payTarget&&<PayForm expense={payTarget} accounts={accounts} onPay={markPaid}/>}
      </Modal>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App/>);
