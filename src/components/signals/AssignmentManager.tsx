"use client";
import {useEffect,useState,type FormEvent} from "react";
import {getSignalsClient, type IncidentAssignment, type ChangeEventRow, type AssignmentBalance} from "@/lib/humanitarian-signals";

const control="rounded border border-[#407081] bg-[#071926] p-2 text-sm text-teal-100 disabled:opacity-50";
function History({rows}:{rows:ChangeEventRow[]}){
 return <details className="mt-2 text-sm">
   <summary className="cursor-pointer text-teal-200">View history ({rows.length})</summary>
   {rows.map(r=><article key={r.id} className="mt-2 space-y-1 border-t border-slate-600 py-2 break-words">
    <strong>{r.action} · {r.before} → {r.after} {r.unit}</strong>
    <p>{new Date(r.at).toLocaleString()} · {r.incident}</p>
    <p>{r.reason}</p>
    {r.reported!=null&&<p>Reported: {r.reported} {r.unit} · Original stock record preserved</p>}
    {r.proof&&<p>Document: {r.proof}</p>}
    <p className="break-all text-xs text-slate-400">Operator ID: {r.actor}</p>
   </article>)}
 </details>;
}
export function ResourceAudit({reference}:{reference:string}){
 const [rows,setRows]=useState<ChangeEventRow[]|null>();
 useEffect(()=>{
  const c=new AbortController();
  const db=getSignalsClient();
  if(db)void db.rpc("humanos_assignment_changes",{p_ref:reference}).abortSignal(c.signal)
    .then(({data,error})=>{if(!c.signal.aborted)setRows(error?null:data??[])});
  return ()=>c.abort();
 },[reference]);
 if(rows===null)return <p>Unable to load allocation history.</p>;
 return rows?.length?<History rows={rows}/>:null;
}

const qtyText=(v:number)=>Number(v).toLocaleString("en-US",{maximumFractionDigits:3});
function StockPanel({stock,unit,editable}:{stock:AssignmentBalance;unit:string;editable:boolean}){
 const entries:[string,number|null][]=[
  ["Original offer",stock.original],["Available before assignment",stock.before],
  ["Other incidents",stock.other],["Assigned here",stock.assigned],
  ["Available now",stock.available],
 ];
 if(editable)entries.push(["Maximum for this assignment",stock.maximum]);
 return <dl className="grid grid-cols-2 gap-2 md:grid-cols-3">
  {entries.map(([name,value])=><div key={name} className="rounded-lg bg-[#102d40] px-3 py-2">
   <dt className="text-xs text-slate-300">{name}</dt>
   <dd className={name==="Maximum for this assignment"||name==="Available now"?"font-semibold text-teal-200":"font-semibold"}>{value==null?"Unknown":qtyText(value)+" "+unit}</dd>
  </div>)}
 </dl>
}

