"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getSignalsClient, type SignalsClient } from "@/lib/humanitarian-signals";

type Operator = { db: SignalsClient; userId: string; general?:boolean; assigned?: Assigned[] };
const OperatorContext = createContext<Operator | null>(null);

export function useOperator() {
  const operator = useContext(OperatorContext);
  if (!operator) throw new Error("Operator sign-in required");
  return operator;
}

// The root layout stays mounted across internal Next.js navigation.
// Validate the restored identity and operator role before rendering protected content.
export default function OperatorGate({ children }: { children: ReactNode }) {
  const [operator, setOperator] = useState<Operator | null>(null);
  const [es,setEs]=useState(false)
  useEffect(()=>{setEs(localStorage.getItem("hos-locale")==="es")},[])
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const db = getSignalsClient();
    if (!db) { setChecking(false); return; }
    let revision = 0;
    let verified = "";
    const subscription = db.auth.onAuthStateChange((event, session) => {
      const ticket = ++revision;
      if (!session || event === "SIGNED_OUT") {
        verified = "";
        setOperator(null);
        setChecking(false);
        return;
      }
      const id = session.user.id;
      if (verified === id) return;
      setOperator(null);
      setChecking(true);
      // Run outside the auth callback so the client can release its session lock.
      setTimeout(async () => {
        if (ticket !== revision) return;
        try {
          const { data, error } = await db.auth.getUser();
          if (ticket !== revision) return;
          if (error || data.user?.id !== id) throw new Error("Session unavailable");
          const check = await db.rpc("humanos_list_operations_inbox", { p_offset: 0, p_limit: 1 }).select("reference");
          if (ticket !== revision) return;
          if (check.error) {
            if (check.error.code === "42501") {
              const assigned=await fieldCall(db,{action:'cases'}).catch(()=>null)
              if(ticket!==revision)return
              if(assigned?.length){verified=id;setError("");setOperator({db,userId:id,assigned});return}
              await db.auth.signOut({scope:"local"})
            }
            throw new Error("Operator access unavailable");
          }
          verified = id;
          setError("");
          const rights=await fieldCall(db,{action:"access"}).catch(()=>null)
          if(ticket!==revision)return
          setOperator({ db, userId: id, general:rights?.[0]?.general===true });
        } catch {
          if (ticket === revision) setError("Unable to verify operator access. Please sign in again.");
        } finally {
          if (ticket === revision) setChecking(false);
        }
      }, 0);
    }).data.subscription;
    // A history restore can revive the entire document, including its JS heap.
    function hide(event: PageTransitionEvent) {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      ++revision;
      subscription.unsubscribe();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const db = getSignalsClient();
    if (!db) return setError("Sign-in is unavailable. Check the app configuration.");
    const form = event.currentTarget;
    const credentials = new FormData(form);
    setPending(true);
    setError("");
    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: String(credentials.get("email")).trim(),
        password: String(credentials.get("password")),
      });
      if (error || !data.session) return setError("Sign-in failed. Check your credentials.");
      // The shared auth listener handles permission checks for every tab.
    } catch {
      setError("Unable to verify access. Please try again.");
    } finally {
      form.reset();
      setPending(false);
    }
  }

  if (checking) return <main className="min-h-screen bg-[#071827] p-5 text-slate-50">{es?"Verificando acceso…":"Checking access…"}</main>;
  if (operator) return <OperatorContext.Provider key={operator.userId} value={operator}>{operator.assigned?<Portal cases={operator.assigned} initialEs={es}/>:children}</OperatorContext.Provider>;
  return (
    <main className="grid min-h-screen place-items-center bg-[#071827] p-5 text-slate-50">
      <section className="w-full max-w-md rounded-2xl border border-[#315469] bg-[#0d2639] p-7">
        <p className="font-semibold text-teal-200">HumanOS™</p><button type="button" onClick={()=>{localStorage.setItem("hos-locale",es?"en":"es");setEs(!es)}}>{es?"English":"Español"}</button>
        <h1 className="mt-2 text-2xl font-semibold">{es?"Centro de operaciones":"Operations Center"}</h1>
        <p className="mt-2 text-sm text-slate-300">{es?"Ingresa con tu cuenta de HumanOS.":"Sign in with your HumanOS account."}</p>
        <form method="post" onSubmit={signIn} className="mt-6 grid gap-4">
          <label className="grid gap-1 text-sm">{es?"Correo electrónico":"Email"}
            <input className="rounded-lg border border-[#315469] bg-[#071827] p-3" name="email" type="email" autoComplete="username" required />
          </label>
          <label className="grid gap-1 text-sm">{es?"Contraseña":"Password"}
            <input className="rounded-lg border border-[#315469] bg-[#071827] p-3" name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p role="alert" className="text-sm text-rose-300">{es?"No se pudo verificar el acceso. Revisa tus datos o inténtalo de nuevo.":error}</p>}
          <button type="submit" disabled={pending} className="rounded-lg bg-teal-300 p-3 font-semibold text-[#06202b] disabled:opacity-50">
            {es?(pending?"Verificando…":"Ingresar"):pending ? "Checking access…" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}

