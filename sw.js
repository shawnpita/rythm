const CACHE='rythm-v65-queue-layout-liquid-glass-library-memory';
const ROOT=new URL('./',self.registration.scope);
const CORE_SHELL=[
  './','./index.html','./style.css','./discover.css','./app.js','./media-session.js',
  './theme.js','./lyrics.js','./rythm-engine.js','./providers.js','./audio-effects.js',
  './streaming/matching.js','./streaming/providers.js','./streaming/stream-resolver.js','./streaming/apple-music.js',
  './identity/recording-lookup.js','./runtime-config.js','./manifest.webmanifest'
];
const OPTIONAL_SHELL=[
 './rythm-icon-192.png','./rythm-icon.png','./rythm-icon-maskable.png','./apple-touch-icon.png',
 './images/app-icon.png','./images/dark-bg.jpg','./images/light-bg.jpg','./images/playlist-cd-case.jpeg','./images/discover-no-art.webp','./images/top-one-chrome.webp'
];
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(CORE_SHELL.map(path=>new Request(new URL(path,ROOT),{cache:'reload'})));
  await Promise.allSettled(OPTIONAL_SHELL.map(path=>cache.add(new Request(new URL(path,ROOT),{cache:'reload'}))));
 })());
});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith('rythm-')&&key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener('message',event=>{if(event.data==='skip')event.waitUntil(self.skipWaiting())});
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method==='POST'){
  const sharePath=new URL('./share/',ROOT).pathname;
  if(url.pathname!==sharePath)return;
  event.respondWith((async()=>{
   try{
    const form=await request.formData(),files=[];
    for(const file of form.getAll('media'))if(file&&typeof file.arrayBuffer==='function'&&file.size)files.push({blob:file,name:file.name||'Shared audio',type:file.type||'application/octet-stream'});
    const db=await new Promise((resolve,reject)=>{
     const open=indexedDB.open('rythm',3);
     open.onupgradeneeded=()=>{const database=open.result;if(!database.objectStoreNames.contains('kv'))database.createObjectStore('kv');if(!database.objectStoreNames.contains('files'))database.createObjectStore('files');if(!database.objectStoreNames.contains('incomingShares'))database.createObjectStore('incomingShares',{keyPath:'id'});if(!database.objectStoreNames.contains('lookups'))database.createObjectStore('lookups')};
     open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
    });
    await new Promise((resolve,reject)=>{
     const tx=db.transaction('incomingShares','readwrite');
     tx.objectStore('incomingShares').put({id:'share-'+Date.now()+'-'+Math.random().toString(36).slice(2),title:form.get('title')||'',text:form.get('text')||'',url:form.get('url')||'',files,createdAt:Date.now()});
     tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
    db.close();return Response.redirect(new URL('./#shared',ROOT),303);
   }catch{return new Response('Rythm could not receive this shared file. Import it from the Library instead.',{status:500,headers:{'Content-Type':'text/plain'}})}
  })());
  return;
 }
 if(request.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith(ROOT.pathname))return;
 // Keep media seeking, proxy streams, and API calls off the app-shell cache.
 if(request.headers.has('Range')||url.pathname.startsWith('/api/')||url.pathname.startsWith('/proxy/')||url.pathname.startsWith('/share/'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  if(request.mode==='navigate'){
   try{
    const response=await fetch(request,{cache:'no-store'});
    if(response.ok){
     await cache.put(new URL('./',ROOT),response.clone());
     await cache.put(new URL('./index.html',ROOT),response.clone());
    }
    return response;
   }catch{
    return (await cache.match(new URL('./index.html',ROOT)))||(await cache.match(new URL('./',ROOT)))||Response.error();
   }
  }
  const cached=await cache.match(request,{ignoreSearch:true});
  if(cached)return cached;
  const response=await fetch(request);
  const ct=response.headers.get('content-type')||'';
  if(response.ok&&response.type==='basic'&&!/^(audio|video)\//i.test(ct))await cache.put(request,response.clone());
  return response;
 })());
});
