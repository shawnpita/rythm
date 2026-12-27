const V='rythm-v7', FILES=['./','index.html','style.css','app.js','providers.js','manifest.webmanifest','icon.svg','icon-192.png','rhythm-icon.webp','rhythm-icon.svg','audio-effects.js'];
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

self.addEventListener('fetch',event=>{
 if(event.request.method!=='POST')return;
 const u=new URL(event.request.url),target=new URL('share/',self.registration.scope).pathname;
 if(u.pathname!==target)return;
 event.respondWith((async()=>{
  try{
   const form=await event.request.formData(),files=[];
   for(const f of form.getAll('media'))if(f&&typeof f.arrayBuffer==='function'&&f.size)files.push({blob:f,name:f.name||'Shared audio',type:f.type||'application/octet-stream'});
   const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('rythm',2);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('kv'))d.createObjectStore('kv');if(!d.objectStoreNames.contains('files'))d.createObjectStore('files');if(!d.objectStoreNames.contains('incomingShares'))d.createObjectStore('incomingShares',{keyPath:'id'})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
   await new Promise((resolve,reject)=>{const t=db.transaction('incomingShares','readwrite');t.objectStore('incomingShares').put({id:'share-'+Date.now()+'-'+Math.random().toString(36).slice(2),title:form.get('title')||'',text:form.get('text')||'',url:form.get('url')||'',files,createdAt:Date.now()});t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)});
   db.close();return Response.redirect(new URL('./#shared',self.registration.scope),303);
  }catch(e){return new Response('Rythm could not receive this shared file. Import it from the Library instead.',{status:500,headers:{'Content-Type':'text/plain'}})}
 })());
});
