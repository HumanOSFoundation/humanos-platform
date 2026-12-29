"use client"
import {useState,useEffect,useRef,type FormEvent} from 'react'
import {createPortal} from 'react-dom'
import {useOperator} from '@/components/signals/OperatorGate'
import './guide.css'

type Block=['img'|'s'|'note',string,string]|['table',string[],string[][]]|['p'|'h',string]
type Topic=[string,string,string,string,Block[]]
type Guide={topics:Topic[],images:Record<string,string>}
type Answer={answer:string,pages:number[]}
const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
const num=(n:number)=>String(n).padStart(2,'0')
function rich(s:string){
  return s.split(/<\/?b>/g).map((part,i)=>i%2?<strong key={i}>{part}</strong>:part)
}
const esPrompts=['¿Qué significan los números del tablero?','¿Cómo busco arroz en otra ciudad?','¿Cuándo debo abrir otro caso?','¿Por qué la solicitud sigue sin caso?','¿Qué debo verificar si solo hay un rango?','¿Cómo corrijo una cantidad?','¿Verificar la oferta reserva la mercancía?','¿Cómo consulto saldos reales?','¿Por qué no puedo asignar la oferta?','¿Qué tipo de destino elijo?','¿Qué hago con la mercancía sobrante?','¿Qué sigue después de una entrega intermedia?','¿Qué hago si falta mercancía?','¿Quién puede publicar una actualización?','¿Dónde están las fotos de la entrega?','¿Cuándo recibe el solicitante los correos?','¿Qué reviso si una acción falla?']
const enPrompts=['What do the dashboard counts mean?','How do I find rice in another city?','When should I open a new case?','Why is the request still unlinked?','How do I verify an estimated range?','How do I correct a quantity?','Does verifying an offer reserve it?','How can I check live balances?','Why can’t I allocate this offer?','Which destination type should I choose?','What should I do with surplus goods?','What happens after delivery to an intermediate stop?','What if some goods are missing?','Who can post updates?','Where are the delivery photos?','When does the requester get an email?','What should I check if an action fails?']

export default function UserGuide({en,start}:{en:boolean;start:number}){
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" aria-haspopup="dialog" className="guide-launch" onClick={()=>setOpen(true)}>
      <svg width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/></svg>
      {en?'User guide':'Manual de uso'}
    </button>
    {open&&createPortal(<Reader initialEnglish={en} start={start} close={()=>setOpen(false)}/>,document.body)}
  </>
}

