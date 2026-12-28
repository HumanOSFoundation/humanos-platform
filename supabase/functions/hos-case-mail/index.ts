export {}
declare const Deno:{env:{get(name:string):string|undefined};serve(handler:(request:Request)=>Promise<Response>):unknown}
// A wake token can claim one batch only. Only the private outbox supplies recipients.
type Job={id:string;lease:string;recipient:string;reference:string;cid:number;kind:'attach'|'close';lang:'es'|'en'|'both'}
const url=Deno.env.get('SUPABASE_URL')
const key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const resend=Deno.env.get('RESEND_API_KEY')
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const result=(status:number)=>new Response(null,{status})
async function exchange(p:Record<string,unknown>){
 const r=await fetch(url+'/rest/v1/rpc/hos_case_mail_exchange',{method:'POST',
 headers:{'Content-Type':'application/json',apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})},
 body:JSON.stringify({p}),signal:AbortSignal.timeout(8000)})
 if(!r.ok)throw Error('RPC')
 return await r.json()
}
function build(j:Job){
 const demo=j.cid===0
 const linked=j.kind==='attach'
 const ref=j.reference, code=demo?'HOS-CAS-DEMO-001':'HOS-CAS-'+String(j.cid).padStart(6,'0')
 const languages=j.lang==='es'?['es']:j.lang==='en'?['en']:['es','en']
 const sections=languages.map(lang=>{
 const es=lang==='es'
 const heading=linked?(es?'Ya estamos trabajando en tu solicitud':'We’re working on your request'):(es?'Hemos cerrado el caso HumanOS':'Your HumanOS case is closed')
 const intro=linked?(es?
 'Vinculamos tu solicitud de ayuda al caso que aparece a continuación. Nuestro equipo está revisando tu necesidad y coordinando posibles opciones de apoyo.':
 'We linked your request for assistance to the case below. Our team is reviewing your needs and coordinating possible support.'):
 (es?'HumanOS cerró el caso que aparece a continuación. Con este cierre finaliza el seguimiento de tu solicitud dentro de este caso.':
 'HumanOS has closed the case below. This concludes our follow-up on your request as part of this case.')
 const instructions=linked?(es?
 'Esta vinculación aún no confirma la asignación ni la entrega de ayuda. Si tu situación cambia, responde a este correo e incluye el número de tu solicitud.':
 'This update does not confirm that aid has been allocated or delivered. If your situation changes, reply to this email with your request number.'):
 (es?'Si todavía necesitas ayuda o consideras que hubo un error, responde a este correo con el número de tu solicitud para que podamos revisarlo.':
 'If you still need help or believe there has been a mistake, reply to this email with your request number so we can review it.')
 const req=es?'Solicitud':'Request',cas=es?'Caso HumanOS':'HumanOS case'
 return {heading,text:[heading,intro,req+' · '+ref,cas+' · '+code,instructions].join('\n\n'),
 html:'<div lang="'+lang+'"><h2 style="font-size:23px;line-height:1.3;margin-top:24px">'+heading+'</h2><p>'+intro+'</p><div style="background:#eef7f8;border-left:4px solid #14bfce;padding:16px;margin:22px 0">'+req+'<br><strong>'+ref+'</strong><br><br>'+cas+'<br><strong>'+code+'</strong></div><p>'+instructions+'</p></div>'}
 })
 const warning=demo?'PRUEBA · Referencias ficticias. Este mensaje no corresponde a una solicitud real.':''
 return {from:'HumanOS <help@notifications.humanos.network>',to:[j.recipient],reply_to:'info@humanerelief.org',
 subject:(demo?'[PRUEBA] ':'')+'HumanOS · '+(j.lang==='both'?(linked?'Solicitud vinculada / Request linked':'Caso cerrado / Case closed'):sections[0].heading)+' · '+ref,
 text:[warning,...sections.map(s=>s.text),'HumanOS, Inc. · humanerelief.org · info@humanerelief.org'].filter(Boolean).join('\n\n'),
 html:'<!doctype html><html><body style="margin:0;background:#f5f8f8;color:#082635;font:16px/1.55 Arial,sans-serif"><div style="max-width:580px;background:white;border:1px solid #d9e4e7;padding:28px;margin:24px auto"><strong style="font-size:22px">Human<span style="color:#007f84">OS</span></strong>'+(warning?'<p style="padding:12px;background:#fff2c9">'+warning+'</p>':'')+sections.map(s=>s.html).join('<hr>')+'<p style="border-top:1px solid #d9e4e7;padding-top:18px;font-size:13px">HumanOS, Inc. · <a href="https://humanerelief.org">humanerelief.org</a> · <a href="mailto:info@humanerelief.org">info@humanerelief.org</a></p></div></body></html>'}
}
async function deliver(j:Job){
 if(!uuid.test(j.id)||!uuid.test(j.lease)||!Number.isSafeInteger(j.cid)||j.cid<0||!['attach','close'].includes(j.kind)||
 !(j.cid===0?j.reference==='HOS-N-DEMO-001':/^HOS-N-[0-9]{4}-[0-9]+$/.test(j.reference))||
 !/^[^@,;<>\s]+@[^@,;<>\s]+\.[^@,;<>\s]+$/.test(j.recipient))return {error:'invalid',permanent:true}
 try{
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':'Bearer '+resend,'Content-Type':'application/json','Idempotency-Key':'hos-need-v1/'+j.id},
 body:JSON.stringify(build(j)),signal:AbortSignal.timeout(10000)})
 if(!r.ok){await r.body?.cancel();return {error:'http_'+r.status,permanent:[400,422].includes(r.status)}}
 const data=await r.json()
 return uuid.test(data?.id)?{provider:data.id}:{error:'missing_provider_id'}
 }catch{return {error:'timeout'}}
}
Deno.serve(async req=>{
 if(req.method!=='POST')return result(405)
 if(!key||!url||!resend)return result(503)
 if(Number(req.headers.get('content-length'))>160)return result(413)
 const {token}=await req.json().catch(()=>null)||{}
 if(typeof token!=='string'||!uuid.test(token))return result(403)
 let jobs:Job[]
 try{jobs=await exchange({op:'claim',token})}catch{return result(403)}
 let failed=false
 for(const job of jobs){
 const outcome=await deliver(job)
 try{await exchange({op:'ack',id:job.id,lease:job.lease,...outcome})}catch{failed=true}
 if(jobs.length>1)await new Promise(done=>setTimeout(done,650))
 }
 return result(failed?503:204)
})
