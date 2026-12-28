"use client"
import {useEffect,useState,type ReactNode} from 'react'
import {useOperator} from '@/components/signals/OperatorGate'
import catalog from './ops-catalog.json'
type Values=Record<string,string>
type Item={type?:string;request?:string;persons?:(number|null)[];category?:string;sub?:string;product?:string;unit?:string;area?:string;range?:number[];declared?:number;estimate?:string;shared?:boolean;destinations?:string[]}
type Source={id:number;ref:string;at_time:string;kind:string;title?:string;urgency?:string;country?:string;place?:string;city?:string;region?:string;offer_country?:string;help_type?:string;legacy?:string;event_code?:string;event_label?:string;locations?:{id:string;city?:string;region?:string;country?:string;municipality?:string;urgency?:string;gps?:{lat:number;lng:number};approximate?:{lat:number;lng:number}}[];items?:Item[];incomplete?:boolean}
type Case={id:number;source:number;closed:boolean}
type Line={id:number;intake:number;pos:number;kind:string;product:string;unit:string;qty:number;available:number;received:number;location:string;case_id?:number;expires?:string}
type Move={id:number;demand:number;supply:number;stage:string;qty:number;leg:number;origin:string;destination?:string;extra:number;depot?:string;final_stop?:boolean}
type Log={id:number;actor:string;recorded:string;action:string;details:Values;case_id?:number;line_id?:number;intake?:number;move_id?:number}
type Board={at:string;rev:number;sources:Source[];archive:Source[];cases:Case[];lines:Line[];moves:Move[];audit:Log[]}
type Plan={kind:string;ids:string[];place:string;days:number;hours:number;status:string;unknown?:boolean;externalOnly?:boolean}
type Web={text:string;citations:{url:string;title:string;start_index:number;end_index:number}[];topic:string;at:string}
type Result={query:string;plan?:Plan;web?:Web;webError?:boolean;offline?:boolean}
const blank:Plan={kind:'overview',ids:[],place:'',days:0,hours:0,status:'all'}
const words=catalog as Record<string,string[]>
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
function fallback(q:string):Plan{
 const s=clean(q),has=(r:RegExp)=>r.test(s)
 const keys=Object.keys(words).filter(k=>words[k].some(v=>clean(v).length>3&&(' '+s+' ').includes(' '+clean(v)+' ')))
 const ids=has(/\b(refugios?|shelters?)\b/)?['shelter']:keys
 const kind=has(/inventar|stock/)?'inventory':has(/alert|priori/)?'alerts':has(/transito|transit|envio|logist|despacho/)?'logistics':has(/duplica/)?'duplicates':has(/match|coinciden/)?'match':has(/oferta|offer/)?'offers':has(/necesidad|request/)?'needs':'overview'
 return {...blank,kind,ids,unknown:!ids.length&&kind==='overview'&&!/hos-|resumen|overview/.test(s)}
}
function Sources({web}:{web:Web}){
 let cursor=0
 const parts:ReactNode[]=[]
 for(const [i,a] of [...web.citations].sort((a,b)=>a.start_index-b.start_index).entries()){
 if(a.start_index<cursor||a.end_index>web.text.length)continue
 parts.push(web.text.slice(cursor,a.start_index),<a key={i} href={a.url} target="_blank" rel="noreferrer" title={a.title}> [{i+1} · {new URL(a.url).hostname}] </a>)
 cursor=a.end_index
 }
 return <><p>{parts}{web.text.slice(cursor)}</p><ol>{Array.from(new Map(web.citations.map(a=>[a.url,a])).values()).map(a=><li key={a.url}><a href={a.url} target="_blank" rel="noreferrer">{a.title||a.url}</a></li>)}</ol></>
}
export default function Intelligence({board,en,display,loc}:{board:Board;en:boolean;display:(s?:string)=>string;loc:(s:Source)=>string}){
 const {db}=useOperator()
 const t=(es:string,eng:string)=>en?eng:es
 const [mode,setMode]=useState('auto'),[query,ask]=useState(''),[busy,wait]=useState(false),[history,save]=useState<Result[]>([]),[error,fail]=useState(''),[limit,setLimit]=useState(30)
 const [watchData,setWatch]=useState<Record<string,string|number>>()
 useEffect(()=>{
 let live=true
 async function readWatch(){
 try{
 const res=await (db.rpc.bind(db) as unknown as (name:string)=>Promise<{data:Record<string,string|number>}>)('hos_ai_watch')
 if(live&&res.data?.checked)setWatch(res.data)
 }catch{/* Live results remain available */}
 }
 void readWatch()
 const timer=setInterval(readWatch,900000)
 return ()=>{live=false;clearInterval(timer)}
 },[db])
 const {sources,lines,cases,moves,audit,archive}=board
 const now=Date.parse(board.at),day=86400000
 const date=(s:string)=>new Date(s).toLocaleString(en?'en-US':'es',{timeZone:'UTC'})+' UTC'
 const link=(to:string,title:string)=><a className="pill" href={'#'+to} target="_blank" rel="noopener">{title} ↗</a>
 const refs=new Map(sources.map(s=>[s.id,s])),byLine=new Map(lines.map(l=>[l.id,l]))
 const caseNo=(id:number)=>'HOS-CAS-'+String(id).padStart(6,'0')
 const attached=new Map(audit.filter(a=>a.action==='attach'&&a.intake&&a.case_id).map(a=>[a.intake!,a.case_id!]))
 const closed=new Set(cases.filter(c=>c.closed).map(c=>c.id))
 const active=(s:Source)=>!closed.has(attached.get(s.id)||0)
 const review=new Set(audit.filter(a=>['approve_need','reject_need'].includes(a.action)).map(a=>Number(a.details.proposal)))
 const pending=new Set(audit.filter(a=>a.action==='propose_need'&&!review.has(a.id)).map(a=>a.intake+':'+a.details.position))
 const verified=new Map<number,Line[]>()
 for(const l of lines)if(l.kind!=='STOCK'){const arr=verified.get(l.intake)||[];arr.push(l);verified.set(l.intake,arr)}
 const available=(l:Line)=>l.available>0&&(!l.expires||l.expires>=board.at.slice(0,10))
 const critical=(s:Source)=>s.urgency==='CRITICAL'||s.locations?.some(l=>['CRITICAL','urgency-01'].includes(l.urgency||''))
 const ref=(id:number)=>link('record-'+id,refs.get(id)?.ref||t('Ver registro','View record'))
 const caseLink=(id:number)=>link('case-'+id,caseNo(id))
 const dispatch=(m:Move)=>link('move-'+m.id,t('Despacho ','Dispatch ')+String(m.id).padStart(3,'0')+' · '+display(m.stage))
 const latest=new Map<string,Log>()
 for(const a of audit)if(a.move_id){const k=a.move_id+a.action;if(!latest.has(k)||latest.get(k)!.id<a.id)latest.set(k,a)}
 const elapsed=(m:Move)=>(now-Date.parse(latest.get(m.id+'send')?.recorded||''))/3600000
 const late=(m:Move)=>m.stage==='travel'&&Date.parse(latest.get(m.id+'plan')?.details.eta||'')<now
 const menu=[['overview',t('Resumen','Overview')],['alerts',t('Prioridades','Priorities')],['emergencies',t('Emergencias','Emergencies')],['match',t('Buscar coincidencias','Find matches')],['logistics',t('Logística','Logistics')],['duplicates',t('Posibles duplicados','Possible duplicates')],['inventory',t('Inventario','Inventory')],['report',t('Informe de 7 días','7-day report')]]
 function add(result:Result){save(old=>[result,...old].slice(0,8));setLimit(30);fail('')}
 async function run(){
 const q=query.trim()
 if(!q||busy)return
 if(/@|(?:\d[\s().+-]*){9,}|https?:\/\/|(?:sk-|eyJ)[\w-]{12,}/i.test(q)){fail(t('Retira datos personales, claves y enlaces antes de consultar.','Remove personal data, keys and links first.'));return}
 wait(true);fail('')
 try{
 const {data}=await db.auth.getSession()
 if(!data.session)throw Error()
 const res=await fetch('/api/operations',{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({query:q,mode,en,previous:history[0]?.query||''})})
 if([400,422].includes(res.status)){fail(t('Usa una pregunta pública sin datos privados ni referencias internas para la web.','Use public questions without private data or internal references for web search.'));return}
 if(res.status===429){fail(t('Espera un minuto antes de consultar de nuevo.','Wait one minute before trying again.'));return}
 if(!res.ok)throw Error()
 const result=await res.json()
 if(!result.plan&&!result.web&&!result.webError)throw Error()
 add({...result,query:q});ask('')
 }catch{add({query:q,offline:true,plan:mode==='web'?undefined:fallback(q),webError:mode==='web'})}finally{wait(false)}
 }
 const current:Result=history[0]||{query:'',plan:blank}
 const plan=current.plan||blank
 const {kind,ids,place,status}=plan
 const sourceText=clean(current.query)
 const refQuery=sourceText.match(/\bhos-(?:n|c|cas)-(?:\d{4}-)?\d+\b/i)?.[0]
 const caseQuery=refQuery?.startsWith('hos-cas-')?Number(refQuery.split('-').pop()):0
 const specific=refQuery&&!caseQuery?sources.find(s=>clean(s.ref)===refQuery)?.id:undefined
 const linkedIds=new Set<number>()
 if(specific)linkedIds.add(specific)
 if(caseQuery)for(const [id,c] of attached)if(c===caseQuery)linkedIds.add(id)
 for(const m of moves){
 const n=byLine.get(m.demand),o=byLine.get(m.supply)
 if(!n||!o)continue
 if(n.intake===specific||caseQuery&&n.case_id===caseQuery)linkedIds.add(o.intake)
 if(o.intake===specific)linkedIds.add(n.intake)
 }
 const events=ids.filter(id=>id.startsWith('EM-')),products=ids.filter(id=>!events.includes(id))
 const itemOK=(s:Source,pos:number,l?:Line)=>{
 const it=s.items?.[pos]
 return !products.length||products.some(k=>[it?.product,it?.sub,it?.category,it?.area,it?.type,l?.product].includes(k)||!!l&&words[k]?.some(v=>clean(v)===clean(l.product)))
 }
 const matchesPlace=(s:Source)=>!place||clean([loc(s),s.country,s.offer_country,s.locations?.map(l=>l.country).join(' '),...(verified.get(s.id)||[]).map(l=>l.location)].join(' ')).includes(clean(place))
 const filtered=sources.filter(s=>{
 if(plan.unknown||refQuery&&!linkedIds.has(s.id)||events.length&&!events.includes(s.event_code||'')||!matchesPlace(s))return false
 const rows=verified.get(s.id)||[]
 if(products.length&&!s.items?.some((_,j)=>itemOK(s,j))&&!rows.some(l=>itemOK(s,l.pos,l)))return false
 if(status==='critical'&&!critical(s)||status==='active'&&!active(s)||status==='closed'&&active(s))return false
 if(status==='available'&&!rows.some(l=>available(l)&&itemOK(s,l.pos,l)))return false
 if(status==='pending'&&rows.length&&rows.length===s.items?.length&&rows.every(l=>!available(l)&&!pending.has(l.intake+':'+l.pos)))return false
 return true
 }).sort((a,b)=>Number(!!critical(b))-Number(!!critical(a))||a.at_time.localeCompare(b.at_time))
 const since=plan.days>0?now-plan.days*day:0
 const selected=new Set(filtered.map(s=>s.id))
 const period=filtered.filter(s=>!since||Date.parse(s.at_time)>=since)
 const needs=period.filter(s=>s.kind==='NEED'),offers=period.filter(s=>s.kind!=='NEED')
 const shipments=moves.filter(m=>{
 const n=byLine.get(m.demand),o=byLine.get(m.supply)
 if(!n||!o||![n,o].some(l=>selected.has(l.intake)&&itemOK(refs.get(l.intake)!,l.pos,l)))return false
 if(plan.hours>0&&!(m.stage==='travel'&&elapsed(m)>=plan.hours))return false
 if(status==='travel'&&m.stage!=='travel'||status==='late'&&!late(m)||status==='receive'&&!['receive','issue'].includes(m.stage))return false
 return !since||audit.some(a=>a.move_id===m.id&&Date.parse(a.recorded)>=since)
 })
 const results:ReactNode[]=[]
 const uniqueCases=new Set(needs.map(s=>attached.get(s.id)).filter(Boolean))
 const visibleLines=period.flatMap(s=>(verified.get(s.id)||[]).filter(l=>itemOK(s,l.pos,l)))
 const totals=new Map<string,{unit:string;product:string;asked:number;gap:number;received:number;available:number}>()
 for(const l of visibleLines){
 const key=JSON.stringify([l.product,l.unit]),v=totals.get(key)||{unit:l.unit,product:l.product,asked:0,gap:0,received:0,available:0}
 if(l.kind==='NEED'){v.asked+=l.qty;v.gap+=l.available;v.received+=l.received}
 else if(available(l))v.available+=l.available
 totals.set(key,v)
 }
 const kinds:Values={needs:t('Necesidades','Requests'),offers:t('Ofertas','Offers'),cases:t('Casos','Cases'),archive:t('Archivo','Archive')}
 const statuses:Values={travel:t('En tránsito','In transit'),receive:t('Recepción pendiente','Pending receipt'),critical:t('Crítica','Critical'),pending:t('Pendientes','Pending'),available:t('Disponibles','Available'),active:t('Activos','Active'),closed:t('Cerrados','Closed'),late:t('Con retraso','Late')}
 const nfmt=new Intl.NumberFormat(en?'en':'es',{maximumFractionDigits:3})
 const statistics=<><div className="grid4">{[[kinds.needs,needs.length],[kinds.offers,offers.length],[t('Casos vinculados','Linked cases'),uniqueCases.size],[t('En tránsito','In transit'),shipments.filter(m=>m.stage==='travel').length]].map(([label,n])=><div key={label}><small>{label}</small><h2>{n}</h2></div>)}</div>
 {!!totals.size&&<details open={totals.size<6}><summary>{t('Saldos actuales por recurso y unidad','Current balances by resource and unit')}</summary>
 {Array.from(totals).map(([k,v])=><p key={k}><b>{display(v.product)} · {display(v.unit)}</b>　{t('Solicitado','Requested')} {nfmt.format(v.asked)} · {t('Asignado','Allocated')} {nfmt.format(v.asked-v.gap)} · {t('Faltante','Gap')} {nfmt.format(v.gap)} · {t('Recibido','Received')} {nfmt.format(v.received)} · {t('Oferta disponible','Available supply')} {nfmt.format(v.available)}</p>)}</details>}
 </>
 const row=(title:string,body:ReactNode)=>results.push(<article key={results.length}><h3>{title}</h3>{body}</article>)
 const record=(s:Source)=>{
 const ls=verified.get(s.id)||[],c=attached.get(s.id)
 row((s.kind==='NEED'?t('Necesidad','Request'):t('Oferta','Offer'))+' · '+(display(s.event_code||'')==='—'?s.title||s.help_type||s.ref:display(s.event_code))+' · '+loc(s),<>
 {ref(s.id)} {c&&caseLink(c)} {critical(s)&&<strong>{t('Crítica','Critical')}</strong>}<small> · {date(s.at_time)}</small>
 {s.items?.map((i,j)=>{
 const l=ls.find(x=>x.pos===j)
 if(!itemOK(s,j,l))return null
 return <p key={j}>{display(i.product||i.sub||i.category||i.area)} · {pending.has(s.id+':'+j)?t('Cambio pendiente · ','Pending change · '):''}
 {l?<>{display(l.product)} · {l.qty} {display(l.unit)} · {l.kind==='NEED'?t('Por asignar','Unallocated'):t('Disponible','Available')} {l.available} {l.kind==='NEED'&&<> · {t('Recibido','Received')} {l.received}</>} {l.expires&&' · '+t('Vence ','Expires ')+l.expires}</>:t('Sin recurso verificado','No verified resource')}</p>})}
 {c&&!closed.has(c)&&link('match-'+s.id,t('Comparar ofertas','Compare offers'))}</>)
 }

 const outstandingLabel=t('Necesidades por cubrir','Outstanding Needs')
 const priority=(s:Source)=>{
 const values=[s.urgency,...(s.locations||[]).map(l=>l.urgency)]
 return [['CRITICAL','urgency-01'],['HIGH','urgency-02'],['MODERATE','urgency-03']].findIndex(group=>values.some(u=>group.includes(u||'')))
 }
 const outstanding=sources.filter(s=>{
 if(s.kind!=='NEED'||!active(s))return false
 const ls=verified.get(s.id)||[]
 return !ls.length||ls.some(l=>l.available>0)||s.items?.some((_,i)=>!ls.some(l=>l.pos===i))
 })
 if(kind==='outstanding'){
 for(const level of [0,1,2,-1]){
 const group=outstanding.filter(s=>priority(s)===level).sort((a,b)=>a.at_time.localeCompare(b.at_time))
 if(!group.length)continue
 const label=[t('Crítica','Critical'),t('Alta','High'),t('Moderada','Moderate')][level]||t('Urgencia sin confirmar','Unconfirmed urgency')
 results.push(<h3 key={'level'+level}>{label} · {group.length}</h3>)
 for(const s of group){
 const ls=verified.get(s.id)||[], c=attached.get(s.id)
 const partial=ls.some(l=>l.qty>l.available)
 const title=partial?t('Cobertura parcial','Partially allocated'):ls.length?t('Sin asignación','Unallocated'):t('Pendiente de verificación','Pending verification')
 row(title+' · '+loc(s),<>{ref(s.id)} {c&&caseLink(c)} <small>{date(s.at_time)}</small>
 {ls.filter(l=>l.available>0).map(l=><p key={l.id}>{display(l.product)} · {t('Solicitado','Requested')} {l.qty} · {t('Asignado','Allocated')} {l.qty-l.available} · <strong>{t('Faltan','Outstanding')} {l.available} {display(l.unit)}</strong></p>)}
 {s.items?.map((i,j)=>ls.some(l=>l.pos===j)?null:<p key={j}>{display(i.product||i.sub||i.category||i.area)} · {t('Cantidad por verificar','Quantity to verify')}</p>)}
 {c&&link('match-'+s.id,t('Comparar ofertas','Compare offers'))}</>)
 }
 }
 }
 const watch=kind==='alerts',overview=kind==='overview'
 if(kind==='archive')for(const s of archive.filter(x=>(!products.length||products.some(id=>words[id]?.some(w=>clean(x.title||x.help_type||'').includes(clean(w)))))&&(!refQuery||clean(x.ref)===refQuery)&&(!since||Date.parse(x.at_time)>=since)))row(s.title||s.help_type||s.ref,<>{link('record-'+s.id,s.ref)} {date(s.at_time)}</>)
 if(watch)for(const s of needs.filter(active)){
 const ls=verified.get(s.id)||[]
 if(critical(s)&&(!ls.length||ls.length!==(s.items||[]).length||ls.some(l=>l.available>0)))row(t('Prioridad crítica · revisar cobertura','Critical priority · review coverage'),<>{ref(s.id)} {loc(s)} {attached.has(s.id)&&caseLink(attached.get(s.id)!)}</>)
 }
 if(watch||overview||kind==='logistics')for(const m of shipments){
 if(watch&&!late(m)&&!['issue','receive'].includes(m.stage)&&!(m.stage==='travel'&&elapsed(m)>=48)&&!(m.extra>0&&!m.depot))continue
 const n=byLine.get(m.demand)!,o=byLine.get(m.supply)!
 row(late(m)?t('Entrega estimada vencida','Past estimated arrival'):t('Seguimiento','Tracking')+' · '+display(m.stage),<>{dispatch(m)} {ref(n.intake)} {ref(o.intake)}
 <p>{m.qty} {display(n.unit)} · {m.origin} → {m.destination||'—'} · {t('Tramo','Leg')} {m.leg}
 {m.stage==='travel'&&Number.isFinite(elapsed(m))&&' · '+Math.floor(elapsed(m))+' h'}
 {m.extra>0&&!m.depot&&' · '+t('Excedente pendiente de ingreso','Surplus awaiting deposit')+' '+m.extra}</p></>)
 }
 if(kind==='match'||watch||overview){
 const supplies=lines.filter(l=>l.kind!=='NEED'&&available(l)&&!refs.get(l.intake)?.incomplete)
 const balances=new Map(supplies.map(l=>[l.id,l.available]))
 for(const s of needs.filter(active)){
 for(const n of verified.get(s.id)||[]){
 if(!n.case_id||!available(n)||!itemOK(s,n.pos,n)||pending.has(n.intake+':'+n.pos))continue
 let gap=n.available
 const suggestions:ReactNode[]=[],related:ReactNode[]=[]
 for(const o of supplies){
 const r=refs.get(o.intake),a=s.items?.[n.pos],b=r?.items?.[o.pos]
 if(!r)continue
 const exact=!s.incomplete&&!r.incomplete&&o.product===n.product&&o.unit===n.unit&&!!words[n.product]&&/^P\d+-/.test(n.product)&&(!a?.product||a.product===n.product)&&(!b?.product||b.product===n.product)
 if(!exact){
 if(o.product===n.product||a?.sub&&a.sub===b?.sub||a?.category&&a.category===b?.category)
 related.push(<p key={o.id}>{ref(o.intake)} {display(o.product)} · {o.available} {display(o.unit)} · {o.location}</p>)
 continue
 }
 const take=Math.min(gap,balances.get(o.id)||0)
 if(take<=0)continue
 gap=Number((gap-take).toFixed(3));balances.set(o.id,Number(((balances.get(o.id)||0)-take).toFixed(3)))
 suggestions.push(<p key={o.id}>{ref(o.intake)} {take} {display(o.unit)} · {o.location}</p>)
 }
 if(watch&&!suggestions.length&&!related.length)continue
 row(t('Propuesta sin reserva','Proposal · unreserved')+' · '+display(n.product),<>{ref(s.id)} {caseLink(n.case_id)}<p>{t('Por asignar','Unallocated')} · {n.available} {display(n.unit)}</p>
 {suggestions}<p>{t('Faltante tras la propuesta','Remaining after proposal')} · {gap} {display(n.unit)}</p>
 {!!related.length&&<details><summary>{t('Relacionadas · verificar compatibilidad','Related · check compatibility')} ({related.length})</summary>{related}</details>}
 {link('match-'+s.id,t('Revisar y decidir','Review and decide'))}</>)
 }}
 if(kind==='match')for(const s of needs.filter(active))if(!attached.has(s.id)||!verified.has(s.id)||s.items?.some((_,i)=>pending.has(s.id+':'+i)))row(t('Revisar antes de asignar','Review before allocation'),<>{ref(s.id)} {attached.has(s.id)?link('match-'+s.id,t('Comparar ofertas','Compare offers')):t('Vincular a un caso','Link to a case')}</>)
 }
 if(watch||kind==='inventory'||overview)for(const l of lines){
 if(l.kind==='NEED'||!selected.has(l.intake)||!itemOK(refs.get(l.intake)!,l.pos,l))continue
 const expires=l.expires&&l.available>0&&Date.parse(l.expires)<=now+7*day
 if(watch?!expires:l.kind!=='STOCK'||!available(l))continue
 row(watch?t('Revisar vencimiento','Check expiration'):t('Inventario interno','Internal stock'),<>{ref(l.intake)} · {display(l.product)} · {l.available} {display(l.unit)} · {l.location} {l.expires} {link('stock',t('Inventario','Inventory'))}</>)
 }
 if(kind==='duplicates'||kind==='emergencies'||watch){
 const groups=new Map<string,Source[]>()
 for(const s of period){
 if(kind==='emergencies'&&s.kind!=='NEED')continue
 const sig=kind==='emergencies'?[s.event_code||s.title,s.locations?.[0]?.country||s.country]:[s.kind,s.event_code,clean(loc(s)),s.items?.map(i=>i.product||i.sub||i.area).sort().join(',')]
 if(kind!=='emergencies'&&!s.items?.length)continue
 const k=JSON.stringify(sig),g=groups.get(k)||[];g.push(s);groups.set(k,g)
 }
 for(const g of groups.values())if(g.length>1||kind==='emergencies'){
 const s=g[0]
 row((kind==='emergencies'?t('Agrupación sugerida por tipo y país','Suggested group by type and country'):t('Posible coincidencia · comparar fechas y origen','Possible duplicate · compare dates and source'))+' · '+g.length,<>
 <p>{display(s.event_code||s.title||s.help_type)} · {t('Requiere revisión humana','Human review required')}</p>
 {g.map(x=><p key={x.id}>{ref(x.id)} {loc(x)} · {date(x.at_time)}</p>)}</>)
 }}
 if(kind==='cases')for(const c of cases.filter(c=>selected.has(c.source)||filtered.some(x=>attached.get(x.id)===c.id))){
 const s=refs.get(c.source)
 row(c.closed?t('Caso cerrado','Closed case'):t('Caso activo','Active case'),<>{caseLink(c.id)} {s&&loc(s)} · {sources.filter(x=>attached.get(x.id)===c.id).length} {t('necesidades','requests')}</>)
 }
 if(kind==='report'){
 const ids=new Set(shipments.map(m=>m.id))
 const actions=audit.filter(a=>Date.parse(a.recorded)>=since&&a.move_id&&ids.has(a.move_id))
 row(t('Informe operativo','Operations report'),<><p>{since?date(new Date(since).toISOString()):t('Inicio de registros','Beginning of records')} — {date(board.at)}</p>
 <p>{t('Necesidades recibidas','Incoming requests')} · {needs.length}　{t('Ofertas recibidas','Incoming offers')} · {offers.length}</p>
 {['assign','send','deliver','receive'].map(k=><p key={k}>{display(k)} · {actions.filter(a=>a.action===k).length} {t('registros','events')}</p>)}
 <p>{t('Recepciones con incidencia registradas','Receipt issues recorded')} · {actions.filter(a=>a.action==='receive'&&a.details.condition==='issue').length}</p>
 <button onClick={()=>window.print()}>{t('Imprimir / Guardar PDF','Print / Save PDF')}</button></>)
 for(const m of shipments)row(display(m.stage),<>{dispatch(m)} {m.qty} {display(byLine.get(m.demand)?.unit)}</>)
 }
 if(overview||kind==='needs')needs.forEach(record)
 if(overview||kind==='offers')offers.forEach(record)
 const internal=!!current.plan&&!plan.externalOnly
 return <section className="ai"><h2>HumanOS AI</h2><p>{t('Consulta operaciones, compara recursos o investiga fuentes públicas. Solo lectura.','Explore operations, compare resources or research public sources. Read only.')}</p>
 {watchData&&<details className="monitor" open><summary>{t('Revisión automática cada 15 min','Automatic review every 15 min')} · {date(String(watchData.checked))}</summary>
 <div className="grid4">{[['outstanding',outstandingLabel],['overdue',t('Envíos demorados','Late shipments')],['pending_receipts',t('Recepciones pendientes','Pending receipts')],['expiring',t('Vencen en 7 días','Expiring in 7 days')],['unposted',t('Ingresos pendientes','Pending deposits')],['candidates',t('Posibles cruces','Possible matches')],['similar_groups',t('Grupos similares','Similar groups')]].map(([key,label])=><button key={key} disabled={busy} onClick={()=>add({query:label,plan:{...blank,kind:key==='outstanding'?'outstanding':key==='similar_groups'?'duplicates':key==='candidates'?'match':'alerts'}})}>{label} · <b>{key==='outstanding'?outstanding.length:watchData[key]}</b></button>)}</div></details>}
 <div className="modes">{[['auto',t('Automático','Automatic')],['inside',t('Centro de operaciones','Operations Center')],['web',t('Internet','Web')]].map(([k,l])=><button key={k} disabled={busy} aria-pressed={mode===k} onClick={()=>setMode(k)}>{l}</button>)}</div>
 <form onSubmit={e=>{e.preventDefault();void run()}}><label>{t('Pregunta sin nombres, direcciones ni datos privados. La consulta se procesa con OpenAI.','No names, addresses or private details. OpenAI processes your question.')}
 <textarea maxLength={800} required rows={2} disabled={busy} value={query} onChange={e=>ask(e.target.value)} placeholder={t('¿Qué tenemos de refugios? ¿Qué entregas están pendientes?','What shelter resources do we have? Which deliveries are pending?')}/></label>
 {mode!=='inside'&&<small>{t('Este modo puede buscar en Internet. Usa únicamente información pública.','This mode can search the web. Use only public information.')}</small>}
 <div><button className="go" disabled={busy||!query.trim()}>{busy?t('Consultando…','Searching…'):t('Consultar','Ask')}</button>
 <button type="button" disabled={busy} onClick={()=>{save([]);ask('');fail('');setLimit(30)}}>{t('Nueva conversación','New conversation')}</button></div></form>
 {error&&<p role="alert">{error}</p>}
 <h3>{t('Accesos rápidos · Centro','Quick actions · Operations')}</h3>
 {menu.map(([k,label])=><button key={k} disabled={busy} aria-pressed={internal&&k===kind} onClick={()=>add({query:label,plan:{...blank,kind:k,days:k==='report'?7:0}})}>{label}</button>)}
 {history.length>1&&<details><summary>{t('Consultas anteriores · resultados internos actualizados','Recent queries · live internal results')}</summary>{history.slice(1).map((r,i)=><button key={i} onClick={()=>add(r)}>{r.query}</button>)}</details>}
 {current.query&&<h2>{current.query}</h2>}
 {current.offline&&<p role="status">{t('IA remota no disponible. Solo se aplican coincidencias locales básicas.','Remote AI unavailable. Only basic local matches applied.')}</p>}
 {internal&&<><h3>{t('Registros de HumanOS','HumanOS records')} · {date(board.at)}</h3>
 <p>{[kind==='outstanding'?t('Por urgencia','By urgency'):menu.find(([k])=>k===kind)?.[1]||kinds[kind]||display(kind),...ids.map(k=>display(k)),place,status!=='all'&&statuses[status],plan.days>0&&plan.days+' '+t('días','days'),plan.hours>0&&plan.hours+' h'].filter(Boolean).join(' · ')}</p>
 {plan.unknown?<p>{t('Recurso no identificado. Prueba otra categoría o referencia.','Unknown resource. Try another category or reference.')}</p>:<>
 {(overview||kind==='report'||kind==='match')&&statistics}
 <p>{t('Resultados','Results')} · {kind==='outstanding'?outstanding.length:results.length}</p>
 {!results.length&&<p>{t('Sin resultados para estos filtros. Prueba el resumen general.','No results for these filters. Try the overview.')}</p>}
 {results.slice(0,limit)}{results.length>limit&&<button onClick={()=>setLimit(limit+30)}>{t('Ver más','Show more')}</button>}</>}</>}
 {current.webError&&<p role="status">{t('No se obtuvo una respuesta pública con fuentes. Prueba Internet con una consulta pública independiente.','No sourced public response available. Try a standalone public question in Web mode.')}</p>}
 {current.web&&<article><h3>{t('Internet · pendiente de verificación por HumanOS','Web · pending HumanOS verification')}</h3><small>{date(current.web.at)} · {current.web.topic}</small><Sources web={current.web}/></article>}
 </section>
}
