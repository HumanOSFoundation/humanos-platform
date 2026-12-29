"use client"
import {useState,useEffect,useRef,type FormEvent,type ReactNode} from 'react'
import {useOperator,FieldLog,AccessPanel} from '@/components/signals/OperatorGate'
import SignalMedia from '@/components/signals/SignalMedia'
import type {SignalMediaFile} from '@/lib/humanitarian-signals'
import intakeRules from './verification-fields.json'
import catalog from './ops-catalog.json'
import Intelligence from './Intelligence'
import UserGuide from './UserGuide'
import CaseEvidence from './CaseEvidence'
import './ops.css'
type Values=Record<string,string>
type Item={type?:string;request?:string;persons?:(number|null)[];category?:string;sub?:string;product?:string;unit?:string;area?:string;range?:number[];declared?:number;estimate?:string;shared?:boolean;destinations?:string[]}
type Source={id:number;ref:string;at_time:string;kind:string;title?:string;urgency?:string;country?:string;place?:string;city?:string;region?:string;offer_country?:string;help_type?:string;legacy?:string;event_code?:string;event_label?:string;locations?:{id:string;city?:string;region?:string;country?:string;municipality?:string;urgency?:string;gps?:{lat:number;lng:number};approximate?:{lat:number;lng:number}}[];items?:Item[];incomplete?:boolean}
type Case={id:number;source:number;closed:boolean}
type Line={id:number;intake:number;pos:number;kind:string;product:string;unit:string;qty:number;available:number;received:number;location:string;case_id?:number;expires?:string}
type Move={id:number;demand:number;supply:number;stage:string;qty:number;leg:number;origin:string;destination?:string;extra:number;depot?:string;final_stop?:boolean}
type Log={id:number;actor:string;recorded:string;action:string;details:Values;case_id?:number;line_id?:number;intake?:number;move_id?:number}
type Board={at:string;rev:number;sources:Source[];archive:Source[];cases:Case[];lines:Line[];moves:Move[];audit:Log[]}
type Args={offer?:number;proposal?:number;original?:Item;locations?:Source["locations"];id?:number;caseId?:number;line?:number;move?:number;pos?:number}
type Rpc=(name:string,args:{p:unknown})=>Promise<{data:unknown;error:{message:string}|null}>
const sharedKeys=['category','sub','type','product','country','region','municipality','city']
const childrenOf:Record<string,string[]>={category:['sub','type','product'],sub:['type','product'],type:['product'],country:['region','municipality','city'],region:['municipality','city'],municipality:['city']}
const filterGroups:[string,string,string,string,string[]][]=[["T1","food.shelf","Granos y cereales","Grains and cereals",["P1-1","P1-2","P1-3","P1-4"]],["T2","food.shelf","Legumbres","Legumes",["P2-1","P2-2","P2-3","P2-4"]],["T3","food.shelf","Harinas y pastas","Flours and pasta",["P3-1","P3-2","P3-3","P3-4"]],["T4","food.shelf","Proteínas enlatadas","Canned proteins",["P4-1","P4-2","P4-3","P4-4"]],["T5","food.shelf","Vegetales enlatados","Canned vegetables",["P5-1","P5-2","P5-3","P5-4"]],["T6","food.shelf","Frutas en conserva","Preserved fruit",["P6-1","P6-2","P6-3"]],["T7","food.shelf","Lácteos de larga duración","Shelf-stable dairy",["P7-1","P7-2","P7-3"]],["T8","food.shelf","Aceites y condimentos","Oils and seasonings",["P8-1","P8-2","P8-3"]],["T9","food.shelf","Alimentos energéticos","Energy foods",["P9-1","P9-2","P9-3"]],["T10","food.shelf","Raciones de emergencia","Emergency rations",["P10-1","P10-2","P10-3"]],["T11","food.fresh","Vegetales","Vegetables",["P11-1","P11-2","P11-3","P11-4","P11-5"]],["T12","food.fresh","Frutas","Fruit",["P12-1","P12-2","P12-3","P12-4"]],["T13","food.fresh","Proteínas","Proteins",["P13-1","P13-2","P13-3","P13-4"]],["T14","food.fresh","Lácteos","Dairy",["P14-1","P14-2","P14-3"]],["T15","food.fresh","Panadería","Bakery",["P15-1","P15-2","P15-3"]],["T16","food.fresh","Comidas preparadas","Prepared meals",["P16-1","P16-2","P16-3","P16-4"]],["T17","food.animal","Perros","Dogs",["P17-1","P17-2"]],["T18","food.animal","Gatos","Cats",["P18-1","P18-2"]],["T19","food.animal","Ganado","Livestock",["P19-1","P19-2","P19-3"]],["T20","food.animal","Aves","Poultry",["P20-1","P20-2","P20-3"]],["T21","food.animal","Caballos","Horses",["P21-1","P21-2","P21-3"]],["T22","water.potable","Agua embotellada","Bottled water",["P22-1"]],["T23","shelter.temporary","Carpas familiares","Family tents",["P23-1"]],["T24","hygiene.personal","Cuidado dental","Dental care",["P24-1"]],["T25","clothing.shoes","Botas","Boots",["P25-1"]],["T26","transport.freight","Camiones","Trucks",["P26-1"]],["T27","emergency.power","Linternas","Flashlights",["P27-1"]],["T28","infrastructure.debris","Maquinaria pesada","Heavy machinery",["P28-1"]],["T29","infrastructure.basic","Extracción y drenaje de agua","Water removal and drainage",["P29-1","P29-2","P29-3","P29-4"]],["T30","water.purify","Filtración","Filtration",["P30-1","P30-2","P30-3","P30-4"]],["T31","water.purify","Purificación y desinfección","Purification and disinfection",["P31-1","P31-2","P31-3"]],["T32","water.purify","Plantas de tratamiento","Treatment plants",["P32-1","P32-2","P32-3"]],["T33","medical.equipment","Diagnóstico y monitoreo","Diagnostics and monitoring",["P33-1","P33-2","P33-3","P33-4","P33-5","P33-6","P33-7"]],["T34","medical.equipment","Atención y soporte médico","Medical care and support",["P34-1","P34-2","P34-3","P34-4","P34-5","P34-6"]],["T35","medical.equipment","Mobiliario y movilidad hospitalaria","Hospital furniture and mobility",["P35-1","P35-2","P35-3","P35-4","P35-5","P35-6"]],["T36","emergency.comms","Radiocomunicaciones","Radio communications",["P36-1","P36-2","P36-3","P36-4"]],["T37","emergency.comms","Comunicaciones satelitales","Satellite communications",["P37-1","P37-2","P37-3"]],["T38","emergency.comms","Comunicación y alertas comunitarias","Community communications and alerts",["P38-1","P38-2","P38-3","P38-4"]],["T39","emergency.comms","Equipos informáticos","Computing equipment",["P39-1","P39-2","P39-3","P39-4","P39-5"]],["T40","emergency.comms","Redes y conectividad","Networking and connectivity",["P40-1","P40-2","P40-3","P40-4","P40-5","P40-6"]],["T41","emergency.comms","Equipos de apoyo tecnológico","Technology support equipment",["P41-1","P41-2","P41-3","P41-4","P41-5","P41-6"]],["T42","infrastructure.rebuild","Construcción y concreto","Construction and concrete",["P42-1","P42-2","P42-3","P42-4","P42-5"]],["T43","infrastructure.rebuild","Estructuras y acceso","Structures and access",["P43-1","P43-2","P43-3","P43-4","P43-5"]],["T44","infrastructure.rebuild","Reparación y reconstrucción","Repair and reconstruction",["P44-1","P44-2","P44-3","P44-4","P44-5"]],["T45","logistics.distribution","Elevación de mercancías","Cargo lifting",["P45-1","P45-2","P45-3","P45-4"]],["T46","logistics.distribution","Movilización de mercancías","Material handling",["P46-1","P46-2","P46-3","P46-4"]],["T47","logistics.distribution","Apoyo a carga y descarga","Loading and unloading support",["P47-1","P47-2","P47-3","P47-4"]],["T48","logistics.warehouses","Refrigeración","Refrigeration",["P48-1","P48-2","P48-3","P48-4"]],["T49","logistics.warehouses","Congelación","Freezing",["P49-1","P49-2","P49-3","P49-4"]],["T50","logistics.warehouses","Conservación portátil","Portable cold storage",["P50-1","P50-2","P50-3","P50-4"]],["T51","hygiene.clean","Limpieza y lavado","Cleaning and washing",["P51-1","P51-2","P51-3","P51-4","P51-5"]],["T52","hygiene.clean","Saneamiento e higiene","Sanitation and hygiene",["P52-1","P52-2","P52-3","P52-4","P52-5"]],["T53","hygiene.clean","Gestión de residuos","Waste management",["P53-1","P53-2","P53-3","P53-4"]],["T54","food.fresh","Cocción","Cooking",["P54-1","P54-2","P54-3","P54-4","P54-5","P54-6"]],["T55","food.fresh","Preparación de alimentos","Food preparation",["P55-1","P55-2","P55-3","P55-4","P55-5","P55-6"]],["T56","food.fresh","Conservación y distribución","Food holding and distribution",["P56-1","P56-2","P56-3","P56-4"]],["T57","shelter.temporary","Refugio temporal","Temporary shelter",["P57-1","P57-2","P57-3","P57-4","P57-5"]],["T58","shelter.sleep","Descanso y alojamiento","Bedding and accommodation",["P58-1","P58-2","P58-3","P58-4","P58-5","P58-6"]],["T59","shelter.repairs","Protección y acondicionamiento","Protection and shelter setup",["P59-1","P59-2","P59-3","P59-4","P59-5","P59-6"]],["T60","rescue.gear","Protección de cabeza, ojos y rostro","Head, eye and face protection",["P60-1","P60-2","P60-3","P60-4"]],["T61","rescue.gear","Protección respiratoria","Respiratory protection",["P61-1","P61-2","P61-3","P61-4"]],["T62","rescue.gear","Protección corporal y extremidades","Body and limb protection",["P62-1","P62-2","P62-3","P62-4","P62-5","P62-6"]],["T63","rescue.gear","Equipos de extinción","Fire suppression equipment",["P63-1","P63-2","P63-3","P63-4","P63-5"]],["T64","rescue.gear","Detección y prevención","Detection and prevention",["P64-1","P64-2","P64-3","P64-4","P64-5"]],["T65","rescue.gear","Equipamiento especializado","Specialized firefighting equipment",["P65-1","P65-2","P65-3","P65-4","P65-5"]],["T66","emergency.tools","Herramientas manuales","Hand tools",["P66-1","P66-2","P66-3","P66-4","P66-5","P66-6","P66-7","P66-8","P66-9","P66-10"]],["T67","emergency.tools","Herramientas eléctricas","Power tools",["P67-1","P67-2","P67-3","P67-4","P67-5","P67-6"]],["T68","emergency.tools","Herramientas de trabajo pesado","Heavy-duty tools",["P68-1","P68-2","P68-3","P68-4","P68-5","P68-6"]]]
const groupFor=new Map(filterGroups.flatMap(g=>[g[0],...g[4]].map(id=>[id,g] as const)))
const words=catalog as Record<string,string[]>
const rulesMap=intakeRules.m as Record<string,Record<string,number>>
const fieldsMap=intakeRules.f as unknown as [string,string,Record<string,string[]>][]
const caseNo=(id:number)=>'HOS-CAS-'+String(id).padStart(6,'0')
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()

