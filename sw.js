// Keeps the page itself available offline. Newest version first, saved copy as fallback.
// Raise the number in C with every release: that is what tells open copies to update.
// 'no-cache' and 'reload' skip the browser's own 10-minute copy, which would mix versions.
const C='frugie-10',F=['./','index.html','style.css','app.js','nowcast.js','rainmap.js','manifest.webmanifest','icon-180.png','icon-512.png'];
const LIB=['leaflet.js','leaflet.css'].map(f=>'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/'+f);
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(f=>new Request(f,{cache:'reload'})))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('frugie-')&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{
  // This version of the map library never changes, so the saved copy is always right.
  if(LIB.includes(e.request.url))return e.respondWith(caches.match(e.request.url).then(r=>r||fetch(e.request.url,{mode:'cors'}).then(r=>{if(r.ok){const k=r.clone();caches.open(C).then(c=>c.put(e.request.url,k))}return r})));
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(fetch(e.request.url,{cache:'no-cache'}).then(r=>{if(r.ok){const k=r.clone();caches.open(C).then(c=>c.put(e.request,k))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
