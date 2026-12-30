const prefix='hos-pilot-v4-',cacheName=prefix+'45fe8784764473'
const assets=["inicio.html","app.js","style.css","manifest.webmanifest","brand.png","icon192.png","icon512.png","mask512.png","apple.png","offer.html","offer.js","offer.css"].map(path=>new URL(path,self.registration.scope).href)
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName)
 await Promise.all(assets.map(async path=>{
  const res=await fetch(path,{cache:'reload',credentials:'same-origin',redirect:'error'})
  if(!res.ok||res.redirected||(!path.endsWith('.html')&&res.headers.get('content-type')?.includes('text/html')))throw Error('Invalid asset')
  await cache.put(path,res)
 }))
 await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==cacheName)await caches.delete(k)
 await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||!assets.includes(event.request.url))return
 event.respondWith((async()=>{
  const c=await caches.open(cacheName)
  return await c.match(event.request,{ignoreVary:true})||fetch(event.request)
 })())
})