export default function AssignmentManager({incident,assignments,closed,changed}:{incident:string;assignments:IncidentAssignment[];closed:boolean;changed:()=>void}){
 const [rows,setRows]=useState<ChangeEventRow[]>([]);
 const [balances,setBalances]=useState<Record<string,AssignmentBalance>>({});
 const [draft,setDraft]=useState("");
 const [choice,choose]=useState<{ref:string;action:string;version:number;status:string}>();
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [busy,setBusy]=useState(false);
 const [reload,refresh]=useState(0);
 useEffect(()=>{
  const c=new AbortController();
  const db=getSignalsClient();
  if(db)void Promise.all([
    db.rpc("humanos_assignment_changes",{p_id:incident}).abortSignal(c.signal),
    db.rpc("humanos_assignment_balances",{p_id:incident}).abortSignal(c.signal)
  ]).then(([history,stock])=>{
   if(c.signal.aborted)return;
   if(history.error||stock.error){setBalances({});setError("Could not load balances. Refresh assignments before continuing.");return;}
   setRows(history.data??[]);setBalances(stock.data??{});
  });
  return ()=>c.abort();
 },[incident,assignments,reload]);
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!choice||busy)return;
  const form=new FormData(e.currentTarget);
  const {ref,action,version,status}=choice;
  const qty=form.has("quantity")?Number(form.get("quantity")):undefined;
  if(!window.confirm(action==="Cancel"?"Cancel "+ref+" and its unshipped plan? Stock will be released and history retained.":
    action==="Edit"?"Change "+ref+" to "+qty+"? This updates the reservation and any planned shipment.":"Record "+action.toLowerCase()+" for "+ref+" without changing stock or the original receipt?"))return;
  setError("");setNotice("");setBusy(true);
  try{
   const db=getSignalsClient();if(!db)throw Error();
   const {data,error}=await db.rpc("humanos_assignment_changes",{p_id:incident,p_ref:ref,p_action:action,p_qty:qty,p_version:version,p_status:status,
    p_reason:String(form.get("reason")??"").trim(),p_proof:String(form.get("proof")??"").trim()});
   if(error){setError(error.code==="P0001"?error.message:"Could not confirm. Refresh before retrying.");return;}
   setRows(data??[]);setBalances({});choose(undefined);setNotice(ref+" · "+action+" recorded.");changed();
  }catch{setError("Save not confirmed. Refresh before retrying.");}finally{setBusy(false)}
 }
 const refs=Array.from(new Set([...assignments.map(a=>a.resource_reference),...rows.map(r=>r.ref)]));
 return <div className="space-y-3 text-sm">
  {notice&&<p role="status" className="text-teal-200">{notice}</p>}
  {error&&<p role="alert" className="text-rose-300">{error}</p>}
  <button type="button" className="underline" disabled={busy} onClick={()=>{choose(undefined);setBalances({});setError("");refresh(x=>x+1);changed()}}>Refresh assignments</button>
  {refs.map(ref=>{
   const events=rows.filter(r=>r.ref===ref), last=events[0];
   const row=assignments.find(a=>a.resource_reference===ref);
   const editable=!closed&&["Planned","Reserved"].includes(last?.status);
   const actions=editable?["Edit","Cancel"]:last?.status==="Confirmed"?["Correction"]:last?.status==="Delivered"?["Incident","Return","Correction"]:last?.status==="In Transit"?["Incident","Return"]:[];
   const action=choice?.ref===ref?choice.action:"";
   const balance=balances[ref];
   const stock=row&&balance?.assigned===Number(row.assigned_quantity)?balance:undefined;
   const proposed=action==="Cancel"?0:Number(draft);
   const preview=stock?Math.round((stock.available+stock.assigned-proposed)*1000)/1000:0;
   return <section key={ref} className="rounded-lg border border-[#315469] p-3 space-y-2">
    <h4 className="font-semibold">{last?.title||ref} · {row?row.assigned_quantity+" "+row.unit:"Cancelled"}</h4>
    <p className="text-slate-300">{ref} · {row?last?.status:"Reservation released"}</p>
    {stock&&row&&<StockPanel stock={stock} unit={row.unit} editable={editable}/>}
    {row&&!stock&&<p role="status">Checking inventory… If the balance is missing, refresh assignments.</p>}
    {row&&stock&&last&&last.after===Number(row.assigned_quantity)&&<div className="flex flex-wrap gap-2">
      {actions.map(a=><button type="button" key={a} disabled={busy} className={control} onClick={()=>{setError("");setNotice("");setDraft("");choose({ref,action:a,version:last.id,status:last.status})}}>
       {a==="Edit"?"Edit assignment":a==="Cancel"?"Cancel assignment":"Record "+a.toLowerCase()}</button>)}
    </div>}
    {row&&stock&&action&&<form key={action} onSubmit={save}>
     <fieldset disabled={busy} className="grid gap-3 rounded-lg bg-[#081c29] p-3">
      <legend>{action} · {ref}</legend>
      {editable?<p>Stock and shipment quantities update together. Allocation and later reviews require revalidation.</p>:
       <p>Document only. The original receipt and stock balance are preserved. Returned goods need separate stock verification.</p>}
      {action==="Edit"&&<>
       <p>Enter the new total for this incident. The current reservation is already included in the maximum.</p>
       <button type="button" className={control+" w-fit"} onClick={()=>setDraft(String(stock.maximum))}>Use maximum · {qtyText(stock.maximum)} {row.unit}</button>
      </>}
      {["Edit","Return","Correction"].includes(action)&&<label className="grid gap-1">
       {action==="Edit"?"New assigned quantity":action==="Return"?"Returned quantity":"Corrected receipt quantity"} ({row.unit})
       <input name="quantity" type="number" min={action==="Correction"?0:0.001} max={action==="Edit"?stock.maximum:row.assigned_quantity}
        step="0.001" className={control} required value={draft} onChange={e=>setDraft(e.currentTarget.value)}
        placeholder={action==="Edit"?"Current: "+row.assigned_quantity:undefined}/></label>}
      {editable&&(action==="Cancel"||draft!=="")&&<div role="status" className="rounded border border-teal-700 p-3 text-teal-100">
       {proposed>stock.maximum||proposed<0||(action==="Edit"&&proposed===0)?
         "Enter a positive amount up to "+qtyText(stock.maximum)+" or cancel the assignment.":
         <>Available after {action==="Cancel"?"cancellation":"edit"}: <strong>{qtyText(preview)} {row.unit}</strong>
         {action==="Cancel"&&<p>Releases {qtyText(stock.assigned)} {row.unit}.</p>}</>}
      </div>}
      <label className="grid gap-1">Reason<textarea required minLength={5} maxLength={800} className={control} name="reason"/></label>
      {!editable&&<label className="grid gap-1">Supporting document or evidence reference
       <input name="proof" required={action!=="Incident"||last.status==="Delivered"} minLength={3} maxLength={200} className={control}/></label>}
      <div className="flex gap-3"><button disabled={action==="Edit"&&(!draft||proposed===stock.assigned||proposed>stock.maximum||proposed<=0)} className={control} type="submit">{busy?"Saving…":"Confirm "+action.toLowerCase()}</button>
      <button type="button" onClick={()=>choose(undefined)}>Discard changes</button></div>
     </fieldset>
    </form>}
    {last&&<History rows={events}/>}
   </section>
  })}
 </div>
}