const labels:Record<string,string[]>={
equipment:['equipos','equipment units'],'area-01':['Bienes y suministros','Goods or supplies'],'area-02':['Transporte y logística','Transportation and logistics'],'area-03':['Instalaciones y almacenamiento','Facilities and storage'],'area-04':['Equipamiento y capacidad operativa','Equipment and operational capacity'],'area-05':['Servicios profesionales y especializados','Professional and specialized services'],'area-06':['Otra ayuda','Other help'],
changeField:['Campo corregido','Corrected field'],newValue:['Valor nuevo','New value'],oldValue:['Valor anterior','Previous value'],correct_detail:['Proponer una corrección del reporte','Suggest a report correction'],confirm_source:['Confirmar solicitud original','Confirm original request'],propose_need:['Proponer cambio o precisión del recurso','Propose change or clarification of resource'],approve_need:['Confirmar cambio','Confirm change'],reject_need:['Rechazar propuesta','Reject proposal'],pendingNeed:['Cambio pendiente de confirmación','Change awaiting confirmation'],reason:['Motivo del cambio','Reason for change'],reference:['Referencia','Reference'],previous:['Valores anteriores','Previous values'],original:['Datos originales','Original data'],proposed:['Valores propuestos','Proposed values'],submittedBy:['Propuesto por','Proposed by'],proposal:['Propuesta','Proposal'],position:['Ítem','Item'],persons:['Personas','People'],duration:['Duración','Duration'],attach:['Vincular necesidad al caso','Link request to case'],create:['Verificar emergencia y crear caso','Verify emergency and open case'],verify:['Verificar necesidad o recurso','Verify request or resource'],link:['Vincular al caso','Link to case'],assign:['Asignar','Allocate'],edit:['Modificar o anular','Edit or cancel'],cancel:['Anulado','Cancelled'],plan:['Planificar transporte','Plan transport'],send:['Confirmar salida','Confirm departure'],travel:['En tránsito · Entrega pendiente','In transit · Delivery pending'],track:['Actualizar estado del transporte','Update Shipment Status'],shipmentStatus:['Estado del transporte','Shipment status'],ship_route:['En ruta','En route'],ship_wait:['En espera','On hold'],ship_customs:['En aduana','At customs'],ship_delay:['Retraso','Delayed'],ship_issue:['Incidencia','Issue reported'],ship_other:['Otro','Other'],deliver:['Verificar entrega','Verify delivery'],receive:['Confirmar recepción','Confirm receipt'],issue:['Incidencia pendiente','Unresolved issue'],done:['Recibido','Received'],deposit:['Confirmar ingreso en almacén','Confirm warehouse receipt'],note:['Notas','Notes'],close:['Cerrar caso','Close case'],qty:['Cantidad','Quantity'],product:['Producto o servicio','Product or service'],unit:['Unidad','Unit'],location:['Ubicación','Location'],stop:['Tipo de destino','Destination type'],destination:['Destino','Destination'],driver:['Conductor','Driver'],carrier:['Transportista','Carrier'],phone:['Teléfono','Phone'],vehicle:['Vehículo y placa','Vehicle and plate'],departure:['Salida prevista','Planned departure'],eta:['Llegada estimada','Estimated arrival'],collector:['Recogido por','Collected by'],released:['Entregado por','Released by'],receiver:['Recibido por','Received by'],extra:['Retiro adicional para HumanOS','Extra pickup for HumanOS'],warehouse:['Almacén y ubicación','Warehouse and location'],condition:['Condición','Condition'],intermediate:['Punto intermedio','Intermediate stop'],final:['Destino final','Final destination'],ok:['Conforme','Accepted'],exception:['Justificación de la sustitución','Substitution reason'],before:['Cantidad anterior','Previous quantity'],leg:['Tramo','Leg'],caseId:['Caso HumanOS','HumanOS case'],offer:['Recurso','Resource'],waybill:['Guía','Waybill'],city:['Ciudad','City'],country:['País','Country'],contacts:['Contactos','Contacts'],items:['Artículos','Items'],locations:['Ubicaciones','Locations'],summary:['Resumen','Summary'],email:['Correo','Email'],firstName:['Nombre','First name'],lastName:['Apellido','Last name'],category:['Categoría','Category'],sub:['Subcategoría','Subcategory'],range:['Intervalo','Range'],urgency:['Urgencia','Urgency'],people:['Personas','People'],availability:['Disponibilidad','Availability'],provider:['Proveedor','Provider'],organization:['Organización','Organization']}
function MapView({rows}:{rows:{x:number;y:number;label:string;route:string;approx:boolean}[]}){
const ref=useRef<HTMLDivElement>(null)
useEffect(()=>{let off=false,map:import('leaflet').Map|undefined
import('leaflet').then(L=>{if(off||!ref.current)return;map=L.map(ref.current,{scrollWheelZoom:false}).setView([15,0],2)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:18}).addTo(map)
const bounds=L.latLngBounds([])
for(const r of rows){bounds.extend([r.x,r.y]);const el=document.createElement('a');el.textContent=r.label;el.href='#'+r.route;L.circleMarker([r.x,r.y],{color:r.approx?'#a15800':'#006f6f',fillOpacity:.7}).bindPopup(el).addTo(map)}
if(rows.length)map.fitBounds(bounds,{maxZoom:11,padding:[25,25]})
});return()=>{off=true;map?.remove()}},[JSON.stringify(rows)])
return <div ref={ref} className="opsmap"/>}
function RequestInfo({x,en,single,render}:{render:(v:unknown)=>ReactNode;x:Source;en:boolean;single:boolean}){
const {db}=useOperator()
const [expanded,expand]=useState(single)
const [attachments,setAttachments]=useState<SignalMediaFile[]|null>()
const [original,setOriginal]=useState<unknown>()
const [details,inspect]=useState(false)
useEffect(()=>{if(!expanded)return;let live=true
void (async()=>{try{const r=await db.rpc('humanos_signal_media',{p_references:[x.ref]})
if(live)setAttachments(r.error?null:r.data?.filter(m=>m.reference===x.ref&&m.bucket==='need-evidence')||[])}catch{if(live)setAttachments(null)}})()
return()=>{live=false}},[db,x.ref,expanded])
useEffect(()=>{if(!details)return;let live=true
void (async()=>{try{const r=await (db.rpc.bind(db) as unknown as Rpc)('hos_operations_v3',{p:{action:'detail',id:x.id}})
if(live)setOriginal(r.error||(r.data as {ref?:string})?.ref!==x.ref?false:r.data)}catch{if(live)setOriginal(false)}})()
return()=>{live=false}},[db,x.id,x.ref,details])
return <><details open={expanded} onToggle={e=>expand(e.currentTarget.open)}><summary>{en?'Evidence':'Evidencias'}</summary>{expanded&&<SignalMedia es={!en} db={db} files={attachments}/>}</details>
<details onToggle={e=>inspect(e.currentTarget.open)}><summary>{en?'View full submission':'Ver información completa del solicitante'}</summary>{details&&(original===false?(en?'Unable to load':'No se pudo consultar'):original?render(original):'…')}</details></>
}
type NeedNotice={kind:'attach'|'close';case_id:number;state:string;at:string}
function RequestNotices({requestId,cid,en}:{requestId:number;cid:number;en:boolean}){
 const {db}=useOperator()
 const [rows,setRows]=useState<NeedNotice[]|null>(),[refresh,update]=useState(0)
 const t=(a:string,b:string)=>en?b:a
 useEffect(()=>{
 let active=true,sequence=0
 async function check(){
 const n=++sequence
 try{
 const rpc=db.rpc.bind(db) as unknown as (name:string,args:{request_id:number})=>Promise<{data:NeedNotice[];error:unknown}>
 const r=await rpc('hos_request_notice_status',{request_id:requestId})
 if(r.error||!Array.isArray(r.data))throw Error()
 if(active&&n===sequence)setRows(r.data.filter(x=>x.case_id===cid))
 }catch{if(active&&n===sequence)setRows(null)}
 }
 void check()
 const timer=setInterval(check,60000)
 return ()=>{active=false;clearInterval(timer)}
 },[db,requestId,cid,refresh])
 const labels:Record<string,string>={
 queued:t('Pendiente de envío','Queued'),sending:t('En proceso','Processing'),
 accepted:t('Aceptado por Resend','Accepted by Resend'),no_email:t('Sin correo registrado','No email on file'),
 check_contact:t('No enviado · Revisar correo del solicitante','Not sent · Review requester email'),
 failed:t('Revisar envío · Sin confirmación del proveedor','Review needed · Provider acceptance unconfirmed')}
 return <article><h3>{t('Correos al solicitante','Requester emails')} · {caseNo(cid)}</h3>
 {rows===undefined?<p>…</p>:rows===null?<p>{t('No se pudo consultar el historial.','Email history unavailable.')}</p>:rows.length===0?<small>{t('Sin avisos registrados. Las nuevas vinculaciones y cierres se revisan cada minuto.','No notices recorded. New links and case closures are checked every minute.')}</small>:rows.map(r=><p key={r.kind}><strong>{r.kind==='attach'?t('Vinculación','Case linked'):t('Cierre','Case closed')}</strong> · {labels[r.state]||'—'} · <small>{new Date(r.at).toLocaleString(en?'en-US':'es',{timeZone:'UTC'})} UTC</small></p>)}
 <button type="button" onClick={()=>update(n=>n+1)}>{t('Actualizar avisos','Refresh notices')}</button>
 </article>
}
export default function Home(){
const {db,userId}=useOperator(),rpc=db.rpc.bind(db) as unknown as Rpc
const [shipmentFilter,setShipmentFilter]=useState('')
const [en,language]=useState(false),[route,setRoute]=useState('home'),[data,setData]=useState<Board>(),[error,fail]=useState(''),[busy,wait]=useState(false),[notice,notify]=useState(''),[sync,setSync]=useState(false),[filters,filter]=useState<Values>({}),[detail,show]=useState<unknown>(),[media,files]=useState<SignalMediaFile[]|null>(),[choice,pick]=useState<Values>({})
const sending=useRef(false),seq=useRef(0),channel=useRef<BroadcastChannel|null>(null)
const t=(es:string,eng:string)=>en?eng:es
const lab=(id?:string)=>id&&Object.hasOwn(labels,id)?labels[id][+en]:id||'—'
const name=(id?:string)=>id&&Object.hasOwn(words,id)?words[id][+en]+' · '+id:lab(id)
const date=(s:string)=>new Date(s).toLocaleString(en?'en-US':'es-VE',{timeZone:'UTC'})+' UTC'
async function reload(){const v=++seq.current;try{const res=await rpc('hos_operations_v3',{p:{action:'read'}});if(res.error)throw Error();if(v===seq.current){setData(res.data as Board);fail('');notify('')}}catch{if(v===seq.current)fail('READ')}}
useEffect(()=>{const nav=()=>{setRoute(location.hash.slice(1)||'home');show(undefined);files(undefined);filter({});pick({});window.scrollTo(0,0)}
nav();language(localStorage.getItem('hos-locale')!=='es');void reload()
const refresh=()=>{if(!sending.current){if(!document.querySelector('.ops form[data-dirty]'))void reload()}}
if('BroadcastChannel' in window){channel.current=new BroadcastChannel('hos-live');channel.current.onmessage=()=>{if(document.querySelector('.ops form[data-dirty]'))notify('stale');else refresh()}}
const timer=setInterval(()=>{if(!document.hidden)refresh()},60000)
window.addEventListener('hashchange',nav);window.addEventListener('online',refresh)
return()=>{channel.current?.close();clearInterval(timer);window.removeEventListener('hashchange',nav);window.removeEventListener('online',refresh)}
},[])
const [view,idText]=route.split('-'),id=Number(idText)
useEffect(()=>{if(view!=='record'||!id)return;let active=true
const x=data?.sources.concat(data.archive).find(r=>r.id===id)
if(!x)return
void (async()=>{try{const r=await rpc('hos_operations_v3',{p:{action:'detail',id}});if(active)show(r.error||(r.data as {ref?:string})?.ref!==x.ref?false:r.data)}catch{if(active)show(false)}})()
if(!data?.archive.includes(x))void (async()=>{const r=await db.rpc('humanos_signal_media',{p_references:[x.ref]});if(active)files(r.error?null:r.data?.filter(m=>m.reference===x.ref&&m.bucket===(x.kind==='NEED'?'need-evidence':'capability-evidence'))||[])})()
return()=>{active=false}},[view,id,data?.rev])
const link=(r:string,title:ReactNode)=><a href={'#'+r} className="pill">{title} →</a>
const guideStart=({map:3,emergencies:4,needs:5,linked:6,offers:8,compare:9,match:10,assigned:10,stock:12,jobs:13,evidence:16,closed:17,archive:18} as Record<string,number>)[view] ??
  (view==='record'?(data?.sources.find(x=>x.id===id)?.kind==='CAPABILITY'?8:6):view==='move'?(data?.moves.find(x=>x.id===id)?.stage==='plan'?11:13):2)
const head=<header><a href="#home"><strong>Human<span>OS</span></strong>　{t('Centro de operaciones','Operations Center')}</a><small>{data&&date(data.at)}</small><button onClick={()=>{localStorage.setItem('hos-locale',en?'es':'en');language(!en)}}>{en?'Español':'English'}</button><button onClick={()=>void reload()}>{t('Actualizar','Refresh')}</button><UserGuide en={en} start={guideStart}/><button onClick={async()=>{const result=await db.auth.signOut({scope:'local'});if(result.error){alert(t('No se pudo cerrar la sesión. Vuelve a intentarlo.','Sign out failed. Please retry.'));return}location.reload()}}>{t('Salir','Sign out')}</button></header>
if(!data)return <main className="ops">{head}<p>{error?t('No se pudieron verificar los datos. Vuelve a intentar.','Could not verify data. Retry.'):t('Consultando Supabase…','Reading Supabase…')}</p></main>
const board=data,{sources,lines,cases,moves,audit,archive}=board
const src=(i:number)=>sources.find(x=>x.id===i),line=(i:number)=>lines.find(x=>x.id===i),cs=(i?:number)=>cases.find(c=>c.id===i)
const belongs=(x:Source)=>lines.filter(l=>l.intake===x.id&&l.kind!=='STOCK')
const needs=sources.filter(x=>x.kind==='NEED'),sup=sources.filter(x=>x.kind==='CAPABILITY'),goods=lines.filter(l=>l.kind!=='NEED')
const associations=new Map(audit.filter(a=>a.action==='attach'&&a.intake&&a.case_id).map(a=>[a.intake!,a.case_id!]))
const linked=(x:Source)=>associations.has(x.id)
const attached=needs.filter(x=>linked(x)&&cs(associations.get(x.id))?.closed===false)
const requestsFor=(caseId:number)=>needs.filter(x=>associations.get(x.id)===caseId)
const pendingChange=(intake:number,pos:number)=>audit.find(a=>a.action==='propose_need'&&a.intake===intake&&Number(a.details.position)===pos&&!audit.some(b=>['approve_need','reject_need'].includes(b.action)&&Number(b.details.proposal)===a.id))
const bounds=(v:(number|null)[])=>v[0]==null&&v[1]==null?t('Se desconoce','Unknown'):v[1]==null?String(v[0])+'+':v[0]==null?'≤ '+v[1]:v.join(' – ')
const waiting=(x:Source)=>!x.items?.length||belongs(x).length!==x.items.length
const statusText=(x:Source)=>x.items?.some((_,i)=>pendingChange(x.id,i))?lab('pendingNeed'):waiting(x)&&x.items?.length&&x.items.every((_,i)=>belongs(x).some(l=>l.pos===i)||audit.some(a=>a.action==='confirm_source'&&a.intake===x.id&&Number(a.details.position)===i))?t('Verificada · Recursos por precisar','Verified · Resources pending'):waiting(x)?t('Pendiente de verificación','Pending verification'):t('Verificada','Verified')
const display=(key?:string)=>key&&Object.hasOwn(words,key)?words[key][+en]:lab(key)
const placeText=(parts:(string|undefined)[])=>{const seen=new Set<string>();return parts.filter(s=>{if(!s||seen.has(clean(s)))return false;seen.add(clean(s));return true}).map(s=>s&&/^[A-Z]{2}$/.test(s)?new Intl.DisplayNames([en?'en':'es'],{type:'region'}).of(s):s).join(' · ')}
const loc=(x:Source)=>x.locations?.map(l=>placeText([l.city,l.municipality,l.region,l.country])).join(' / ')||placeText([x.place,x.city,x.region,x.country||x.offer_country])||t('Ubicación pendiente','Location pending')
const prod=(i:Item)=>display(i.product||i.sub||i.category||i.area)
const amount=(i:Item)=>i.persons?bounds(i.persons)+' '+t('personas','people'):[i.declared??(i.range?bounds(i.range):undefined)??i.estimate??t('Por confirmar','Unconfirmed'),i.unit&&display(i.unit)].filter(Boolean).join(' ')
const rr=(x:Source)=>link('record-'+x.id,x.ref)
function offerState(x:Source){
const count=x.items?.length||0,done=belongs(x).filter(l=>l.kind==='CAPABILITY'&&l.pos>=0&&l.pos<count)
const event=audit.find(a=>a.action==='verify'&&a.intake===x.id&&done.some(l=>l.id===a.line_id))
const assigned=moves.some(m=>m.stage!=='cancel'&&done.some(l=>l.id===m.supply))
return <div><strong style={{color:done.length===count&&count?'#65e6ce':'#ffcf81'}}>{!count||x.incomplete?t('Revisión manual','Manual review'):!done.length?t('Pendiente de verificación','Pending verification'):done.length===count?t('Oferta verificada','Verified offer'):t('Verificación parcial','Partially verified')} {count>1&&(' · '+done.length+'/'+count)}</strong>
{event&&<div><small>{t('Última verificación','Last verified')} · {date(event.recorded)}</small></div>}
{done.length>0&&<p>{assigned?t('Con asignaciones','Allocations recorded'):t('Sin asignar a un caso','Not allocated to a case')}</p>}</div>}
function offerSheet(payload:unknown){
type Section={title?:string;fields?:{label?:string;value?:unknown}[]}
const data=payload as {original?:{sections?:Section[]};sections?:Section[]}
const parts=data.original?.sections||data.sections
if(!Array.isArray(parts)||!parts.length||!parts.every(s=>s&&Array.isArray(s.fields)))return <><p>{t('Este registro no tiene un formulario desglosado.','No formatted submission is available for this record.')}</p><details><summary>{t('Datos de origen','Source data')}</summary>{tree(payload)}</details></>
const answer=(v:unknown):string=>Array.isArray(v)?v.map(answer).join(', '):typeof v==='boolean'?(v?t('Sí','Yes'):t('No','No')):v==null||v===''?t('Sin especificar','Not provided'):typeof v==='object'?Object.values(v).map(answer).join(' · '):String(v)
return <><small>{t('Respuestas en el idioma del formulario.','Answers are shown in the original form language.')}</small>
{parts.map((section,index)=><article key={index}><h3>{section.title||t('Sección','Section')+' '+(index+1)}</h3>
<dl style={{padding:0,border:0}}>{section.fields?.map((field,j)=><div key={j} style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,255px),1fr))',gap:'4px 20px',padding:'8px 0',borderBottom:'1px solid #254455'}}>
<dt>{field.label?.replace(/\s*\*$/,'')||t('Respuesta','Answer')+' '+(j+1)}</dt><dd style={{whiteSpace:'pre-wrap',margin:0}}>{answer(field.value)}</dd></div>)}</dl></article>)}</>}
const offerTitle=(x:Source)=>x.items?.[0]?.area&&x.items.every(i=>i.area===x.items?.[0]?.area)?display(x.items[0].area):x.help_type
const row=(x:Source)=><div className="oprow" key={x.id}><div>{rr(x)} <small>{date(x.at_time)}</small><h3>{x.title||offerTitle(x)||display(x.event_code)}</h3><small>{loc(x)}{x.urgency&&" · "+x.urgency}</small>{x.kind==="CAPABILITY"&&!archive.includes(x)&&offerState(x)}</div><div>{x.kind==='CAPABILITY'&&!archive.includes(x)?balances(x):x.items?.length?x.items.map((i,j)=><p key={j}>{prod(i)} · {amount(i)}</p>):t('Revisión manual','Manual review')}</div></div>
const available=(l:Line)=>l.available>0&&(!l.expires||l.expires>=board.at.slice(0,10))
const freeOffers=sup.filter(x=>waiting(x)||belongs(x).some(available))
const assignedMoves=moves.filter(m=>m.stage!=='cancel'&&line(m.supply)?.kind==='CAPABILITY'&&cs(line(m.demand)?.case_id)?.closed===false)
const assignedOffers=sup.filter(x=>assignedMoves.some(m=>line(m.supply)?.intake===x.id))
const matchLink=(x:Source)=>link('match-'+x.id,t('Comparar ofertas','Compare offers'))
function balances(x:Source){
return x.items?.map((i,j)=>{
const l=belongs(x).find(v=>v.pos===j)
if(!l)return <p key={j}>{prod(i)} · {amount(i)} · {t('Por verificar','Pending verification')}</p>
if(!available(l))return null
return <p key={j}>{prod(i)} · <strong>{t('Disponibles','Available')} · {l.available} {display(l.unit)}</strong></p>
})}
function caseOffers(){
return <section><p>{t('Solo cantidades asignadas a casos activos','Only quantities allocated to active cases')}</p>
{!assignedOffers.length&&<p>{t('Sin asignaciones','No allocations')}</p>}
{assignedOffers.map(x=><article key={x.id}>{rr(x)}
{assignedMoves.filter(m=>line(m.supply)?.intake===x.id).map(m=>{
const n=line(m.demand)!,o=line(m.supply)!
return <article key={m.id}>{caseLink(n.case_id!)} {link('record-'+n.intake,src(n.intake)?.ref||'—')}
<h3>{t('Asignado al caso','Allocated to case')} · {m.qty} {display(o.unit)} · {display(o.product)}</h3>
{openDetail('move-'+m.id,dispatchNo(m)+' · '+lab(m.stage))}</article>})}</article>)}</section>}
function matchView(x:Source,target:number){
return <section><h2>{t('Comparar ofertas','Compare offers')} · {x.ref}</h2>{caseLink(target)} {rr(x)}
<p>{x.title} · {loc(x)}</p>
{x.items?.map((it,pos)=>{
const l=belongs(x).find(v=>v.pos===pos)
const block=pendingChange(x.id,pos)
const key='compare'+pos
const related=(o:Line)=>{const a=src(o.intake)?.items?.[o.pos];return l&&l.product===o.product&&l.unit===o.unit?3:it.sub&&it.sub===a?.sub?2:it.category&&it.category===a?.category?1:0}
const options=goods.filter(o=>available(o)&&(!l||o.unit===l.unit)).sort((a,b)=>related(b)-related(a)||a.id-b.id)
const chosen=options.find(o=>String(o.id)===choice[key])
const qty=Number(choice[key+'qty'])
const dest=x.locations?.filter(d=>!it.destinations?.length||it.destinations.includes(d.id))
const place=dest?.length?loc({...x,locations:dest}):!it.destinations?.length&&x.place?loc(x):''
const confirmed=audit.some(a=>a.intake===x.id&&a.action==='confirm_source'&&Number(a.details.position)===pos)
const limit=chosen?Math.min(chosen.available,l?.available??chosen.available):0
return <article key={pos}><h3>{prod(it)} · {amount(it)}</h3>
{it.persons&&<p>{t('El rango indica personas. La cantidad de equipos debe confirmarse por separado.','The range counts people. Confirm the equipment quantity separately.')}</p>}
{l&&<p>{t('Falta asignar','Still needed')} · {l.available} {display(l.unit)} · {display(l.product)}</p>}
{block?<>{lab('pendingNeed')} · {link('record-'+x.id,t('Revisar propuesta','Review proposal'))}</>:l&&!available(l)?t('Cantidad cubierta','Fully allocated'):<>
<label>{t('Ofertas verificadas e inventario disponible','Verified offers and available inventory')}
<select value={choice[key]||''} onChange={e=>pick({...choice,[key]:e.target.value,[key+'qty']:''})}>
<option value="">{t('Seleccionar recurso','Select resource')} ({options.length})</option>
{options.map(o=><option key={o.id} value={o.id}>{related(o)===3?t('Producto y unidad','Product and unit'):related(o)===2?t('Misma subcategoría','Same subcategory'):related(o)===1?t('Misma categoría','Same category'):t('Otro recurso','Other resource')} · {o.kind==='STOCK'?'INV ':''}{src(o.intake)?.ref} · {display(o.product)} · {o.available} {display(o.unit)} · {o.location}</option>)}</select></label>
{!options.length&&<p>{t('Sin saldos compatibles disponibles','No compatible balances available')}</p>}
{chosen&&<article key={chosen.id}>
{link('record-'+chosen.intake,src(chosen.intake)?.ref||'—')} · {display(chosen.product)} · {chosen.location}
<p>{t('Disponible ahora','Available now')} · {chosen.available} {display(chosen.unit)}</p>
{!l&&!confirmed?<p>{link('record-'+x.id,t('Confirmar primero la solicitud original','Confirm the original request first'))}</p>:
form(l?'assign':'propose_need',l?{line:l.id,offer:chosen.id}:{id:x.id,pos,caseId:target,original:it,locations:x.locations||[]},<>
{!l&&<><p>{t('Puedes confirmar el cambio en la ficha de la necesidad. Solo «Asignar» reserva existencias y abre logística.','You can confirm the change in the request. Only allocation reserves stock and opens logistics.')}</p>
<input type="hidden" name="candidate" value={(src(chosen.intake)?.ref||"")+" · L"+chosen.id}/><input type="hidden" name="product" value={chosen.product}/><input type="hidden" name="unit" value={chosen.unit}/>{input('location',place)}</>}
{l&&chosen.product!==l.product&&input('exception')}
<label>{t('Cantidad','Quantity')} · {display(chosen.unit)}<input name="qty" type="number" required min={0.001} max={limit} step={0.001} value={choice[key+'qty']||''} onChange={e=>pick({...choice,[key+'qty']:e.target.value})}/></label>
<p role="status">{qty>0&&qty<=limit?t('Saldo si se asigna','Balance if allocated')+' · '+Number((chosen.available-qty).toFixed(3))+' '+display(chosen.unit):t('Máximo','Maximum')+' · '+limit}</p>
</>,true)}
</article>}</>}
</article>})}</section>}
const menus:[string,string,number][]=[['cases',t('Casos activos','Active cases'),cases.filter(c=>!c.closed).length],['emergencies',t('Emergencias','Emergency'),needs.filter(x=>!linked(x)&&!cases.some(c=>c.source===x.id)).length],['needs',t('Necesidades sin caso','Unlinked requests'),needs.filter(x=>!linked(x)).length],['offers',t('Ofertas disponibles','Available offers'),freeOffers.length],['linked',t('Necesidades con caso','Linked requests'),attached.length],['assigned',t('Ofertas con caso','Linked offers'),assignedOffers.length],['stock',t('Inventario interno','Internal inventory'),goods.filter(x=>x.kind==='STOCK').length],['closed',t('Casos cerrados','Closed cases'),cases.filter(c=>c.closed).length],['archive',t('Archivo','Archive'),archive.length]]

