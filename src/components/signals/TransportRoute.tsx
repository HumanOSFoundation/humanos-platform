"use client";
import { useEffect, useState, type FormEvent } from "react";
import { getSignalsClient } from "@/lib/humanitarian-signals";

export type Leg = { owner:boolean; leg:number; details:Record<string,string>; departure:string|null; arrival:string|null; eta:string; etd:string; handedTo:string; proof:string };
function License({incident,reference,leg}:{incident:string;reference:string;leg:number}){
 const [value,setValue]=useState("");
 useEffect(()=>{if(value){const t=setTimeout(()=>setValue(""),15000);return ()=>clearTimeout(t)}},[value]);
 async function show(){
  if(value){setValue("");return;}
  const db=getSignalsClient();
  if(!db)return;
  const {data,error}=await db.rpc("humanos_transport",{p_incident:incident,p_ref:reference,p_leg:leg,p_action:"license"});
  const item:unknown=data?.[0];
  setValue(!error&&item&&typeof item==="object"&&"number" in item?String(item.number):"Restricted");
 }
 return <div><button type="button" className="underline text-teal-200" onClick={show}>{value?"Hide":"View restricted license"}</button> {value}</div>
}
const zones = Array.from(new Set(["UTC",Intl.DateTimeFormat().resolvedOptions().timeZone,...Intl.supportedValuesOf("timeZone")]));
function local(value:string,zone:string) {
  return new Date(value).toLocaleString("en-US",{timeZone:zone,timeZoneName:"short"});
}
export default function TransportRoute({incident,reference,origin,destination,status,refresh,ready}:{
 incident:string;reference:string;origin:string;destination:string;status:string;refresh:()=>void;ready:(v:boolean)=>void;
}) {
 const [rows,setRows]=useState<Leg[]>();
 const [error,setError]=useState("");
 const [adding,setAdding]=useState(false);
 const [mode,setMode]=useState("Road");
 const [busy,setBusy]=useState(false);
 const [clock,setClock]=useState(Date.now);
 useEffect(()=>{
   let live=true;
   const timer=setInterval(()=>setClock(Date.now()),60000);
   const db=getSignalsClient();
   if(db) void db.rpc("humanos_transport",{p_incident:incident,p_ref:reference}).then(({data,error})=>{
     if(live){if(error)setError("Unable to load transport. Refresh to retry.");else setRows(data??[]);}
   });
   return ()=>{live=false;clearInterval(timer)};
 },[incident,reference]);
 useEffect(()=>{ ready(!!rows && rows.every(l=>!!l.arrival)); },[rows,ready]);
 const last=rows?.at(-1);
 const next=rows?.find(l=>!l.arrival);
 const action=adding?"add":next?.departure?"arrive":"depart";
 const tz=next?.details[action==="arrive"?"toZone":"fromZone"]||"UTC";
 async function send(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy)return;
  const form=e.currentTarget;
  const data:Record<string,string>={};
  new FormData(form).forEach((v,k)=>{data[k]=String(v).trim()});
  if(adding && !/^[+()0-9 .-]+$/.test(data.phone))return setError("Check the phone number.");
  if(!adding) {
    const parts = new Intl.DateTimeFormat("en-US", {timeZone:tz, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"}).formatToParts(new Date());
    const part = (key:string) => parts.find(p=>p.type===key)?.value;
    const now = part("year")+"-"+part("month")+"-"+part("day")+"T"+part("hour")+":"+part("minute");
    if(data.actual.slice(0,16)>now) return setError("Future actual time");
  }
  if(!adding&&!window.confirm(action==="depart"?"Record actual departure and transfer custody?":"Record arrival and custody handoff?"))return;
  setBusy(true);setError("");
  try{
   const db=getSignalsClient();if(!db)throw Error();
   const result=await db.rpc("humanos_transport",{p_incident:incident,p_ref:reference,p_leg:adding?(rows?.length??0)+1:next?.leg,p_action:action,p_data:data});
   if(result.error) {
    setError(result.error.code==="P0001"?result.error.message:"Check the dates and reload if necessary.");return;
   }
   setRows(result.data??[]);setAdding(false);setMode("Road");
   if(action==="depart"&&next?.leg===1)refresh();
  }catch{setError("Could not confirm the update. Reload before retrying.");}finally{setBusy(false)}
 }
 const css="rounded border border-slate-600 bg-[#071926] p-2 min-w-0";
 const field=(name:string,label:string,value="",type="text",required=true)=><label className="grid gap-1">{label}
   <input className={css+((planError&&["etd","eta"].includes(name))||(name==="actual"&&actualError)?" ring-2 ring-rose-400":"")} type={type} autoComplete="off" maxLength={name==="license"?64:160} required={required} name={name} defaultValue={value}
     onChange={()=>setError("")} /></label>;
 const zone=(name:string,title:string,value:string)=><label className="grid gap-1">{title}<select name={name} className={css} defaultValue={value}>
   {zones.map(z=><option key={z}>{z}</option>)}</select></label>;
 const planError=error.includes("estimated");
 const actualError=error.includes("actual");
 if(!rows)return <p role="status">{error||"Loading route…"}</p>;
 if(!rows.length && status!=="Planned")return null;
 return <section className="space-y-3 text-sm">
  <h4 className="font-semibold text-teal-200">Transport & custody · {rows.length} stages</h4>
  {rows.map(l=><div key={l.leg} className="rounded-lg border border-slate-600 p-3 space-y-1">
    <strong>{l.leg} · {l.details.mode} · {l.details.origin} → {l.details.destination}</strong>
    <p>{l.details.organization} · {l.details.person} · {l.details.phone}</p>
    <p>Waybill: {l.details.tracking} {l.details.vehicle} {l.details.mode==="Road"?" · License verified":""}</p>
    {l.owner&&l.details.mode==="Road"&&<License incident={incident} reference={reference} leg={l.leg}/>}
    <p>Estimated departure: {local(l.etd,l.details.fromZone)} · ETA: {local(l.eta,l.details.toZone)}</p>
    {l.departure&&<p>Departed: {local(l.departure,l.details.fromZone)} · Released by {l.details.releasedBy}</p>}
    {l.arrival&&<p>Arrived: {local(l.arrival,l.details.toZone)} · Received by {l.handedTo} · {l.proof}</p>}
    {(l.arrival?Date.parse(l.arrival):clock)>Date.parse(l.eta)&&<p className="text-amber-300">{l.arrival?"Arrived late":"Overdue"}</p>}
  </div>)}
  {status!=="Delivered"&&<>
   <button type="button" disabled={busy} className="text-teal-200 underline" onClick={()=>{setAdding(!adding);setError("");setMode("Road")}}>{adding?"Cancel":"+ Add transport stage"}</button>
   {(adding||next)&&<form key={action+next?.leg} onSubmit={send}>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
     {adding?<>
       <label className="grid gap-1">Transport mode<select className={css} name="mode" value={mode} onChange={e=>setMode(e.target.value)}>{["Road","Sea","Air","Rail","Other"].map(m=><option key={m}>{m}</option>)}</select></label>
       {field("organization",mode==="Sea"?"Shipping line":"Carrier")}
       {field("person",mode==="Road"?"Driver or person collecting":"Responsible contact")}
       {field("phone","Direct phone including country code","","tel")}
       {mode==="Road"&&<>
        {field("license","Full driver license · restricted","","password")}
        <label><input type="checkbox" name="verified" value="yes" required /> I verified the license</label>
       </>}
       {field("vehicle","Vehicle / plate, vessel or flight (optional)","","text",false)}
       {field("tracking","Waybill or transport document reference")}
       {field("origin","Pickup",last?.details.destination||origin)}
       {field("destination","Destination",destination)}
       {zone("fromZone","Origin time zone",last?.details.toZone||Intl.DateTimeFormat().resolvedOptions().timeZone)}
       {zone("toZone","Destination time zone",Intl.DateTimeFormat().resolvedOptions().timeZone)}
       {field("etd","Estimated departure","","datetime-local")}
       {field("eta","Estimated arrival (ETA)","","datetime-local")}
       {planError&&<p role="alert" className="text-rose-300 sm:col-span-2">Estimated departure must follow the previous stage. ETA must follow departure. Check both time zones.</p>}
     </>:<>
       <div>{field("actual",(action==="depart"?"Actual departure":"Actual arrival")+" · "+tz,"","datetime-local")}
       {actualError&&<p role="alert" className="text-rose-300">{error==="Future actual time"
         ? action==="depart" ? "Actual departure is in the future. Use Estimated departure when planning. Record the actual time only after pickup."
         : "Actual arrival is in the future. Record it only after arrival."
         : action==="depart" ? "Check the departure time. It must follow the previous handoff and cannot be later than now."
         : "Check the arrival time. It cannot precede departure or be later than now."} Time zone: {tz}.</p>}</div>
       {field("custodian",action==="depart"?"Released by":"Received by")}
       {action==="arrive"&&field("proof","Handoff document reference")}
     </>}
     {error&&!planError&&!actualError&&<p role="alert" className="text-rose-300">{error}</p>}
     <button type="submit" className="rounded bg-teal-300 p-2 text-slate-950">{busy?"Saving…":adding?"Save planned stage":action==="depart"?"Record departure · stage "+next?.leg:"Confirm handoff · stage "+next?.leg}</button>
    </fieldset>
   </form>}
  </>}
 </section>;
}
