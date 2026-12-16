// Standalone smoke test. Requires jsdom, TypeScript and the project's React dependencies.
const {JSDOM}=require('jsdom'),ts=require('typescript'),fs=require('node:fs'),assert=require('node:assert/strict')
const {window}=new JSDOM('<div id="root"></div>',{url:'https://example.org/'})
Object.assign(global,{window,document:window.document,FormData:window.FormData,IS_REACT_ACT_ENVIRONMENT:true})
const React=require('react'), {act}=React, {createRoot}=require('react-dom/client')
const session={user:{id:'test'}}
let callback,mode='wrong',signouts=0,settings
const db={
  auth:{
    onAuthStateChange(fn){callback=fn;fn('INITIAL_SESSION',session);return {data:{subscription:{unsubscribe(){}}}}},
    async signInWithPassword(){return mode==='wrong'?{data:{},error:{}}:{data:{session}}},
    async signOut(){signouts++;callback('SIGNED_OUT',null)}
  },
  rpc(name,args){
    assert.equal(name,'humanos_list_operations_inbox')
    assert.equal(args.p_limit,1)
    return {select:async()=>mode==='operator'?{data:[],error:null}:{error:{code:'42501'}}}
  }
}
const mocks={'@supabase/supabase-js':{createClient:(url,key,opts)=>{settings=opts;return db}}}
process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.org'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture'
function load(file){
  const src=fs.readFileSync(__dirname+'/../src/'+file,'utf8')
  const js=ts.transpileModule(src,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const exports={}
  new Function('require','exports',js)(id=>mocks[id]||require(id),exports)
  return exports
}
mocks['@/lib/humanitarian-signals']=load('lib/humanitarian-signals.ts')
const Gate=load('components/signals/OperatorGate.tsx').default
const root=createRoot(document.querySelector('#root'))
const render=(key,screen)=>act(async()=>root.render(React.createElement(Gate,{key},screen)))
const locked=()=>{assert(document.querySelector('input[type=password]'));assert(!document.body.textContent.includes('Private'))}
const submit=()=>act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})))
;(async()=>{
  await render('one','Private inbox')
  locked()
  assert.equal(settings.auth.persistSession,false)
  assert.equal(settings.auth.detectSessionInUrl,false)
  await act(async()=>callback('SIGNED_IN',session))
  locked()
  await submit()
  locked()
  mode='denied'
  await submit()
  locked()
  assert.equal(signouts,1)
  mode='operator'
  await submit()
  assert.equal(document.body.textContent,'Private inbox')
  await render('one','Private incident')
  assert.equal(document.body.textContent,'Private incident')
  await render('new document','Private inbox')
  locked()
  await submit()
  await act(async()=>callback('SIGNED_OUT',null))
  locked()
  console.log('PASS saved session, sign-in event, invalid credentials, role, login, internal navigation, new document and logout')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await act(async()=>root.unmount());window.close()})
