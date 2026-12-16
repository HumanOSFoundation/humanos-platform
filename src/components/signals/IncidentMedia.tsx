"use client";
import {useEffect,useState,type ChangeEvent} from "react";
import {getSignalsClient,incidentStageNames,mediaFormats,type IncidentFile} from "@/lib/humanitarian-signals";
import {Attachment} from "./SignalMedia";

type Upload={file:File; mime:string;error?:string;done?:boolean;key:string;path?:string};
const css="min-w-0 rounded border border-slate-600 bg-[#071926] p-2";
export default function IncidentMedia({incident,step}:{incident:string;step:number}){
 const [stage,setStage]=useState<number>();
 const [note,setNote]=useState("");
 const [queue,setQueue]=useState<Upload[]>([]);
 const [files,setFiles]=useState<IncidentFile[]>();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [filter,setFilter]=useState("");
 const [version,reload]=useState(0);
 const db=getSignalsClient();
 const selected=stage??Math.max(0,Math.min(step,10));
 useEffect(()=>{
   const c=new AbortController();
   if(db)void db.rpc("humanos_incident_files",{p_id:incident}).abortSignal(c.signal).then(({data,error})=>{
     if(c.signal.aborted)return;
     if(error)setError("Could not load incident evidence. Refresh to retry.");
     else {setFiles(data?.files??[]);setError("")}
   });
   return ()=>c.abort();
 },[db,incident,version]);
 function pick(e:ChangeEvent<HTMLInputElement>){
   const incoming=Array.from(e.target.files??[]);e.target.value="";
   const next=[...queue.filter(q=>!q.done)];
   for(const file of incoming){
     const key=[file.name,file.size,file.lastModified].join("|");
     if(next.some(q=>q.key===key))continue;
     const ext=file.name.split(".").pop()?.toLowerCase();
     const mime=file.type||Array.from(mediaFormats).find(([,v])=>v===ext)?.[0]||"";
     next.push({file,mime,key,error:!mediaFormats.has(mime)?"Unsupported format":!file.size||file.size>52428800?"Use a file from 1 byte to 50 MB":undefined});
   }
   setQueue(next);
 }
 async function upload(){
  if(!db||busy)return;
  setBusy(true);setError("");
  const next=queue.map(q=>({...q}));
  try{
   for(const q of next){
    if(q.done||!mediaFormats.has(q.mime)||q.file.size>52428800||!q.file.size)continue;
    try{
     const prep=await db.rpc("humanos_incident_files",{p_id:incident,p_stage:selected,p_note:note.trim(),p_mime:q.mime,p_size:q.file.size});
     const path=prep.data?.path;
     if(prep.error||!path)throw Error();
     const {error}=await db.storage.from("need-evidence").upload(path,q.file,{contentType:q.mime,upsert:false,cacheControl:"0"});
     if(error)throw Error();
     q.path=path;q.done=true;q.error=undefined;
    }catch{q.error="Upload not confirmed. Check the gallery before retrying."}
    setQueue([...next]);
   }
  }finally{reload(v=>v+1);setBusy(false);if(next.every(q=>q.done)){setNote("");setStage(undefined)}}
 }
 const shown=files?.filter(f=>!filter||f.stage===Number(filter));
 return <details className="rounded-xl border border-teal-700/70 bg-[#091d2c] p-4 text-sm">
  <summary className="cursor-pointer font-semibold text-teal-200">Incident photos &amp; videos {files?"("+files.length+")":""} · Add or view</summary>
  <p className="my-3">Private operator evidence. Only share authorized material. Avoid faces, patient information and identity documents. Uploading evidence does not complete a step.</p>
  <fieldset disabled={busy} className="grid gap-3">
   <label className="grid gap-1">Stage documented<select className={css} value={selected} onChange={e=>setStage(Number(e.target.value))}>
    {incidentStageNames.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
   <label className="grid gap-1">Note for this batch (optional)<textarea className={css} maxLength={400} value={note} onChange={e=>setNote(e.target.value)}/></label>
   <label className="grid gap-2">Add photos or videos · JPG, PNG, HEIC, MP4, MOV · 50 MB per file
    <input type="file" className={css} multiple accept={Array.from(mediaFormats.keys()).join(",")} onChange={pick}/></label>
   {queue.map(q=><div key={q.key} className="flex flex-wrap justify-between gap-2 break-all">
    <span>{q.file.name} · {q.done?"Uploaded":q.error||"Ready"}</span>
    <button type="button" className="underline" onClick={()=>setQueue(queue.filter(x=>x!==q))}>{q.done?"Dismiss":"Remove"}</button>
   </div>)}
   <button type="button" className="w-fit rounded bg-teal-300 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50" onClick={upload}
    disabled={!files||!queue.some(q=>!q.done&&mediaFormats.has(q.mime)&&q.file.size>0&&q.file.size<=52428800)}>
    {busy?"Keep this page open · "+queue.filter(q=>q.done).length+"/"+queue.length:"Upload evidence"}</button>
  </fieldset>
  <div className="my-4 flex flex-wrap gap-3">
   <select aria-label="Filter evidence by stage" className={css} value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="">All stages</option>{incidentStageNames.map((name,i)=><option key={name} value={i}>{name}</option>)}
   </select>
   <button className="underline" disabled={busy} onClick={()=>reload(v=>v+1)}>Refresh gallery</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {files&&shown?.length===0&&<p>No incident files for this selection.</p>}
  {db&&shown?.map((f,i)=><div key={f.object_path} className="space-y-2 border-t border-slate-600 py-3">
    <strong>{incidentStageNames[f.stage]} · {new Date(f.at).toLocaleString()}</strong>
    <p className="break-words">{f.note}</p>
    <p className="break-all text-xs text-slate-400">Operator: {f.operator} · Evidence: {f.object_path.split("/").pop()}</p>
    <Attachment db={db} file={f} index={i+1}/>
  </div>)}
 </details>
}