type Assigned={id:number;title?:string;city?:string;country?:string;closed:boolean}
type Update={after_close?:boolean;by_admin?:boolean;author?:string;id:string;cid:number;author_name:string;posted:string;body:string;files:string[]}
async function fieldCall(db:SignalsClient,p:Record<string,unknown>){
 const fn=db.rpc.bind(db) as unknown as (name:string,args:{p:Record<string,unknown>})=>Promise<{data:unknown;error:unknown}>
 const r=await fn('hos_field_updates',{p})
 if(r.error||!Array.isArray(r.data))throw Error()
 return r.data
}
function Portal({cases,initialEs}:{cases:Assigned[];initialEs:boolean}){
 const {db}=useOperator()
 const [es,setEs]=useState(initialEs),[cid,select]=useState(cases[0].id)
 const c=cases.find(x=>x.id===cid)!
 return <main className="ops"><header><h1>{es?'Portal del embajador':'Ambassador portal'}</h1><button onClick={()=>setEs(!es)}>{es?'English':'Español'}</button><button onClick={()=>void db.auth.signOut({scope:'local'})}>{es?'Salir':'Sign out'}</button></header>
 <section><label>{es?'Mis casos asignados':'My assigned cases'}<select value={cid} onChange={e=>select(Number(e.target.value))}>{cases.map(x=><option key={x.id} value={x.id}>HOS-CAS-{String(x.id).padStart(6,'0')} · {x.title} · {x.city} {x.country}</option>)}</select></label>
 <p>{c.closed?(es?'Cerrado':'Closed'):(es?'Activo':'Active')} · {es?'Información del caso en modo de lectura':'Read-only case information'}</p>
 </section><FieldLog key={cid} cid={cid} en={!es} closed={c.closed}/></main>
}
export function FieldLog({cid,en,closed}:{cid:number;en:boolean;closed:boolean}){
 const {db,userId,assigned,general}=useOperator()
 const t=(es:string,eng:string)=>en?eng:es
 const [items,set]=useState<Update[]|null>(null),[failed,fail]=useState(false),[busy,wait]=useState(false),[msg,say]=useState(''),[tick,refresh]=useState(0)
 const canPost=general||assigned?.some(c=>c.id===cid)
 const afterLabel=t('Actualización posterior al cierre','Post-closure update')
 useEffect(()=>{
 let alive=true,seq=0
 const load=async()=>{let version=++seq
 try{const data=await fieldCall(db,{action:'read',cid});if(alive&&version===seq){set(data);fail(false)}}catch{if(alive&&version===seq){fail(true);set(null)}}}
 void load();const timer=setInterval(load,60000)
 return ()=>{alive=false;clearInterval(timer)}
 },[db,cid,tick,busy])
 async function download(path:string){
 const {data,error}=await db.storage.from('hos-field').download(path)
 if(error||!data){say(t('Evidencia no disponible','Evidence unavailable'));return}
 const url=URL.createObjectURL(data),a=document.createElement('a')
 a.href=url;a.download='HumanOS-'+path.split('/').pop();a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
 }
 async function post(e:FormEvent<HTMLFormElement>){
 e.preventDefault();if(busy||!canPost)return
 const f=e.currentTarget,d=new FormData(f),body=String(d.get('body')||'').trim()
 const media=Array.from(f.querySelector('input')!.files||[])
 const formats:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'}
 if(!body||media.length>10||media.some(x=>!formats[x.type]||!x.size||x.size>52428800)){say(t('Revisa el texto y los archivos.','Check the text and files.'));return}
 wait(true);say('')
 try{const files:string[]=[]
 for(const x of media){
 const path=cid+'/'+userId+'/'+crypto.randomUUID()+'.'+formats[x.type]
 const r=await db.storage.from('hos-field').upload(path,x,{upsert:false})
 if(r.error)throw Error()
 files.push(path)
 }
 const result=await fieldCall(db,{action:'post',cid,body,files,token:crypto.randomUUID()})
 set(result);f.reset();say(t('Actualización registrada','Update recorded'))
 }catch{say(t('No se pudo confirmar. Actualiza la bitácora antes de reintentar.','Unable to confirm. Refresh before retrying.'))}finally{wait(false)}
 }
 return <section><h2>{t('Bitácora del embajador','Ambassador updates')} · {items?.length??'—'}</h2>
 <button disabled={busy} onClick={()=>refresh(n=>n+1)}>{t('Actualizar bitácora','Refresh updates')}</button>
 {!canPost&&<small> · {t('Solo lectura','Read only')}</small>}
 {failed?<p role="alert">{t('No se pudo consultar la bitácora.','Could not load updates.')}</p>:!items?<p>…</p>:<>
 {general&&canPost&&<p>{t("Publicarás como Administrador General","Posting as General Administrator")}</p>}
 {closed&&canPost&&<p><strong>{afterLabel}</strong> · {t('El caso seguirá cerrado. Solo se agregará una entrada a la bitácora.','The case will remain closed. Only a journal entry will be added.')}</p>}
 {canPost&&<form onSubmit={post}><label>{t('Observaciones y novedades','Observations and updates')}<textarea name="body" required maxLength={4000} disabled={busy}/></label>
 <label>{t('Fotos y videos opcionales · Hasta 10 de 50 MB cada uno','Optional photos and videos · Up to 10 files, 50 MB each')}<input disabled={busy} type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/webm"/></label>
 <p>{t('No incluyas datos personales ni médicos. Para corregir una entrada, agrega otra.','Omit personal and medical data. Add a new entry for corrections.')}</p>
 <button className="go" disabled={busy}>{busy?'…':t('Publicar actualización','Post update')}</button></form>}
 {!items.length&&<p>{t('Todavía no hay actualizaciones.','No updates yet.')}</p>}
 {items.map(x=><article key={x.id}>{x.after_close&&<p><strong>{afterLabel}</strong></p>}<strong>{x.by_admin?t('Administrador General','General Administrator'):x.author_name}</strong>{general&&<small> · {x.author}</small>} · {new Date(x.posted).toLocaleString(en?'en-US':'es',{timeZone:'UTC'})} UTC
 <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{x.body}</p>
 {x.files.map((v,i)=><button key={v} onClick={()=>void download(v)}>{t('Descargar','Download')} {i+1} · {v.split('.').pop()}</button>)}
 <small style={{display:'block',overflowWrap:'anywhere'}}>HOS-CAS-{String(cid).padStart(6,'0')} · {x.id}</small></article>)}</>}
 {msg&&<p role="status">{msg}</p>}</section>
}

