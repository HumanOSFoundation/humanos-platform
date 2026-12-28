"use client"
import {useEffect,useRef,useState} from 'react'
import {useOperator} from '@/components/signals/OperatorGate'
import type {SignalMediaFile} from '@/lib/humanitarian-signals'

type Source={id:number;ref:string;kind:string;at_time:string}
type Event={id:number;actor:string;action:string;recorded:string;details:Record<string,string>;move_id?:number;case_id?:number;intake?:number;line_id?:number}
type Board={sources:Source[];lines:{id:number;intake:number;case_id?:number;kind:string}[];moves:{id:number;supply:number;demand:number;stage:string}[];audit:Event[];at:string}
type Journal={id:string;posted:string;author_name:string;by_admin?:boolean;after_close?:boolean;cid:number;files:string[]}
type Entry={bucket:string;path:string;at:string;origin:string;ref:string;href:string;mime?:string;size?:number;actor?:string;event?:string}
type Props={board:Board;item:{id:number;source:number;closed:boolean};en:boolean;lab:(code:string)=>string}
const formats:Record<string,string>={jpeg:'image/jpeg',jpg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',pdf:'application/pdf'}
const mimeOf=(e:Entry)=>e.mime||formats[e.path.split('.').pop()?.toLowerCase()||'']||'application/octet-stream'
const kindOf=(e:Entry)=>mimeOf(e).startsWith('image/')?'image':mimeOf(e).startsWith('video/')?'video':'doc'
const caseNumber=(id:number)=>'HOS-CAS-'+String(id).padStart(6,'0')
const keyOf=(e:Entry)=>e.bucket+'/'+e.path

function EvidenceCard({e,en,title,index}:{e:Entry;en:boolean;title:string;index:number}){
 const {db}=useOperator()
 const t=(a:string,b:string)=>en?b:a
 const kind=kindOf(e),mime=mimeOf(e)
 const [attempt,open]=useState(kind==='image'&&index<=4&&(!e.size||e.size<=3000000)?1:0),[failed,fail]=useState(false),[preview,show]=useState(true)
 const [url,setUrl]=useState('')
 const dialog=useRef<HTMLDialogElement>(null)
 const ext=Object.keys(formats).find(k=>formats[k]===mime)||'bin'
 const name=(kind==='image'?t('Foto','Photo'):kind==='video'?'Video':t('Documento','Document'))+' '+index
 const fileName='HumanOS-'+e.at.replace(/[^0-9]/g,'')+'-'+e.path.split('/').pop()?.replace(/[^a-zA-Z0-9_-]/g,'-').slice(-40)+'.'+ext
 useEffect(()=>{
 if(attempt===0)return
 let alive=true,local=''
 const fetchFile=async()=>{
 try{
 const {data,error}=await db.storage.from(e.bucket).download(e.path)
 if(!alive)return
 if(error||!data||!data.size||(e.size!=null&&data.size!==e.size))throw Error()
 local=URL.createObjectURL(data.slice(0,data.size,ext==='bin'?'application/octet-stream':mime))
 setUrl(local)
 if(kind==='doc'){
 const a=document.createElement('a')
 a.href=local;a.download=fileName;a.click()
 }
 }catch{if(alive)fail(true)}
 }
 void fetchFile()
 return ()=>{alive=false;if(local)URL.revokeObjectURL(local)}
 },[attempt,db,e.bucket,e.path,e.size,ext,mime,fileName,kind])
 return <article>
 <small>{name} · {ext.toUpperCase()}</small>
 <h3>{title}</h3>
 <a className="event-ref" href={e.href}>{e.ref} →</a>
 <p><small>{new Date(e.at).toLocaleString(en?'en-US':'es',{timeZone:'UTC'})} UTC</small></p>
 {e.actor&&<details><summary>{t('Responsable y registro','Author and entry')}</summary><small>{e.actor} · {e.event}</small></details>}
 {!url?<button type="button" disabled={!!attempt&&!failed} onClick={()=>{fail(false);open(n=>n+1)}}>{failed?t('Reintentar','Retry'):attempt?t('Cargando…','Loading…'):kind==='image'?t('Ver foto','View photo'):kind==='video'?t('Ver video','View video'):t('Descargar documento','Download document')}</button>:<>
 {preview&&kind==='image'&&<>
 <button className="ev-image" onClick={()=>dialog.current?.showModal()}>
 {/* eslint-disable-next-line @next/next/no-img-element */}
 <img src={url} alt={name} onError={()=>show(false)}/>{t('Ampliar','Enlarge')}</button>
 <dialog ref={dialog} aria-label={name} onClick={ev=>{if(ev.target===dialog.current)dialog.current?.close()}}>
 <button onClick={()=>dialog.current?.close()}>{t('Cerrar','Close')}</button>
 {/* eslint-disable-next-line @next/next/no-img-element */}
 <img src={url} alt={title}/></dialog></>}
 {preview&&kind==='video'&&<video controls playsInline preload="metadata" aria-label={name} src={url} onError={()=>show(false)}/>}
 {!preview&&<p>{t('Vista previa no disponible. Descarga el archivo original.','Preview unavailable. Download the original file.')}</p>}
 <a className="pill" href={url} download={fileName}>{t('Descargar','Download')} {ext.toUpperCase()}</a>
 </>}
 {failed&&<p role="alert">{t('Archivo no disponible. Revisa el acceso o reintenta.','File unavailable. Check access or retry.')}</p>}
 </article>
}

export default function CaseEvidence({board,item,en,lab}:Props){
 const {db}=useOperator()
 const t=(a:string,b:string)=>en?b:a
 const [filter,pick]=useState('all'),[stage,select]=useState(''),[limit,more]=useState(12),[attempt,retry]=useState(0)
 const [result,save]=useState<{media:SignalMediaFile[];journal:Journal[];errors:string[]}>()
 const cid=item.id,number=caseNumber(cid)
 const needs=new Set([item.source]),offers=new Set<number>(),moves=new Set<number>()
 const lineIndex=new Map(board.lines.map(l=>[l.id,l]))
 for(const a of board.audit)if(a.action==='attach'&&a.case_id===cid&&a.intake)needs.add(a.intake)
 for(const l of board.lines)if(l.kind==='NEED'&&l.case_id===cid)needs.add(l.intake)
 for(const m of board.moves){
 if(lineIndex.get(m.demand)?.case_id!==cid)continue
 moves.add(m.id)
 const line=lineIndex.get(m.supply)
 if(line?.kind==='CAPABILITY'&&m.stage!=='cancel')offers.add(line.intake)
 }
 const refs=new Map(board.sources.filter(s=>s.kind==='NEED'?needs.has(s.id):offers.has(s.id)).map(s=>[s.ref,s]))
 const signatures=JSON.stringify(Array.from(refs.keys()).sort())
 useEffect(()=>{
 let live=true
 async function read(){
 const ids:string[]=JSON.parse(signatures),media:SignalMediaFile[]=[],errors:string[]=[]
 let journal:Journal[]=[]
 const signals=async()=>{
 for(let i=0;i<ids.length&&live;i+=100){
 try{
 const r=await db.rpc('humanos_signal_media',{p_references:ids.slice(i,i+100)})
 if(r.error||!Array.isArray(r.data))throw Error()
 media.push(...r.data)
 }catch{if(!errors.includes('sources'))errors.push('sources')}
 }
 }
 const field=async()=>{
 try{
 const rpc=db.rpc.bind(db) as unknown as (n:string,args:{p:unknown})=>Promise<{data:Journal[];error:unknown}>
 const r=await rpc('hos_field_updates',{p:{action:'read',cid}})
 if(r.error||!Array.isArray(r.data))throw Error()
 journal=r.data.filter(j=>j.cid===cid)
 }catch{errors.push('journal')}
 }
 await Promise.all([signals(),field()])
 if(live)save({media,journal,errors})
 }
 void read()
 return ()=>{live=false}
 },[db,cid,signatures,attempt,board.at])
 const entries:Entry[]=[]
 const titles:Record<string,string>={request:t('Necesidad','Request'),offer:t('Oferta','Offer'),journal:t('Bitácora del embajador','Ambassador updates'),post:t('Actualización posterior al cierre','Post-closure update'),deliver:t('Entrega','Delivery'),receive:t('Recepción','Receipt'),close:t('Cierre del caso','Case closure'),send:t('Salida','Departure'),plan:t('Planificación del transporte','Transport planning'),track:t('Seguimiento del transporte','Shipment update'),note:t('Notas','Notes'),assign:t('Asignación','Allocation'),create:t('Verificación de la emergencia','Emergency verification'),verify:t('Verificación del recurso','Resource verification')}
 const title=(key:string)=>titles[key]||lab(key)
 for(const m of result?.media||[]){
 const source=refs.get(m.reference)
 if(!source||m.bucket!==(source.kind==='NEED'?'need-evidence':'capability-evidence'))continue
 entries.push({bucket:m.bucket,path:m.object_path,mime:m.mime,size:m.bytes,origin:source.kind==='NEED'?'request':'offer',at:source.at_time,ref:m.reference,href:'#record-'+source.id})
 }
 const dispatchLeg=new Map<number,number>()
 for(const a of [...board.audit].sort((x,y)=>x.id-y.id)){
 if(a.case_id!=null&&a.case_id!==cid)continue
 if(a.move_id!=null&&!moves.has(a.move_id)&&a.case_id!==cid)continue
 if(a.case_id!==cid&&!moves.has(a.move_id||0)&&!needs.has(a.intake||0)&&!offers.has(a.intake||0))continue
 const mid=a.move_id,source=a.intake&&board.sources.find(s=>s.id===a.intake)
 if(mid&&a.action==='deliver'&&Number(a.details.leg)>0)dispatchLeg.set(mid,Number(a.details.leg))
 if(mid&&a.action==='plan'&&dispatchLeg.has(mid))dispatchLeg.set(mid,dispatchLeg.get(mid)!+1)
 const leg=mid?dispatchLeg.get(mid):undefined
 let ref=number,href='#case-'+cid
 if(mid){
 ref=t('Despacho ','Dispatch ')+String(mid).padStart(3,'0')+(leg?' · '+t('Tramo ','Leg ')+leg:'')
 href='#move-'+mid

 }else if(source&&a.action!=='close'){ref=source.ref;href='#record-'+source.id}
 for(const [key,path] of Object.entries(a.details))if(/^proof[0-9]+$/.test(key)&&typeof path==='string'&&path)
 entries.push({bucket:'hos-ops-evidence',path,at:a.recorded,origin:a.action,ref,href,actor:a.actor,event:'#'+a.id})
 }
 for(const j of result?.journal||[])for(const path of j.files||[]){
 entries.push({bucket:'hos-field',path,at:j.posted,origin:j.after_close?'post':'journal',ref:number,href:'#case-'+cid,actor:j.by_admin?t('Administrador General','General Administrator'):j.author_name,event:j.id})
 }
 const all=Array.from(new Map(entries.map(e=>[keyOf(e),e])).values()).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))
 const groups=Array.from(new Set(all.map(e=>e.origin)))
 const visible=all.filter(e=>(filter==='all'||filter===kindOf(e))&&(!stage||stage===e.origin))
 return <section className="evidence-log">
 <h2>{t('Bitácora de evidencias','Evidence log')} · {number}</h2>
 <a className="pill" href={'#case-'+cid}>{t('Volver al caso','Back to case')} →</a>
 <small>{item.closed?t('Caso cerrado','Closed case'):t('Caso activo','Active case')} · {t('Solo lectura','Read only')}</small>
 {!result?<p role="status">{t('Consultando evidencias…','Loading evidence…')}</p>:<>
 {result.errors.length>0&&<p role="alert">{t('Listado parcial. No se pudo consultar','Partial list. Unable to load')} {result.errors.map(x=>x==='journal'?titles.journal:t('formularios','forms')).join(', ')}. <button onClick={()=>retry(n=>n+1)}>{t('Reintentar','Retry')}</button></p>}
 <div className="ev-bar">
 <div>{[['all',t('Todo','All')],['image',t('Fotos','Photos')],['video',t('Videos','Videos')],['doc',t('Documentos','Documents')]].map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>{pick(key);more(12)}}>{label} · {key==='all'?all.length:all.filter(e=>kindOf(e)===key).length}</button>)}</div>
 <label>{t('Origen','Source')}<select value={stage} onChange={e=>{select(e.target.value);more(12)}}><option value="">{t('Todos los orígenes','All sources')}</option>{groups.map(key=><option key={key} value={key}>{title(key)}</option>)}</select></label>
 </div>
 <small>{t('Orden por fecha de registro, del más reciente al más antiguo.','Sorted by record date, newest first.')}</small>
 <div className="ev-cards">{visible.slice(0,limit).map(e=><EvidenceCard key={keyOf(e)} e={e} title={title(e.origin)} en={en} index={all.indexOf(e)+1}/>)}</div>
 {!visible.length&&<p>{all.length?t('Sin resultados para estos filtros.','No results for these filters.'):result.errors.length?t('No se pudo verificar el total.','Could not verify the total.'):t('Este caso todavía no tiene evidencias.','No evidence has been added yet.')}</p>}
 {visible.length>limit&&<button onClick={()=>more(n=>n+12)}>{t('Ver más','Show more')}</button>}
 </>}
 </section>
}