const title=menus.find(m=>m[0]===view)?.[1]
function panel(k:string,arr:Source[]){
const paired=sync&&view==='home'&&['needs','offers'].includes(k)
const pool=paired?[...pending,...freeOffers]:arr
const locale=en?'en':'es'
const value=(field:string)=>filters[k+field]||''
const cat=value('category'),sub=value('sub'),type=value('type'),product=value('product')
const byRecord=new Map<number,Line[]>()
for(const l of lines)if(l.kind!=='STOCK'){const a=byRecord.get(l.intake)||[];a.push(l);byRecord.set(l.intake,a)}
const catalogGroups=filterGroups.filter(([,s])=>(!cat||s.startsWith(cat+'.'))&&(!sub||s===sub))
const options=(ids:string[],label:(id:string)=>string=display)=>Array.from(new Set(ids.filter(Boolean))).map(id=>[id,label(id)]).sort((a,b)=>a[1].localeCompare(b[1],locale))
const labelRegion=new Intl.DisplayNames([locale],{type:'region'})
const countryName=(s:string)=>/^[A-Z]{2}$/.test(s)?labelRegion.of(s)||s:s
const places=(x:Source)=>x.locations?.length?x.locations:[{country:x.country||x.offer_country,region:x.region,city:x.city||x.place,municipality:undefined,id:'',urgency:x.urgency}]
const allPlaces=pool.flatMap(places)
const localPlaces=allPlaces.filter(a=>!value('country')||a.country===value('country'))
const regions=localPlaces.filter(a=>!value('region')||a.region===value('region'))
const cities=regions.filter(a=>!value('municipality')||a.municipality===value('municipality'))
const update=(field:string,v:string)=>{
 const next={...filters}
 for(const key of paired&&sharedKeys.includes(field)?['needs','offers']:[k]){
  next[key+field]=v
  for(const child of childrenOf[field]||[])delete next[key+child]
 }
 filter(next)
}
const choiceMenu=(field:string,label:string,entries:string[][])=>{
 const selected=value(field)
 return <label key={field}>{label}<select name={k+'-'+field} value={selected} onChange={e=>update(field,e.target.value)}>
 <option value="">{t('Todos','All')}</option>
 {selected&&!entries.some(([id])=>id===selected)&&<option value={selected}>{t('Sin resultados','No results')}</option>}
 {entries.map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
}
const itemRows=(x:Source)=>{
 const verified=byRecord.get(x.id)||[]
 return (x.items||[]).flatMap((i,pos)=>{
 const l=verified.find(r=>r.pos===pos)
 if((k==='offers'||paired)&&x.kind==='CAPABILITY'&&l&&!available(l))return []
 const g=groupFor.get(i.product||'')||groupFor.get(i.type||'')
 const s=i.sub||g?.[1]||''
 return [{i,l,s,c:i.category||s.split('.')[0],group:i.type||g?.[0]}]
 })
}
const matchGroup=({c,s,group}:ReturnType<typeof itemRows>[number])=>(!cat||cat===c)&&(!sub||sub===s)&&(!type||type===group)
const serviceCodes=type?[]:Object.keys(words).filter(s=>s.includes('.')&&s!=='unit.other'&&(!cat||s.startsWith(cat+'.'))&&(!sub||s===sub)&&!filterGroups.some(g=>g[1]===s))
const codes=catalogGroups.filter(g=>!type||g[0]===type).flatMap(g=>g[4])
const extras=pool.flatMap(x=>itemRows(x).filter(matchGroup).flatMap(({i,l})=>[i.product,l?.product].filter((id):id is string=>!!id&&!groupFor.has(id))))
const urgencyKey=(u:string)=>({'urgency-01':'CRITICAL','urgency-02':'HIGH','urgency-03':'MODERATE'} as Values)[u]||u
const urgencyName=(u:string)=>({CRITICAL:t('Crítica','Critical'),HIGH:t('Alta','High'),MODERATE:t('Moderada','Moderate'),'urgency-01':t('Crítica','Critical'),'urgency-02':t('Alta','High'),'urgency-03':t('Moderada','Moderate')} as Values)[u]||u
const list=arr.filter(x=>{
 if(value('reference')&&x.ref!==value('reference')||value('date')&&!x.at_time.startsWith(value('date'))||value('event')&&x.event_code!==value('event'))return false
 const geo=sharedKeys.slice(4).some(value)||value('urgency')
 const targets=geo?places(x).filter(a=>(!value('country')||a.country===value('country'))&&(!value('region')||a.region===value('region'))&&(!value('municipality')||a.municipality===value('municipality'))&&(!value('city')||a.city===value('city'))&&(!value('urgency')||urgencyKey(a.urgency||x.urgency||'')===value('urgency'))):places(x)
 if(!targets.length)return false
 if((cat||sub||type||product||value('area'))&&!itemRows(x).some(r=>matchGroup(r)&&(!value('area')||r.i.area===value('area'))&&(!product||r.s===product||r.i.product===product||r.l?.product===product)&&(!geo||!r.i.destinations?.length||targets.some(a=>r.i.destinations?.includes(a.id)))))return false
 return !value('search')||clean([x.ref,x.title,x.legacy,x.urgency,x.help_type,x.event_code,loc(x),x.locations?.map(a=>a.urgency).join(' '),x.items?.map(i=>prod(i)+' '+amount(i)).join(' '),byRecord.get(x.id)?.map(l=>display(l.product)).join(' ')].join(' ')).includes(clean(value('search')))
})
const controls=<>
{choiceMenu('category',lab('category'),options(Object.keys(words).filter(id=>id==='other'||Object.keys(words).some(s=>s.startsWith(id+'.')&&id!=='unit'))))}
{choiceMenu('sub',lab('sub'),options(Object.keys(words).filter(id=>id.includes('.')&&id!=='unit.other'&&(!cat||id.startsWith(cat+'.')))))}
{choiceMenu('type',t('Tipo de producto','Product type'),catalogGroups.map(g=>[g[0],en?g[3]:g[2]]))}
{choiceMenu('product',lab('product'),options([...codes,...serviceCodes,...extras]))}
{choiceMenu('country',t('País','Country'),options(allPlaces.map(a=>a.country||''),countryName))}
{choiceMenu('region',t('Estado o región','State or region'),options(localPlaces.map(a=>a.region||''),s=>s))}
{choiceMenu('municipality',t('Municipio','Municipality'),options(regions.map(a=>a.municipality||''),s=>s))}
{choiceMenu('city',t('Ciudad o localidad','City or town'),options(cities.map(a=>a.city||''),s=>s))}
{choiceMenu('date',t('Fecha UTC','UTC date'),Array.from(new Set(arr.map(x=>x.at_time.slice(0,10)))).sort().reverse().map(d=>[d,new Date(d+'T00:00:00Z').toLocaleDateString(locale,{timeZone:'UTC'})]))}
{choiceMenu('reference',t('Referencia','Reference'),options(arr.map(x=>x.ref),s=>s))}
{k==='offers'?choiceMenu('area',t('Modalidad','Type of help'),options(Object.keys(labels).filter(s=>s.startsWith('area-')))):<>
{choiceMenu('event',t('Emergencia','Emergency'),options(Object.keys(words).filter(id=>id.startsWith('EM-'))))}
{choiceMenu('urgency',lab('urgency'),options(arr.flatMap(x=>places(x).map(a=>urgencyKey(a.urgency||x.urgency||''))),urgencyName))}</>}
<details><summary>{t('Buscar por texto (opcional)','Text search (optional)')}</summary><input aria-label={t('Buscar','Search')} type="search" value={value('search')} onChange={e=>update('search',e.target.value)}/></details>
<button type="button" onClick={()=>filter(Object.fromEntries(Object.entries(filters).filter(([key])=>!key.startsWith(k)&&!(paired&&sharedKeys.some(s=>key==='needs'+s||key==='offers'+s)))))}>{t('Limpiar filtros','Clear filters')}</button>
</>
return <section><h2>{menus.find(m=>m[0]===k)?.[1]} · {list.length}</h2>{k==='needs'&&view==='needs'?<details open={arr.length>1}><summary>{t('Filtros','Filters')}</summary><div className="grid4">{controls}</div></details>:<div className="grid4">{controls}</div>}<div className="scroll">{list.map(x=>k==='needs'&&view==='needs'?<article key={x.id}>
<small>{x.ref} · {date(x.at_time)}</small>
<h3>{x.title||x.event_label||display(x.event_code)} · {loc(x)}</h3>
<p>{lab('urgency')} · {x.urgency==='CRITICAL'?t('Crítica','Critical'):x.urgency||'—'}</p>
{requested(x)}
<RequestInfo render={tree} key={x.ref} x={x} en={en} single={arr.length===1}/>
{attachForm(x)}</article>:k==='linked'?<article key={x.id}>{row(x)}{association(x)}{matchLink(x)}</article>:row(x))}{!list.length&&<p>{t('Sin registros','No records')}</p>}</div></section>}
async function submit(e:FormEvent<HTMLFormElement>,action:string,args:Args){
e.preventDefault();if(sending.current||error==='READ'||notice)return
const f=e.currentTarget,fields=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,String(v).trim()]))
if(action==='correct_detail')action='propose_need'
if(action==='propose_need'&&fields.candidate){if(!fields.note){fail('INVALID');return}fields.note=fields.candidate+' · '+fields.note}
if(fields.caseId)args.caseId=Number(fields.caseId)
if(fields.line)args.line=Number(fields.line)
if(fields.offer)Object.assign(args,{offer:Number(fields.offer)})
for(const key of ['departure','eta'])if(fields[key])fields[key]=new Date(fields[key]).toISOString()
sending.current=true;wait(true);++seq.current;fail('')
try{
const uploads=Array.from(f.querySelector<HTMLInputElement>('input[type=file]')?.files||[])
if(uploads.length>10||uploads.some(x=>!x.size||x.size>52428800)){fail('FILE');return}
for(const [i,file] of uploads.entries()){
const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','video/mp4':'mp4','video/quicktime':'mov','application/pdf':'pdf'} as Values)[file.type]
if(!ext){fail('FILE');return}
const path=userId+'/'+crypto.randomUUID()+'.'+ext
const upload=await db.storage.from('hos-ops-evidence').upload(path,file,{upsert:false})
if(upload.error){fail('FILE');return}
fields['proof'+i]=path
}
const r=await rpc('hos_operations_v3',{p:{...args,action,fields,rev:board.rev,token:crypto.randomUUID()}})
if(r.error){fail(r.error.message.includes('STALE')?'STALE':'INVALID');return}
setData(r.data as Board);channel.current?.postMessage('updated');const updated=r.data as Board
const created=action==='assign'?updated.moves.find(m=>m.demand===args.line&&m.supply===args.offer&&!board.moves.some(old=>old.id===m.id)):undefined
if(action==='verify'){window.scrollTo(0,0)}
else if(action==='assign')location.hash=created?'move-'+created.id:'jobs'
else if(action==='approve_need'&&args.id&&updated.lines.some(l=>l.intake===args.id&&l.pos===args.pos))location.hash='match-'+args.id
else if(['approve_need','reject_need','propose_need'].includes(action)&&args.id)location.hash='record-'+args.id
else location.hash='home'
}catch{fail('READ')}finally{wait(false);sending.current=false}
}
const input=(key:string,value:string|number='',type='text',required=true,locked=false)=><label>{lab(key)}{!required?' *':''}<input name={key} type={type} readOnly={locked} defaultValue={value} required={required} min={type==='number'?0:undefined} step={type==='number'?0.001:undefined} maxLength={200}/></label>
const select=(key:string,opts:string[])=><label>{lab(key)}<select required name={key}><option value="">{t('Seleccionar','Select')}</option>{opts.map(a=><option key={a} value={a}>{lab(a)}</option>)}</select></label>
async function download(path:string){
const {data,error}=await db.storage.from('hos-ops-evidence').download(path)
if(error||!data){fail('READ');return}
const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=path.split('/').pop()||'file';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
}
function form(action:string,args:Args,children?:ReactNode,expanded=false){
return <details className="action" open={expanded||undefined}><summary>{lab(action)}</summary><form onInput={e=>e.currentTarget.dataset.dirty='1'} onSubmit={e=>void submit(e,action,args)}>{children}<label>{(action==='propose_need'||action==='correct_detail')?lab('reason'):lab('note')}<textarea name="note" required maxLength={1500}/></label><small>{t('* Opcional · No incluyas documentos de identidad ni datos médicos.','* Optional · Do not enter identity documents or patient data.')}</small><label>{t('Evidencia opcional · Fotos, videos o PDF','Optional evidence · Photos, videos or PDFs')}<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,application/pdf"/></label><label><input type="checkbox" required/> {t('Comprobé la información y autorizo este registro','I checked the information and confirm this entry')}</label><button className="go" disabled={busy||!!notice||error==='READ'}>{lab(action)}</button></form></details>}
const summary=(l:Line)=>display(l.product)+' · '+l.qty+' '+display(l.unit)+' · '+l.location+' · '+(l.kind==='NEED'?t('Por asignar','Unallocated'):t('Disponible','Available'))+' '+l.available
const openDetail=(r:string,title:string)=><a className="pill" target="_blank" rel="noopener" href={'#'+r}>{title} ↗</a>
const caseLink=(key:number)=>openDetail('case-'+key,t('Ver expediente del caso','View case file')+' · '+caseNo(key))
const dispatchNo=(m:Move)=>t('Despacho ','Dispatch ')+String(m.id).padStart(3,'0')
const progressBar=(label:string,value:number,total:number)=><label>{label} · {value} / {total} {total>0?'('+Math.floor(value*100/total)+'%)':''}<progress max={total||1} value={value}/></label>
function requested(x:Source){return x.items?.map((it,j)=><p key={j}><strong>{display(it.category)} · {prod(it)}</strong> — {lab('qty')} · {amount(it)}</p>)}
function association(x:Source){const key=associations.get(x.id);return key?<p>{caseLink(key)} · {statusText(x)}</p>:null}
function attachForm(x:Source){
if(linked(x))return association(x)
if(x.incomplete)return <p>{t('Revisar información original','Review original submission')}</p>
const choices=active.filter(c=>!cases.some(other=>other.source===x.id&&other.id!==c.id))
if(!choices.length)return <p>{link('record-'+x.id,t('Revisar emergencia','Review emergency'))}</p>
return <form onInput={e=>e.currentTarget.dataset.dirty='1'} onSubmit={e=>void submit(e,'attach',{id:x.id})}>
<label>{t('Caso HumanOS activo','Active HumanOS case')}<select name="caseId" required defaultValue=""><option disabled value="">{t('Selecciona un caso','Select a case')}</option>
{choices.map(c=>{const s=src(c.source);return <option key={c.id} value={c.id}>{caseNo(c.id)} · {s?.title||s?.event_label||s?.ref} · {s?loc(s):'—'}</option>})}</select></label>
<small>{t('La necesidad quedará pendiente de verificación dentro del caso.','The request will be pending verification in this case.')}</small>
<details><summary>{t('Notas opcionales','Optional notes')}</summary><textarea name="note" maxLength={1500}/></details>
<button className="go" disabled={busy||!!notice||!!error}>{lab('attach')}</button></form>}
function log(entries:Log[]){return <section><h2>{t('Trazabilidad','Timeline')}</h2>{entries.map(x=><details key={x.id}><summary>{date(x.recorded)} · {x.action==='verify'?t('Recurso verificado','Resource verified'):x.action==='track'?t('Actualización del transporte','Shipment update')+(x.details.shipmentStatus?' · '+lab(x.details.shipmentStatus):''):lab(x.action)} · {x.actor}</summary>{Object.entries(x.details).map(([k,v])=>k.startsWith('proof')?<button key={k} onClick={()=>void download(v)}>{t('Descargar evidencia','Download evidence')} {Number(k.slice(5))+1}</button>:<div key={k}>{lab(k)} · {k==='shipmentStatus'?lab(v):k==='position'?Number(v)+1:typeof v==='object'?tree(v):['unit','product'].includes(k)?display(String(v)):String(v)}</div>)}</details>)}</section>}
function tree(v:unknown):ReactNode{
if(v==null||v==='')return '—'
if(typeof v==='boolean')return v?t('Sí','Yes'):t('No','No')
if(typeof v!=='object')return String(v)
return <dl>{Object.entries(v).filter(([k])=>!/(token|secret|password|client_hash)/i.test(k)).map(([k,val])=><div key={k}><dt>{/^\d+$/.test(k)?Number(k)+1:lab(k)}</dt><dd>{tree(val)}</dd></div>)}</dl>}
function fulfillment(l:Line,items:Move[]){
const active=items.filter(m=>m.stage!=='cancel')
const supplies=Array.from(new Set(active.map(m=>m.supply)))
const assigned=Number((l.qty-l.available).toFixed(3))
return <div className="coverage">
<h3>{t('Estado de la necesidad','Request status')} · {display(l.product)} · {display(l.unit)}</h3>
<p>{l.location}</p>
<div className="metrics">{[[t('Solicitado','Requested'),l.qty],[t('Asignado','Allocated'),assigned],[t('Por asignar','Unallocated'),l.available],[t('Recepción final','Final receipt'),l.received]].map(([label,v])=><div key={label}><small>{label}</small><strong>{v}</strong></div>)}</div>
<div className="pair">{progressBar(t('Asignación','Allocation'),assigned,l.qty)}{progressBar(t('Recepción final','Final receipt'),l.received,l.qty)}</div>
<h3>{t('Ofertas relacionadas','Related offers')} · {new Set(supplies.map(s=>line(s)?.intake)).size}</h3>
{!supplies.length&&<p>{t('Sin recursos asignados','No resources allocated')}</p>}
{supplies.map(s=>{const o=line(s);if(!o)return <p key={s}>{t('Referencia pendiente','Reference unavailable')}</p>
const x=src(o.intake),qty=Number(active.filter(m=>m.supply===s).reduce((a,m)=>a+m.qty,0).toFixed(3))
return <article key={s}><strong>{o.kind==='STOCK'?t('Inventario interno','Internal stock'):t('Oferta','Offer')} · {x?.ref}</strong>
<p>{display(o.product)} · {o.location}</p>
<p>{t('Cantidad verificada','Verified quantity')} · {o.qty} {display(o.unit)}　{t('Asignado a esta necesidad','Allocated to this request')} · {qty}　{t('Disponible','Available')} · {o.available}</p>
{openDetail('record-'+o.intake,t('Ver oferta completa','View full offer'))}</article>})}
{items.length>0&&<><h3>{t('Logística y seguimiento','Logistics and tracking')}</h3>{items.map(moveRow)}</>}
</div>}
function linePanel(l:Line){
const n=l.kind==='NEED',c=cs(l.case_id),items=moves.filter(m=>m.demand===l.id||m.supply===l.id)
const selected=goods.find(o=>o.id===Number(choice['L'+l.id]))
const options=goods.filter(o=>available(o)&&o.unit===l.unit).sort((a,b)=>Number(b.product===l.product)-Number(a.product===l.product))
return <article key={l.id}>{n?fulfillment(l,items):<><h3>{l.kind==='CAPABILITY'?t('Recurso verificado','Verified resource')+' · '+display(l.product):summary(l)}</h3>
{l.kind==='CAPABILITY'&&<><p>{t('Cantidad verificada','Verified quantity')} · {l.qty} {display(l.unit)}　{t('Saldo disponible','Remaining balance')} · {l.available} {display(l.unit)}</p><p>{t('Ubicación registrada en la verificación','Location entered during verification')} · {l.location}</p>{audit.filter(a=>a.action==='verify'&&a.line_id===l.id).map(a=><small key={a.id}>{date(a.recorded)} · {lab('note')} · {a.details.note}</small>)}</>}<p>{src(l.intake)?.ref} · {t('Recibido','Received')} {l.received} {l.expires&&' · '+l.expires}</p>
{items.map(moveRow)}</>}
{n&&c&&!c.closed&&!pendingChange(l.intake,l.pos)&&available(l)&&form('assign',{line:l.id},<><label>{lab('offer')}<select required name="offer" value={choice['L'+l.id]||''} onChange={e=>pick({...choice,['L'+l.id]:e.target.value})}><option value="">{t('Selecciona una oferta','Select an offer')}</option>{options.map(o=><option key={o.id} value={o.id}>{o.kind==='STOCK'?'INV · ':''}{src(o.intake)?.ref} · {summary(o)}</option>)}</select></label>{selected&&<><p>{t('Máximo','Maximum')} {Math.min(selected.available,l.available)} · {link('record-'+selected.intake,t('Consultar origen','View source'))}</p>{selected.product!==l.product&&input('exception')}</>}{input('qty','','number')}</>)}
</article>}
function needReview(x:Source,it:Item,pos:number,target:number,l?:Line){
const args={id:x.id,caseId:target,pos,original:it,locations:x.locations||[]}
const records=audit.filter(a=>a.intake===x.id&&Number(a.details.position)===pos)
const proposal=pendingChange(x.id,pos)
const confirmed=records.some(a=>a.action==='confirm_source')
const locked=cs(target)?.closed||!!(l&&moves.some(m=>m.demand===l.id&&m.stage!=='cancel'))
const dest=x.locations?.filter(d=>!it.destinations?.length||it.destinations.includes(d.id))
const place=dest?.length?loc({...x,locations:dest}):!it.destinations?.length&&x.place?loc(x):''
const missing=t('Sin especificar','Not provided')
const rules=rulesMap[it.sub||'']||{}
const service=it.request==='service'
const asLabel=(key:string,v:unknown)=>{
 const field=fieldsMap[rules[key]]
 if(Array.isArray(v)&&v.length===2&&v.every(n=>n===null||typeof n==='number'))return bounds(v)
 return (Array.isArray(v)?v:[v]).map(n=>field?.[2]?.[String(n)]?.[+en]||display(String(n))).join(', ')
}
const corrections=records.filter(a=>a.action==='approve_need').map(a=>a.details.proposed as unknown as Values).filter(v=>v?.changeField)
const fieldLabel=(k:string)=>String(fieldsMap[rules[k]]?.[+en]||lab(k))
const given=(label:string,value?:string)=><label key={label}>{label}<input readOnly value={value||missing}/></label>
const prev=proposal?.details.proposed as unknown as Values|undefined
const fields=Object.entries(it).filter(([k,v])=>v!=null&&!['category','sub','destinations','product','unit','range','declared','estimate','request'].includes(k))
return <>
<details className="action" open><summary>{t('Verificación de la necesidad','Request verification')} · {x.ref}</summary>
<p>{t('Solicitud original · Solo lectura','Original request · Read only')}</p>
<div className="grid4">
{given(lab('category'),it.category&&display(it.category))}
{given(lab('sub'),it.sub&&display(it.sub))}
{it.request&&given(t('Modalidad','Request type'),service?t('Servicio','Service'):it.request==='goods'?t('Bienes','Goods'):it.request)}
{fields.map(([k,v])=>given(fieldsMap[rules[k]]?.[+en] as string||lab(k),asLabel(k,v)))}
{(!service||it.product)&&given(lab('product'),it.product&&display(it.product))}
{(!service||it.unit)&&given(lab('unit'),it.unit&&display(it.unit))}
{(!service||it.range||it.declared!=null||it.estimate)&&given(it.range?t('Cantidad estimada','Estimated quantity'):lab('qty'),it.range?bounds(it.range):it.declared!=null?String(it.declared):it.estimate)}
{given(lab('location'),place)}
</div>
{!!corrections.length&&<article><h3>{t('Correcciones autorizadas','Approved corrections')}</h3>{corrections.filter((v,i)=>corrections.findIndex(j=>j.changeField===v.changeField)===i).map(v=><p key={v.changeField}>{fieldLabel(v.changeField)} · {v.newValue}</p>)}</article>}
{!l&&<p>{confirmed?t('Solicitud verificada · Pendiente de precisar recursos.','Request verified · Resources still to be specified.'):t('Confirmar conserva lo recibido. Los rangos no se convierten en cantidades exactas.','Confirmation preserves the submission. Ranges stay as estimates.')}</p>}
{!locked&&!proposal&&!l&&form('correct_detail',args,<><label>{lab('changeField')}<select required name="changeField"><option value="">{t('Selecciona el dato que quieres corregir','Choose a field to correct')}</option>{Array.from(new Set(['category','sub','location',...Object.keys(rules),...fields.map(([k])=>k),...(it.range?['range']:[])])).map(k=><option key={k} value={k}>{fieldLabel(k)}</option>)}</select></label>{input('newValue')}</>)}
{!locked&&!l&&!confirmed&&!proposal&&form('confirm_source',args)}
</details>
{l&&linePanel(l)}
{proposal&&prev?<article><h3>{lab('pendingNeed')}</h3><p>{date(proposal.recorded)} · {proposal.actor}</p>
<p>{lab('reason')} · {proposal.details.note}</p>{prev.changeField?<p>{fieldLabel(prev.changeField)} · {prev.oldValue&&prev.oldValue+' → '}{prev.newValue}</p>:<p>{display(prev.product)} · {prev.qty} {display(prev.unit)} · {prev.location}</p>}
{!locked&&<><p>{t('Puedes confirmar tu propio cambio. Se guardarán los datos originales, el cambio, el motivo, la fecha y tu usuario. Esto no reserva recursos.','You can confirm your own change. The original data, change, reason, time and your account will be recorded. This does not reserve resources.')}</p>{form('approve_need',{...args,proposal:proposal.id})}{form('reject_need',{...args,proposal:proposal.id})}</>}</article>
:!locked&&form('propose_need',args,<><p>{t('Solo para precisar o corregir el recurso requerido. Confirma el cambio con una nota. No conviertas personas en artículos.','Only to clarify or correct the required resource. Confirm the change with a note. Do not convert people into items.')}</p>
<label>{lab('product')}<select name="product" required defaultValue={l?.product||it.product||''}><option value="">{t('Selecciona un recurso confirmado','Select a confirmed resource')}</option>{Object.keys(words).filter(k=>/^P\d+-/.test(k)).sort((a,b)=>display(a).localeCompare(display(b))).map(k=><option key={k} value={k}>{display(k)}</option>)}</select></label>
<label>{lab('unit')}<select name="unit" required defaultValue={l?.unit||it.unit||''}><option value="">{t('Selecciona una unidad','Select a unit')}</option>{['kg','l','unit','box','pack','sack','kit','can','pair'].map(k=><option key={k} value={k}>{display(k)}</option>)}</select></label>
{input('qty',l?.qty??it.declared??'','number')}{input('location',l?.location||place)}</>)}
</>}
function recordView(x:Source){
const old=archive.includes(x),n=x.kind==='NEED',verified=belongs(x),target=associations.get(x.id)
return <><section><h2>{x.ref} · {date(x.at_time)}</h2><p>{x.title||offerTitle(x)} · {loc(x)} {x.legacy}</p>
{!n&&!old&&<>{offerState(x)}<p>{t('Ubicación declarada en la oferta','Reported offer location')} · {loc(x)}</p></>}
{old?<p>{t('Archivo histórico · Solo lectura','Historical archive · Read only')}</p>:<SignalMedia es={!en} db={db} files={media}/>}
<details><summary>{n?t('Información original','Original submission'):t('Ver información completa de la oferta','View full offer')}</summary>{detail===false?<p>{t('No se pudo consultar','Unable to load')}</p>:detail?(n?tree(detail):offerSheet(detail)):'…'}</details>
{!old&&<>{(!x.items?.length||x.incomplete)&&<p role="alert">{t('Registro incompleto. Revisar la fuente antes de operar.','Incomplete record. Review source before processing.')}</p>}
{n&&!target&&!cases.some(c=>c.source===id)&&!belongs(x).some(l=>l.case_id)&&!!x.items?.length&&form('create',{id},<p>{t('Comprueba si ya hay un caso para este evento. Vincula la solicitud antes de verificar los productos.','Check for an existing case first. Link the request before verifying items.')}</p>)}
{n&&<>{requested(x)}{attachForm(x)}{target&&!cs(target)?.closed&&matchLink(x)}</>}
{n&&!!target&&<RequestNotices key={x.id} requestId={x.id} cid={target} en={en}/>}
{(!n||!!target)&&x.items?.map((it,pos)=>{const l=verified.find(v=>v.pos===pos)
return <article key={pos}><h3>{pos+1} · {prod(it)} · {amount(it)}</h3><p>{display(it.category)} · {display(it.sub)}</p>
{n&&target&&!x.incomplete?needReview(x,it,pos,target,l):l?linePanel(l):it.shared||x.incomplete?<p>{t('Revisión manual requerida','Manual review required')}</p>:form('verify',{id,pos,caseId:target},<><p>{t('Confirma cantidad y unidad con la fuente. Un intervalo no equivale a una cantidad exacta.','Confirm quantity and unit with the source. A range is not an exact count.')}</p>{input('product',it.product==='other'?'':it.product,'text',true,!!it.product&&it.product!=='other')}{input('unit',it.unit==='other'?'':it.unit,'text',true,!!it.unit&&it.unit!=='other')}{input('qty',it.declared??'','number')}{input('location')}</>)}</article>})}
{form('note',{id})}</>}</section>{!old&&log(audit.filter(a=>a.intake===id||verified.some(l=>a.line_id===l.id||moves.some(m=>m.id===a.move_id&&(m.supply===l.id||m.demand===l.id)))))}</>}
const shipmentOptions=['ship_route','ship_wait','ship_customs','ship_delay','ship_issue','ship_other']
const latestTravel=new Map<number,Log>()
for(const event of audit){
 if(event.move_id==null||!['track','send','deliver','plan'].includes(event.action))continue
 if((latestTravel.get(event.move_id)?.id??-1)<event.id)latestTravel.set(event.move_id,event)
}
function shipmentUpdate(m:Move){
 const last=latestTravel.get(m.id)
 return m.stage==='travel'&&last?.action==='track'?last:undefined
}
function shipmentSummary(m:Move){
 const last=shipmentUpdate(m)
 if(!last)return null
 const code=last.details.shipmentStatus
 return <p><strong>{shipmentOptions.includes(code)?lab(code):t('Seguimiento sin clasificar','Unclassified update')}</strong> · {last.details.location} · {date(last.recorded)}</p>
}
function dispatchList(){
 const rows=moves.filter(m=>!shipmentFilter||shipmentUpdate(m)?.details.shipmentStatus===shipmentFilter)
 return <section><label>{t('Último estado del transporte en tránsito','Latest shipment status in transit')}<select name="shipmentFilter" value={shipmentFilter} onChange={e=>setShipmentFilter(e.target.value)}>
 <option value="">{t('Todos los despachos','All dispatches')}</option>{shipmentOptions.map(k=><option key={k} value={k}>{lab(k)}</option>)}</select></label>
 <p>{t('Despachos','Dispatches')} · {rows.length}</p>{rows.map(moveRow)}</section>
}
function moveRow(m:Move){
const supply=line(m.supply),need=line(m.demand)
const next=m.stage==='travel'?t('Registrar entrega del tramo','Record leg delivery'):t('Ver detalles del transporte','View transport details')
return <div key={m.id} className="oprow"><div><strong>{dispatchNo(m)} · {lab(m.stage)}</strong>{shipmentSummary(m)}
<p>{t('Oferta relacionada','Related offer')} · {supply&&src(supply.intake)?.ref}　{t('Necesidad','Request')} · {need&&src(need.intake)?.ref}</p>
<p>{m.qty} {display(need?.unit)} · {lab('leg')} {m.leg} · {m.origin} → {m.destination||'—'}</p>
{m.destination&&<small>{lab(m.final_stop?'final':'intermediate')}{m.stage==='travel'&&t(' · Entrega del tramo pendiente',' · Leg delivery pending')}</small>}</div>
{openDetail('move-'+m.id,((['plan','send','travel','receive','issue'].includes(m.stage)&&!cs(need?.case_id)?.closed)?t('Pendiente entrega final','Final delivery pending'):t('Ver transporte','View transport'))+' · '+dispatchNo(m))}
{m.stage==='travel'&&openDetail('move-'+m.id+'-deliver',next)}</div>}
const deposit=(m:Move)=>m.extra>0&&!m.depot&&form('deposit',{move:m.id},<>{input('qty',m.extra,'number',true,true)}{input('warehouse')}{input('receiver')}</>)
function moveView(m:Move){
const n=line(m.demand),o=line(m.supply)
if(!o||!n)return <p>{t('Falta la referencia.','Missing reference.')}</p>
const times=audit.filter(a=>a.move_id===id),plan=times.find(a=>a.action==='plan')
return <><section><h2>{dispatchNo(m)} · {lab(m.stage)} · {lab('leg')} {m.leg}</h2>{shipmentSummary(m)}{caseLink(n.case_id!)}
<div className="pair">{[o,n].map(l=><article key={l.id}>{openDetail('record-'+l.intake,(l===o?t('Oferta','Offer'):t('Necesidad','Request'))+' · '+src(l.intake)?.ref)}<p>{summary(l)}</p></article>)}</div>
<p>{m.qty} {name(n.unit)} · {m.origin} → {m.destination||'—'}</p>
{plan&&m.stage!=='plan'&&tree(plan.details)}
{m.stage==='travel'&&tree(times.find(a=>a.action==='send')?.details)}
{m.stage==='plan'&&m.leg===1&&form('edit',{move:id},<><p>{t('Cero anula la reserva.','Zero cancels the reservation.')}</p>{input('qty',m.qty,'number')}</>)}
{m.stage==='plan'&&form('plan',{move:id},<>{select('stop',['intermediate','final'])}{input('destination')}{input('carrier')}{input('driver')}{input('phone')}{input('vehicle')}{input('waybill','','text',false)}{input('departure','','datetime-local')}{input('eta','','datetime-local')}</>,true)}
{m.stage==='send'&&form('send',{move:id},<>{input('qty',m.qty,'number',true,true)}{input('released')}{input('collector')}{m.leg===1&&o.kind!=='STOCK'&&o.available>0&&<><p>{t('Excedente disponible','Extra available')} {o.available}</p>{input('extra',0,'number')}{input('warehouse','','text',false)}</>}</>)}
{m.stage==='travel'&&<>{form('track',{move:id},<><p>{t('Esta actualización mantiene el despacho en tránsito. Para cerrar el tramo, verifica la entrega.','This update keeps the shipment in transit. Verify delivery to complete this leg.')}</p>{select('shipmentStatus',shipmentOptions)}{input('location')}</>)}{form('deliver',{move:id},<><p>{lab(m.final_stop?'final':'intermediate')}</p>{input('receiver')}{input('qty','','number')}</>,route.endsWith('-deliver'))}</>}
{['receive','issue'].includes(m.stage)&&form('receive',{move:id},<>{input('receiver')}{input('qty','','number')}{select('condition',['ok','issue'])}</>)}
{deposit(m)}</section>{log(times)}</>}

const evidenceLink=(id:number)=>link('evidence-'+id,t('Bitácora de evidencias','Evidence log'))
function caseView(c:Case){
const group=lines.filter(l=>l.case_id===c.id)
return <><section><h2>{caseNo(c.id)} · {src(c.source)?.title} · {c.closed?t('Cerrado','Closed'):t('Activo','Active')}</h2>{link('record-'+c.source,t('Emergencia','Emergency'))} {evidenceLink(c.id)}
<h3>{t('Necesidades del caso','Case requests')} · {requestsFor(c.id).length}</h3>{requestsFor(c.id).map(x=><article key={x.id}>{rr(x)} · {statusText(x)} · {loc(x)}{requested(x)}{!c.closed&&matchLink(x)}</article>)}
<p>{t('Líneas con faltantes','Items awaiting allocation')} · {group.filter(l=>l.available>0).length}　{t('Completadas','Completed')} · {group.filter(l=>l.received===l.qty).length}</p>
{group.map(l=><div key={l.id}>{openDetail('record-'+l.intake,t('Ver necesidad','View request')+' · '+src(l.intake)?.ref)}{linePanel(l)}</div>)}
{!c.closed&&<>{link('needs',t('Vincular necesidades','Link requests'))}{form('note',{caseId:id})}{!requestsFor(c.id).some(waiting)&&!!group.length&&group.every(l=>l.received===l.qty)&&form('close',{caseId:id})}</>}</section><FieldLog key={c.id} cid={c.id} en={en} closed={c.closed}/>{log(audit.filter(a=>a.case_id===id||a.intake===c.source||group.some(l=>l.intake===a.intake)))}</>}
const pending=needs.filter(x=>!linked(x)),active=cases.filter(c=>!c.closed)
const pins=needs.flatMap(x=>(x.locations||[]).flatMap(loc=>{
const v=loc.gps||loc.approximate
if(!v||!Number.isFinite(v.lat)||!Number.isFinite(v.lng)||Math.abs(v.lat)>90||Math.abs(v.lng)>180)return []
const pinCase=associations.get(x.id)
if(pinCase&&cs(pinCase)?.closed)return []
return [{x:v.lat,y:v.lng,route:'record-'+x.id,label:(pinCase?caseNo(pinCase):'')+' '+x.ref+' · '+(loc.city||'')+' · '+(loc.gps?'GPS':t('Aprox.','Approx.')),approx:!loc.gps}]
}))
const map=<section><h2>{t('Ubicaciones reportadas','Reported locations')} · {pins.length} {link('map',t('Ampliar','Expand'))}</h2>{pins.length?<><MapView rows={pins}/><small>{t('Ámbar · Ubicación aproximada. Los puntos son los declarados por la fuente.','Amber · Approximate location. Points come from reported locations.')}</small>{pins.map((p,i)=><span key={i}>{link(p.route,p.label)}</span>)}</>:<p>{t('Sin coordenadas disponibles','No coordinates available')}</p>}</section>
const tabs=<nav>{menus.map(([k,label,count])=><a key={k} href={'#'+k} style={{padding:'13px',fontWeight:600,color:'#f5fcff'}}><span>{label}</span><strong>{count}</strong>{k==='offers'&&<small>{t('Verificadas','Verified')} · {freeOffers.filter(x=>!x.incomplete&&!waiting(x)).length}</small>}</a>)}</nav>
const caseCountries=new Intl.DisplayNames([en?'en':'es'],{type:'region'})
function caseLocations(c:Case){
 const origin=src(c.source)
 const records=origin?[origin,...requestsFor(c.id).filter(r=>r.id!==origin.id)]:requestsFor(c.id)
 const locations=new Map<string,string>()
 for(const r of records){
 const places=r.locations?.length?r.locations:[{country:r.country,region:r.region,city:r.city}]
 for(const p of places){
 const country=p.country?.trim()||r.country?.trim()
 const name=country&&/^[a-z]{2}$/i.test(country)?caseCountries.of(country.toUpperCase()):country
 const region=p.region?.trim(),city=p.city?.trim()
 if(!name&&!region&&!city)continue
 const text=[name||'—',region||'—',city||'—'].join(' · ')
 locations.set(clean(text),text)
 }
 }
 const all=Array.from(locations.values())
 return <>{all[0]||t('Ubicación pendiente','Location pending')}{all.length>1&&<details><summary>+{all.length-1} {t('ubicaciones adicionales','additional locations')}</summary>{all.slice(1).map(v=><p key={v}>{v}</p>)}</details>}</>
}
const caseList=(list:Case[])=>list.map(c=><article key={c.id}>{link('case-'+c.id,caseNo(c.id))} {src(c.source)?.title} · {src(c.source)?.ref}{!c.closed&&<> · {caseLocations(c)}</>}<p>{requestsFor(c.id).length} {t('necesidades','requests')} · {requestsFor(c.id).filter(x=>waiting(x)&&!x.items?.every((_,i)=>audit.some(a=>a.intake===x.id&&a.action==='confirm_source'&&Number(a.details.position)===i))).length} {t('por verificar','pending verification')}</p><p>{lines.filter(l=>l.case_id===c.id&&l.available>0).length} {t('líneas por asignar','items awaiting allocation')}</p>{evidenceLink(c.id)}</article>)
function screen():ReactNode{
switch(view){
case 'home':return <>{tabs}<AccessPanel en={en} cases={cases}/><section>{link('compare','HumanOS AI')} {link('jobs',t('Despachos','Dispatches'))} {moves.filter(m=>m.stage==='travel').length} {t('en tránsito','in transit')} · {moves.filter(m=>m.extra>0&&!m.depot).length} {t('ingresos pendientes','pending deposits')}</section>{map}<label><input type="checkbox" checked={sync} onChange={()=>{if(!sync){const next={...filters};const source=sharedKeys.some(key=>filters['needs'+key])?'needs':'offers';for(const key of sharedKeys)next['offers'+key]=next['needs'+key]=filters[source+key]||'';filter(next)}setSync(!sync)}}/>{t('Vincular producto y ubicación (prioridad a necesidades)','Link product and location (requests first)')}</label><div className="pair">{panel('needs',pending)}{panel('offers',freeOffers)}</div></>
case 'map':return map
case 'compare':return <Intelligence board={board} en={en} display={display} loc={loc}/>
case 'jobs':return dispatchList()
case 'cases':case 'closed':return <section>{caseList(view==='cases'?active:cases.filter(c=>c.closed))}</section>
case 'needs':return panel(view,pending)
case 'emergencies':return panel(view,pending.filter(x=>!cases.some(c=>c.source===x.id)))
case 'archive':return panel(view,archive)
case 'offers':return panel(view,freeOffers)
case 'linked':return panel(view,attached)
case 'assigned':return caseOffers()
case 'match':{const x=attached.find(x=>x.id===id);if(x)return matchView(x,associations.get(x.id)!);break}
case 'stock':return <section>{moves.filter(m=>m.extra>0&&!m.depot).map(m=><article key={m.id}>{moveRow(m)}<h3>{m.extra} {name(line(m.supply)?.unit)} · {t('Pendiente de ingreso','Awaiting receipt')}</h3>{deposit(m)}</article>)}{goods.filter(l=>l.kind==='STOCK').map(linePanel)}</section>
case 'record':{const x=src(id)||archive.find(x=>x.id===id);if(x)return recordView(x);break}
case 'case':{const c=cs(id);if(c)return caseView(c);break}
case 'evidence':{const c=cs(id);if(c)return <CaseEvidence key={c.id} board={board} item={c} en={en} lab={lab}/>;break}
case 'move':{const m=moves.find(m=>m.id===id);if(m)return moveView(m);break}
}
return <p>{t('Registro no disponible','Record unavailable')}</p>}
return <main className="ops" lang={en?'en':'es'}>{head}
{(error||notice)&&<p role="alert">{error==='FILE'?t('No se pudo adjuntar. Hasta 10 archivos de 50 MB. No se registró la acción.','Could not attach evidence. Up to 10 files of 50 MB. Action not recorded.'):error==='INVALID'?t('Acción rechazada. Verifica cantidades, datos obligatorios y etapa.','Action rejected. Check quantities, required fields and stage.'):t('Datos sin actualizar. Actualiza y comprueba el historial antes de continuar.','Data may be stale. Refresh and check history before proceeding.')}</p>}
{view!=='home'&&<div>{link('home',t('Tablero','Dashboard'))} {view==='record'&&src(id)?.kind==='CAPABILITY'&&<a className="pill" href="#offers">{t('Volver a Ofertas','Back to Offers')}</a>} <a className="pill" href={'#'+route} target="_blank" rel="noopener">{t('Abrir en otra pestaña','Open in new tab')} ↗</a>{title&&!['emergencies','needs','offers','linked','archive'].includes(view)&&<h2>{title}</h2>}</div>}<div key={view==='evidence'||route==='compare'?route:route+'-'+board.rev}>{screen()}</div></main>}