type Person={uid:string;email:string;role:string;assigned:number[]}
export function AccessPanel({en,cases}:{en:boolean;cases:{id:number;closed:boolean}[]}){
 const {db,general}=useOperator()
 const t=(a:string,b:string)=>en?b:a
 const [people,list]=useState<Person[]>([]),[message,show]=useState(''),[busy,wait]=useState(false),[selected,pick]=useState(''),[action,choose]=useState('')
 if(!general)return null
 const user=people.find(x=>x.uid===selected)
 const label:Record<string,string>={admin:t('Administrador General','General Administrator'),none:t('Sin acceso','No access'),operator:t('Operador','Operator'),ambassador:t('Embajador','Ambassador'),assign:t('Asignar caso','Assign case'),remove:t('Retirar caso','Unassign case'),disable:t('Revocar acceso al Centro','Revoke Center access')}
 const options=user?.role==='none'?['operator','ambassador']:user?.role==='ambassador'?['assign','remove','disable']:user?.role==='operator'?['disable']:[]
 async function run(form?:HTMLFormElement){
 if(busy)return
 wait(true);show('')
 try{
 const args=form?{...Object.fromEntries(new FormData(form)),uid:selected,action}:{action:'users'}
 const result=await fieldCall(db,args)
 list(result);pick('');choose('')
 if(form)show(t('Permisos actualizados y registrados.','Permissions updated and logged.'))
 }catch{show(t('No se pudo confirmar. Actualiza la lista.','Unable to confirm. Refresh the list.'))}finally{wait(false)}
 }
 return <details className="action" onToggle={e=>{if(e.currentTarget.open)void run()}}><summary>{label.admin} · {t('Usuarios y permisos','Users and permissions')}</summary>
 <p>{t('Cuentas con correo confirmado. Los cambios se aplican al Centro de operaciones.','Accounts with verified email. Changes apply to the Operations Center.')}</p>
 <button disabled={busy} onClick={()=>void run()}>{t('Actualizar lista','Refresh list')}</button>
 <label>{t('Cuenta','Account')}<select disabled={busy} value={selected} onChange={e=>{pick(e.target.value);choose('');show('')}}><option value="">—</option>{people.map(x=><option key={x.uid} value={x.uid}>{x.email} · {label[x.role]}</option>)}</select></label>
 {user&&user.role==='ambassador'&&<p>{t('Casos asignados','Assigned cases')} · {user.assigned.map(c=>'HOS-CAS-'+String(c).padStart(6,'0')).join(', ')||'—'}</p>}
 {!!options.length&&<label>{t('Acción','Action')}<select disabled={busy} value={action} onChange={e=>choose(e.target.value)}><option value="">—</option>{options.map(k=><option value={k} key={k}>{label[k]}</option>)}</select></label>}
 {user&&action&&<form key={selected+action} onSubmit={e=>{e.preventDefault();void run(e.currentTarget)}}>
 {action==='ambassador'&&<label>{t('Nombre del embajador','Ambassador name')}<input name="name" required maxLength={80}/></label>}
 {['assign','remove'].includes(action)&&<label>{t('Caso','Case')}<select required name="cid" defaultValue=""><option value="">—</option>{cases.filter(c=>action==='remove'?user.assigned.includes(c.id):!c.closed&&!user.assigned.includes(c.id)).map(c=><option key={c.id} value={c.id}>HOS-CAS-{String(c.id).padStart(6,'0')}</option>)}</select></label>}
 <label>{t('Motivo','Reason')}<textarea name="reason" maxLength={500} required/></label>
 <label><input type="checkbox" required/>{t('Confirmo el cambio para','Confirm change for')} {user.email} · {label[action]}</label>
 <button disabled={busy} className="go">{t('Guardar cambio','Save change')}</button></form>}
 {message&&<p role="status">{message}</p>}</details>
}
