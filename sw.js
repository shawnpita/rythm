const V='rythm-v10-pwa-assets', FILES=['./','index.html','style.css','app.js','providers.js','manifest.webmanifest','rythm-icon-192.png','rythm-icon.png','audio-effects.js'];
const ROOT=new URL('./',self.registration.scope);
const FILES=[
 './','index.html','style.css','app.js','providers.js',
 'manifest.webmanifest','rythm-icon-192-v2.png',
 'rythm-icon-512-v3.png','audio-effects.js'
];
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(V);
 const requests=FILES.map(file=>new Request(new URL(file,ROOT),{cache:'reload'}));
 await cache.addAll(requests);
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith('rythm-')&&key!==V).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener('message',event=>{if(event.data==='skip')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const request=event.request;
 const url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith(ROOT.pathname))return;
 event.respondWith((async()=>{
  const cache=await caches.open(V);
  if(request.mode==='navigate'){
   try{
    const fresh=await fetch(request);
    if(fresh.ok)await cache.put(new URL('./',ROOT),fresh.clone());
    return fresh;
   }catch{
    return (await cache.match(new URL('index.html',ROOT)))||
     (await cache.match(new URL('./',ROOT)))||Response.error();
   }
  }
  const saved=await cache.match(request,{ignoreSearch:true});
  if(saved)return saved;
  return fetch(request);
 })());
});
self.addEventListener('fetch',event=>{
 if(event.request.method!=='POST')return;
 const url=new URL(event.request.url);
 const target=new URL('share/',ROOT).pathname;
 if(url.pathname!==target)return;
 event.respondWith((async()=>{
  try{
   const form=await event.request.formData(),files=[];
   for(const file of form.getAll('media')){
    if(file&&typeof file.arrayBuffer==='function'&&file.size){
     files.push({blob:file,name:file.name||'Shared audio',type:file.type||'application/octet-stream'});
    }
   }
   const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('rythm',2);
    open.onupgradeneeded=()=>{
     const database=open.result;
     if(!database.objectStoreNames.contains('kv'))database.createObjectStore('kv');
     if(!database.objectStoreNames.contains('files'))database.createObjectStore('files');
     if(!database.objectStoreNames.contains('incomingShares'))database.createObjectStore('incomingShares',{keyPath:'id'});
    };
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
   });
   await new Promise((resolve,reject)=>{
    const transaction=db.transaction('incomingShares','readwrite');
    transaction.objectStore('incomingShares').put({
     id:'share-'+Date.now()+'-'+Math.random().toString(36).slice(2),
     title:form.get('title')||'',text:form.get('text')||'',
     url:form.get('url')||'',files,createdAt:Date.now()
    });
    transaction.oncomplete=resolve;
    transaction.onerror=()=>reject(transaction.error);
    transaction.onabort=()=>reject(transaction.error);
   });
   db.close();
   return Response.redirect(new URL('./#shared',ROOT),303);
  }catch{
   return new Response('Rythm could not receive this shared file. Import it from the Library instead.',{
    status:500,headers:{'Content-Type':'text/plain'}
   });
  }
 })());
});
