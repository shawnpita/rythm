const V='rythm-v4', FILES=['./','index.html','style.css','app.js','providers.js','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'}))))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('rythm-')&&x!==V).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('message',e=>e.data==='skip'&&skipWaiting());
// Cache only the application shell. Never cache third-party APIs or audio streams.
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==location.origin)return;
 e.respondWith(caches.open(V).then(async c=>{
  const cached=await c.match(e.request,{ignoreSearch:true});
  if(cached)return cached;
  try{return await fetch(e.request)}catch(err){
   if(e.request.mode==='navigate')return (await c.match('index.html'))||Response.error();
   throw err;
  }
 }));
});