function Reader({initialEnglish,start,close}:{initialEnglish:boolean;start:number;close:()=>void}){
  const {db}=useOperator()
  const modal=useRef<HTMLDialogElement>(null),content=useRef<HTMLDivElement>(null),field=useRef<HTMLTextAreaElement>(null)
  const [english,setEnglish]=useState(initialEnglish),[page,setPage]=useState(start)
  const lang=english?'en':'es'
  const t=(a:string,b:string)=>english?b:a
  const [books,setBooks]=useState<Partial<Record<'es'|'en',Guide>>>({})
  const guide=books[lang],topic=guide?.topics[page-2]
  const [failed,setFailed]=useState(false),[retry,again]=useState(0)
  const [menu,setMenu]=useState(false),[filter,search]=useState('')
  const [ai,toggle]=useState(false),[draft,edit]=useState(''),[asked,remember]=useState('')
  const [busy,wait]=useState(false),[response,setResponse]=useState<Answer>(),[error,fail]=useState(0)
  const pending=useRef<AbortController|null>(null)
  const [image,zoom]=useState<{src:string;alt:string}>()
  const lastButton=useRef<HTMLButtonElement|null>(null)
  const prompt=(english?enPrompts:esPrompts)[page-2]
  useEffect(()=>{
    const el=modal.current!
    el.showModal()
    return ()=>{pending.current?.abort();el.close()}
  },[])
  useEffect(()=>{
    if(guide)return
    const ctrl=new AbortController()
    async function get(){
      try{
        const {data}=await db.auth.getSession()
        if(!data.session)throw Error()
        const r=await fetch('/api/manual?lang='+lang,{headers:{Authorization:'Bearer '+data.session.access_token},signal:ctrl.signal,cache:'no-store'})
        if(!r.ok)throw Error()
        const result=await r.json()
        if(!result.topics?.length||!result.images)throw Error()
        if(!ctrl.signal.aborted)setBooks(old=>({...old,[lang]:result}))
      }catch{if(!ctrl.signal.aborted)setFailed(true)}
    }
    void get()
    return ()=>ctrl.abort()
  },[lang,db,guide,retry])
  function reset(){
    pending.current?.abort()
    wait(false);remember('');edit('');fail(0);setResponse(undefined)
  }
  function jump(n:number){
    if(n!==page){reset();setPage(n)}
    search('');setMenu(false);toggle(false)
    content.current?.scrollTo(0,0)
    content.current?.focus({preventScroll:true})
  }
  function askPanel(show:boolean){
    toggle(show);setMenu(false)
    if(show){content.current?.scrollTo(0,0);requestAnimationFrame(()=>field.current?.focus())}
  }
  async function ask(e:FormEvent){
    e.preventDefault()
    const question=draft.trim()
    if(!question||busy)return
    const ctrl=new AbortController();pending.current=ctrl
    wait(true);fail(0);setResponse(undefined)
    try{
      const {data}=await db.auth.getSession()
      if(!data.session)throw Error()
      const r=await fetch('/api/manual',{method:'POST',signal:ctrl.signal,headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({page,lang,question,previous:asked})})
      if(!r.ok){if(!ctrl.signal.aborted)fail(r.status);return}
      const result:Answer=await r.json()
      if(!ctrl.signal.aborted){setResponse(result);remember(result.pages.length?question:'');edit('')}
    }catch{if(!ctrl.signal.aborted)fail(503)}
    finally{if(!ctrl.signal.aborted)wait(false)}
  }
  function unzoom(){zoom(undefined);requestAnimationFrame(()=>lastButton.current?.focus())}
  const words=norm(filter.trim()).split(/\s+/)
  const matches=guide?.topics.map((item,i)=>({item,n:i+2})).filter(({item,n})=>{
    const key=norm([num(n),...item.slice(0,4),...item[4].map(block=>block.slice(1).flat(3).join(' '))].join(' ').replace(/<[^>]+>/g,''))
    return words.every(w=>key.includes(w))
  })||[]
  let step=0
  return <dialog className="hos-help" ref={modal} aria-labelledby="guide-title" lang={lang} onCancel={e=>{e.preventDefault();if(image)unzoom();else close()}}>
    <div className="guide-bar">
      <h2 id="guide-title">Human<span>OS</span> <em>{t('Manual de uso','User guide')}</em></h2>
      <button type="button" className="guide-menu" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?t('Leer','Read'):t('Índice','Topics')}</button>
      <button type="button" onClick={()=>{reset();search('');setFailed(false);setEnglish(!english);setMenu(false)}}>{t('English','Español')}</button>
      <button className="guide-exit" type="button" onClick={close} aria-label={t('Cerrar manual','Close guide')}>×</button>
    </div>
    {!guide||!topic?<div className="guide-load" role="status">{failed?<>{t('No se pudo abrir el manual.','Unable to open the guide.')} <button onClick={()=>{setFailed(false);again(n=>n+1)}}>{t('Reintentar','Retry')}</button></>:t('Abriendo manual…','Opening guide…')}</div>:
    <div className={'guide-layout'+(menu?' guide-show':'')}>
      <div className="guide-index">
        <label>{t('Buscar en el manual','Search the guide')}
          <input type="search" value={filter} onChange={e=>search(e.target.value)} placeholder={t('Ej. inventario, fotos','Try inventory, photos')}/>
        </label>
        <div className="guide-links" aria-label={t('Índice','Topics')} role="navigation">
          {matches.map(({item,n})=><button key={n} aria-current={page===n?'page':undefined} onClick={()=>jump(n)}><span>{num(n)}</span>{item[1]}</button>)}
          {!matches.length&&<p>{t('Prueba otra palabra.','Try another word.')}</p>}
        </div>
      </div>
      <div className="guide-content" ref={content} tabIndex={-1}>
        <div className="guide-row">
          <b>{num(page)} / {topic[0]}</b>
          <button type="button" className="guide-ask" aria-expanded={ai} onClick={()=>askPanel(!ai)}>{ai?t('Ocultar consulta','Hide question'):t('Preguntar a la IA','Ask AI')}</button>
        </div>
        <h3>{topic[2]}</h3>
        {ai&&<div className="guide-ai">
          <form onSubmit={ask}>
            <label>{t('¿Qué paso quieres aclarar?','Which step would you like explained?')}
              <textarea ref={field} rows={2} required maxLength={500} disabled={busy} placeholder={prompt} value={draft} onChange={e=>edit(e.target.value)}/>
            </label>
            {!draft&&!response&&<button type="button" className="guide-sample" onClick={()=>{edit(prompt);field.current?.focus()}}>{prompt}</button>}
            <small>{t('OpenAI usa la guía y tus preguntas. Omite nombres, datos de contacto y referencias reales. Para consultar registros usa HumanOS AI en el tablero.','OpenAI uses the guide and your questions. Omit names, contact details and real references. Use HumanOS AI on the dashboard for live records.')}</small>
            <button className="guide-ask" type="submit" disabled={busy||!draft.trim()}>{busy?t('Consultando…','Asking…'):t('Consultar','Ask')}</button>
            {(response||!!error||busy)&&<button type="button" onClick={reset}>{busy?t('Cancelar','Cancel'):t('Nueva consulta','Start over')}</button>}
          </form>
          <div role="status">
            {!!error&&<p>{error===422?t('Quita los datos sensibles o las referencias reales e inténtalo de nuevo.','Remove sensitive information or real references and try again.'):error===429?t('Espera un minuto antes de volver a consultar.','Please wait one minute before asking again.'):t('La IA no está disponible. Puedes seguir leyendo o buscar en el índice.','AI is unavailable. You can still read or search the guide.')}</p>}
            {response&&(response.pages.length?<><strong>{asked}</strong><p>{response.answer}</p>
              <b>{t('Consultar en el manual','Read in the guide')}</b>
              {response.pages.map(n=><button type="button" key={n} className="guide-cite" onClick={()=>jump(n)}>{num(n)} / {guide.topics[n-2][1]} →</button>)}
            </>:<p>{t('El manual no permite confirmar esa respuesta. Pregunta por un paso o un botón.','The guide does not cover that question. Try asking about a step or a button.')}</p>)}
          </div>
        </div>}
        <p>{rich(topic[3])}</p>
        {topic[4].map((b,i)=>{
          if(b[0]==='img'){
            const src='data:image/png;base64,'+guide.images[b[1]]
            return <figure key={i}><button type="button" onClick={e=>{lastButton.current=e.currentTarget;zoom({src,alt:b[2]})}} aria-label={t('Ampliar captura','Enlarge screenshot')+' · '+b[2]}><img alt={b[2]} src={src}/></button>
            <figcaption>{t('Ejemplo ficticio','Fictional example')} · {b[2]}</figcaption></figure>
          }
          if(b[0]==='table')return <table key={i}><thead><tr>{b[1].map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{b[2].map((row,j)=><tr key={j}>{row.map((cell,k)=><td key={k}>{rich(cell)}</td>)}</tr>)}</tbody></table>
          if(b[0]==='s')return <div key={i} className="guide-step"><span>{++step}</span><div><strong>{b[1]}</strong> {rich(b[2])}</div></div>
          if(b[0]==='note')return <div key={i} className="guide-note"><b>{b[1]}</b>{rich(b[2])}</div>
          return b[0]==='h'?<h4 key={i}>{b[1]}</h4>:<p key={i}>{rich(b[1])}</p>
        })}
        <div className="guide-row guide-end">
          <button disabled={page===2} onClick={()=>jump(page-1)}>← {t('Anterior','Previous')}</button>
          <button onClick={()=>askPanel(true)}>{t('Preguntar a la IA','Ask AI')}</button>
          {page<guide.topics.length+1?<button onClick={()=>jump(page+1)}>{t('Siguiente','Next')} →</button>:<button onClick={close}>{t('Cerrar','Close')}</button>}
        </div>
      </div>
    </div>}
    {image&&<ZoomShot src={image.src} alt={image.alt} back={t('Volver al manual','Back to guide')} onBack={unzoom}/>}
  </dialog>
}
function ZoomShot({src,alt,back,onBack}:{src:string;alt:string;back:string;onBack:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close()},[])
  return <dialog className="guide-full" ref={ref} aria-label={alt} onCancel={e=>{e.preventDefault();e.stopPropagation();onBack()}}>
    <button onClick={onBack}>{back} ×</button><div><img src={src} alt={alt}/></div>
  </dialog>
}
