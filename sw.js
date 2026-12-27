const CACHE='rythm-v39-cassette-fastboot';
const ASSET_CACHE='rythm-cassette-assets-v1';
const ROOT=new URL('./',self.registration.scope);
const CORE_SHELL=[
 './','./index.html','./style.css','./app.js','./cassette-3d.js','./media-session.js','./vendor/three.min.js',
 './theme.js','./lyrics.js','./rythm-engine.js','./providers.js','./audio-effects.js',
 './streaming/matching.js','./streaming/providers.js','./streaming/stream-resolver.js','./streaming/apple-music.js',
 './identity/recording-lookup.js','./runtime-config.js','./manifest.webmanifest'
];
const OPTIONAL_SHELL=[
 './rythm-icon-192.png','./rythm-icon.png','./rythm-icon-maskable.png','./apple-touch-icon.png',
 './images/app-icon.png','./images/dark-bg.jpg','./images/light-bg.jpg','./images/playlist-cd-case.jpeg'
];
const CASSETTE_STICKERS=[
 'https://shawnpita.github.io/shawnpita/assets/Firefly_RemoveBackground.png',
 'https://shawnpita.github.io/shawnpita/assets/64ceb6fa-610a-4e6d-992d-21ea0182d3f3_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/b931e7b0-ec69-467d-b421-973276d87ba1_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/f99906e1-fa7a-4609-8d14-f17ca0ec85c9_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/580f2ba7-87a4-4b84-ad35-87c5bab8f9d6_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/3bb10e44-90fd-41cc-b802-bb5f629ed7d7_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/7e1ba4d5-21e5-4a5a-9faf-bca08e0ca3cb_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/160b3ff1-8c09-4aed-a8e7-738a5c5f716d_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/c52ca584-0055-4657-b1b5-5da19adb2c8a_removalai_preview.png',
 'https://shawnpita.github.io/shawnpita/assets/9f697c7e-88aa-44b6-b0bc-7030fcc3431c_removalai_preview.png'
];
const STICKER_SET=new Set(CASSETTE_STICKERS);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll(CORE_SHELL.map(path=>new Request(new URL(path,ROOT),{cache:'reload'})));
 await Promise.allSettled(OPTIONAL_SHELL.map(path=>cache.add(new Request(new URL(path,ROOT),{cache:'reload'}))));
 const assetCache=await caches.open(ASSET_CACHE);
 await Promise.allSettled(CASSETTE_STICKERS.map(src=>assetCache.add(new Request(src,{mode:'cors'}))));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith('rythm-')&&key!==CACHE&&key!==ASSET_CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener('message',event=>{if(event.data==='skip')self.skipWaiting()});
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
 if(request.method==='GET'&&STICKER_SET.has(url.href)){
  event.respondWith((async()=>{
   const assetCache=await caches.open(ASSET_CACHE);
   const cached=await assetCache.match(request);
   if(cached)return cached;
   const response=await fetch(request);
   if(response.ok)await assetCache.put(request,response.clone());
   return response;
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
