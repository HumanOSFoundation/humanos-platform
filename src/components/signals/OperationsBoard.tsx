"use client";
import {ResourceAudit} from "./AssignmentManager";
import Link from "next/link";
import { useEffect,useState } from "react";
import { incidentPath, type SignalsClient } from "@/lib/humanitarian-signals";

type Movement={incident:string;ref:string;reserved:string;departed:string;qty:number;balance:number;status:string;received:boolean;destination:string;by:string};
type Stock={reference:string;original:number|null;unit:string;available:number|null;history:Movement[]|null};
type Match={ref:string;qty:number|null;unit:string;country:string};
type Need={remaining:number|null;unit:string|null;reference:string;title:string;incident_id:string;location_text:string;priority:string;ai:string;submitted_at:string;duplicate:boolean;affected:string;matches:Match[]|null};
type Alert={id:string;ref:string;leg?:number;eta?:string};
export type OperationsData={closed:{id:string;ref:string;title:string;location:string;date:string;reason:string}[];inventory:Record<string,Stock>;queue:Need[];late:Alert[];pending:Alert[]};
const date=(v:string)=>new Date(v).toLocaleString();
const box="mb-4 rounded-xl border border-[#315469] bg-[#091d2c] p-4 text-sm space-y-3";
const control="max-w-full rounded border border-[#315469] bg-[#0a2031] p-2";
export function useOperations(db:SignalsClient,enable:boolean,refresh:number){
 const [data,setData]=useState<OperationsData|null>();
 useEffect(()=>{
  if(!enable)return;
  const c=new AbortController();
  let version=0;
  async function read(){
   const seq=++version;
   const res=await db.rpc("humanos_operations_summary",{}).abortSignal(c.signal);
   if(!c.signal.aborted&&seq===version)setData(res.error?null:res.data);
  }
  void read();
  const timer=setInterval(read,60000);
  window.addEventListener("focus",read);
  return ()=>{c.abort();clearInterval(timer);window.removeEventListener("focus",read)};
 },[db,enable,refresh]);
 return data;
}
export function Balance({stock}:{stock?:Stock}){
 if(!stock)return null;
 return <span className="block font-semibold text-teal-200">{stock.available==null?"Confirm quantity by item":stock.available===0?"Depleted":stock.available+" "+(stock.unit||"")+" available"}</span>
}
export function Inventory({stock}:{stock?:Stock}){
 if(!stock)return <p>Stock not available. Refresh before assigning.</p>;
 const moves=stock.history||[];
 const sum=(fn:(m:Movement)=>boolean)=>Number(moves.filter(fn).reduce((n,m)=>n+Number(m.qty),0).toFixed(3));
 return <section className={box}>
  <Balance stock={stock}/>
  <p>Original: {stock.original??"Check items"} {stock.unit} · Reserved: {sum(m=>!["In Transit","Delivered"].includes(m.status))} · In transit: {sum(m=>m.status==="In Transit")} · Delivered: {sum(m=>m.status==="Delivered")} · Received: {sum(m=>m.received)}</p>
  <details><summary className="cursor-pointer text-teal-200">View movement history ({moves.length})</summary>
   {moves.map(m=><article key={m.incident} className="space-y-1 border-t border-slate-600 py-3">
    <Link className="underline" href={incidentPath(m.incident)}>{m.ref}</Link> · {m.status} · {m.received?"Receipt confirmed":"Receipt pending"}
    <p>Reserved {date(m.reserved)} · {m.qty} {stock.unit} · Balance after reservation: {m.balance}</p>
    <p>{m.departed?"Dispatched "+date(m.departed):"Departure not recorded"} · {m.by||"—"} → {m.destination||"Destination pending"}</p>
   </article>)}
  </details>
  <ResourceAudit key={stock.reference} reference={stock.reference}/>
 </section>
}
export function OperationsBoard({data,db}:{data?:OperationsData|null;db:SignalsClient}){
 const [search,setSearch]=useState(""),[day,setDay]=useState(""),[filter,setFilter]=useState("All"),[limit,setLimit]=useState(10);
 const [advice,setAdvice]=useState(""),[busy,setBusy]=useState(false);
 if(!data)return <p role="status">{data===null?"Could not load operations. Refresh to retry.":"Loading operations…"}</p>;
 const {closed,queue,late,pending,inventory}=data;
 const cases=closed.filter(x=>[x.ref,x.title,x.location].join(" ").toLowerCase().includes(search.toLowerCase().trim())&&(!day||x.date.slice(0,10)===day));
 const matched=queue.filter(n=>n.matches?.length).length;
 const duplicates=queue.filter(n=>n.duplicate).length;
 const stale=(n:Need)=>Date.now()-Date.parse(n.submitted_at)>72*3600000;
 const totals={requests:queue.length,critical:queue.filter(n=>[n.ai,n.priority].includes("CRITICAL")).length,
  registeredOffers:Object.keys(inventory).length,productMatches:matched,withoutExactMatch:queue.length-matched,
  possibleDuplicates:duplicates,openOver72h:queue.filter(stale).length,overdueLegs:late.length,pendingReceipts:pending.length,
  exhausted:Object.values(inventory).filter(s=>s.available===0).length};
 async function brief(){
  setBusy(true);
  try{
   const token=(await db.auth.getSession()).data.session?.access_token;
   if(!token)throw Error();
   const r=await fetch("/api/signals/brief",{method:"POST",headers:{Authorization:"Bearer "+token}});
   const message=await r.json();
   setAdvice(r.ok?message.text:"AI briefing unavailable. The live counts and review queue remain available.");
  }catch{setAdvice("Could not generate the briefing. Try again.");}finally{setBusy(false)}
 }
 // A single budget per offer across the whole queue, before pagination.
 const balances=new Map<string,number>();
 const proposed=new Map<Match,number>();
 for(const n of queue){
  if(!n.unit||!n.remaining||n.duplicate)continue;
  let left=Math.round(n.remaining*1000);
  for(const m of n.matches??[]){
   if(m.qty==null||m.unit?.trim().toLowerCase()!==n.unit.trim().toLowerCase())continue;
   const budget=balances.get(m.ref)??Math.round(m.qty*1000);
   const take=Math.min(left,budget);
   if(take>0){proposed.set(m,take/1000);balances.set(m.ref,budget-take);left-=take;}
  }
 }
 const visible=queue.filter(n=>filter==="All"||(filter==="Duplicates"?n.duplicate:filter==="Over 72h"?stale(n):filter==="Matches"?n.matches?.length:!n.matches?.length));
 return <>
 <details className={box}><summary className="cursor-pointer text-lg font-semibold">Closed Incidents · {closed.length}</summary>
  <div className="flex flex-wrap gap-2"><input className={control} placeholder="Reference, title or location" aria-label="Search closed incidents" value={search} onChange={e=>setSearch(e.target.value)}/>
  <label>Closed date (UTC) <input className={control} type="date" value={day} onChange={e=>setDay(e.target.value)}/></label></div>
  {cases.length===0&&<p>No matching closed incidents.</p>}
  {cases.map(x=><div className="border-t border-slate-600 pt-2" key={x.id}><Link href={incidentPath(x.id)} className="text-teal-200 underline">{x.ref} · {x.title}</Link>
  <p>{x.location} · {new Date(x.date).toISOString().slice(0,10)} · {x.reason||"Closed"}</p></div>)}
 </details>
 <section className={box}><h3 className="text-lg font-semibold">Operations review</h3>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{Object.entries({"Open needs":totals.requests,"Registered offers":totals.registeredOffers,"Critical":totals.critical,"Exact product matches":matched,"Possible duplicates":duplicates,"Open over 72h":totals.openOver72h,"Overdue stages":late.length,"Receipts pending":pending.length}).map(([label,n])=><div key={label} className="rounded-lg bg-[#102d40] p-3"><strong className="block text-xl text-teal-200">{n}</strong>{label}</div>)}</div>
  {[...late,...pending].map(x=><Link className="block text-amber-200 underline" key={x.id+x.ref+x.leg} href={incidentPath(x.id)}>{x.ref} · {x.leg?"Overdue stage "+x.leg+" · "+date(x.eta!):"Confirm receipt"}</Link>)}
  <button type="button" className={control} disabled={busy} onClick={brief}>{busy?"Preparing…":"Generate AI briefing"}</button>
  <p className="text-xs text-slate-300">Uses aggregate counts only. Recommendations require operator review.</p>
  {advice&&<p className="whitespace-pre-line" role="status">{advice}</p>}
  <details><summary className="cursor-pointer text-teal-200">Review queue · {visible.length}</summary>
   <p className="my-2">Sorted by reported urgency, saved AI priorities and age. Product suggestions need verification. Repeated offers share one balance. Suggested shares use only recorded remaining demand in matching units. No stock is reserved.</p>
   <select aria-label="Queue filter" className={control} value={filter} onChange={e=>{setFilter(e.target.value);setLimit(10)}}>{["All","Matches","No exact match","Duplicates","Over 72h"].map(v=><option key={v}>{v}</option>)}</select>
   {visible.slice(0,limit).map(n=><article className="border-t border-slate-600 py-3" key={n.reference}>
    {n.incident_id?<Link className="underline" href={incidentPath(n.incident_id)}>{n.reference}</Link>:n.reference} · {n.title} · {n.location_text}
    <p>{n.priority} {n.ai&&" · AI: "+n.ai} · {n.affected||"Unknown"} affected · {date(n.submitted_at)} {n.duplicate&&" · Possible duplicate"}</p>
    {n.matches?.slice(0,5).map(m=><p key={m.ref} className="text-teal-200">{m.ref} · {m.country} · {m.qty??"Check"} {m.unit}{proposed.has(m)?" · Suggested share for review: "+proposed.get(m):" · Check demand and units"}</p>)}
   </article>)}
   {visible.length>limit&&<button className={control} onClick={()=>setLimit(limit+20)}>Show more</button>}
  </details>
 </section></>
}
