import {audius,jamendo,archiveMusic,stations} from './providers.js';
const $=s=>document.querySelector(s), audio=$('#audio'), view=$('#view');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const clock=s=>isFinite(s)?`${s/60|0}:${String(s%60|0).padStart(2,'0')}`:'0:00';
const toast=m=>{$('#toast').textContent=m;clearTimeout(toast.t);toast.t=setTimeout(()=>$('#toast').textContent='',3500)};
const dbp=new Promise((ok,no)=>{const r=indexedDB.open('rythm',1);r.onupgradeneeded=()=>{r.result.createObjectStore('kv');r.result.createObjectStore('files')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(store,mode,fn)=>{const db=await dbp;return new Promise((ok,no)=>{const t=db.transaction(store,mode),q=fn(t.objectStore(store));t.oncomplete=()=>ok(q.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error||new Error('Storage transaction aborted'))})};
let lib={likes:[],recent:[],local:[],playlists:[],queue:[],index:0,pos:0,volume:1,shuffle:false,repeat:'off',original:null};
const save=()=>tx('kv','readwrite',s=>s.put(lib,'lib')).catch(()=>toast('Could not save. Storage may be full.'));
const cur=()=>lib.queue[lib.index];
let blobUrl, lists=[], loadId=0;

async function load(play=true,at=0){
 const t=cur(), id=++loadId; if(!t)return;
 if(play&&t.source!=='local'&&!navigator.onLine)return toast('You are offline. Only local music can play.');
 let src=t.url;
 if(t.source==='local'){const f=await tx('files','readonly',s=>s.get(t.id));if(id!==loadId)return;if(!f){audio.pause();audio.removeAttribute('src');return toast('That file is no longer stored here')}if(blobUrl)URL.revokeObjectURL(blobUrl);src=blobUrl=URL.createObjectURL(f)}
 audio.src=src;lib.pos=at;
 if(at&&!t.live)audio.addEventListener('loadedmetadata',()=>audio.currentTime=at,{once:true});
 if(play){audio.play().catch(()=>toast('Playback could not start. Check the stream and try again.'));lib.recent=[t,...lib.recent.filter(x=>x.id!==t.id)].slice(0,50)}
 if('mediaSession'in navigator&&typeof MediaMetadata!=='undefined'){try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,artwork:t.art?[{src:t.art}]:[]})}catch{}}
 paint();save()}
function mix(){const rest=lib.queue.splice(lib.index+1);for(let i=rest.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[rest[i],rest[j]]=[rest[j],rest[i]]}lib.queue.push(...rest)}
function playList(list,i=0){lib.queue=[...list];lib.index=i;if(lib.shuffle){lib.original=[...list];mix()}load()}
const P={
 toggle(){if(!cur())return;if(!audio.paused)return audio.pause();if(!audio.src||cur().live)return load(true,lib.pos);audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'))},
 next(auto){if(auto===true&&lib.repeat==='one'){audio.currentTime=0;return audio.play()}if(lib.index<lib.queue.length-1)lib.index++;else if(lib.repeat==='all')lib.index=0;else return;load()},
 prev(){if(!cur())return;if(audio.currentTime>3&&!cur().live)return audio.currentTime=0;lib.index=lib.index?lib.index-1:lib.queue.length-1;load()},
 shuffle(){if(!cur())return toast('Play something first');lib.shuffle=!lib.shuffle;if(lib.shuffle){lib.original=[...lib.queue];mix()}else if(lib.original){const id=cur().id;lib.queue=lib.original;lib.index=Math.max(0,lib.queue.findIndex(t=>t.id===id))}paint();save()},
 repeat(){lib.repeat={off:'all',all:'one',one:'off'}[lib.repeat];paint();save()},
 mute(){audio.muted=!audio.muted;paint()},
 like(t=cur()){if(!t)return;const i=lib.likes.findIndex(x=>x.id===t.id);i<0?lib.likes.unshift(t):lib.likes.splice(i,1);save();paint();toast(i<0?'Added to Liked songs':'Removed from Liked songs')},
 queue(){$('#queue').hidden=!$('#queue').hidden;paint()}};
function paint(){
 const t=cur();
 if(t){$('#meta').innerHTML=`<strong>${esc(t.title)}</strong><span>${t.live?'● LIVE, ':''}${esc(t.artist)}</span>`;$('#art').style.backgroundImage=t.art?`url("${encodeURI(t.art)}")`:'';$('#seek').disabled=!!t.live}
 $('#pp').textContent=audio.paused?'▶':'⏸';
 $('[data-p=shuffle]').classList.toggle('on',lib.shuffle);$('[data-p=repeat]').textContent='Repeat: '+lib.repeat;
 $('[data-p=mute]').classList.toggle('on',audio.muted);$('[data-p=like]').textContent=lib.likes.some(x=>x.id===t?.id)?'Liked':'Like';
 document.querySelectorAll('[data-id]').forEach(e=>e.classList.toggle('on',e.dataset.id===t?.id));
 if(!$('#queue').hidden)$('#queue').innerHTML='<h2>Queue</h2><button data-q="clear">Clear queue</button>'+lib.queue.map((x,i)=>`<div class="row ${i===lib.index?'on':''}"><div data-q="${i}"><strong>${esc(x.title)}</strong><span>${esc(x.artist)}</span></div><button data-r="${i}">Remove</button></div>`).join('')}

function rows(list,pl){const l=lists.push({list,pl})-1;return list.length?list.map((t,i)=>`<div class="row" data-id="${esc(t.id)}" data-l="${l}" data-i="${i}">${t.art?`<img src="${esc(t.art)}" alt="" loading="lazy">`:'<i class="ph"></i>'}<div data-a="play" role="button" tabindex="0"><strong>${esc(t.title)}</strong><span>${esc(t.artist)}${t.duration?', '+clock(t.duration):''}</span></div>
<button data-a="like">♥</button><button data-a="queue">Queue</button><button data-a="add">Add</button>${t.download?'<button data-a="dl">Download</button>':t.source==='local'?'<button data-a="export">Export</button><button data-a="forget">Delete</button>':''}${pl?'<button data-a="up" aria-label="Move up">↑</button><button data-a="drop">Remove</button>':''}<span class="source-tag">${({audius:'Audius',jamendo:'Jamendo',archive:'Internet Archive',radio:'Live radio',local:'On this device'})[t.source]||'Music'}</span>${t.page?`<a class="note" href="${esc(/^https?:/.test(t.page)?t.page:'#')}" target="_blank" rel="noopener">Open source ↗</a>`:''}</div>`).join(''):'<p class="note">Nothing here yet.</p>'}
async function searchEverywhere(query){
 const providers=[
  ['Audius',()=>audius.search(query)],
  ['Jamendo',()=>jamendo.search(query)],
  ['Internet Archive',()=>archiveMusic.search(query)]
 ];
 const results=await Promise.allSettled(providers.map(([,run])=>run()));
 const tracks=[],status=[];
 results.forEach((result,i)=>{
  if(result.status==='fulfilled'){
   tracks.push(...result.value);
   status.push(`${providers[i][0]}: ${result.value.length} results`);
  }else status.push(`${providers[i][0]}: ${result.reason?.message||'unavailable'}`);
 });
 return {tracks,status};
}
let renderId=0;
async function fill(sel,fn){const id=renderId,el=$(sel);el.innerHTML='<p class="note">Loading…</p>';try{const data=await fn();if(id===renderId){el.innerHTML=rows(data);paint()}}catch(e){if(id===renderId)el.innerHTML=`<p class="note">${esc(navigator.onLine?e.message:'You are offline')}. Try again shortly.</p>`}}
function render(){
 renderId++;lists=[];const [page,arg]=(location.hash.slice(1)||'home').split('/');
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('on',a.hash==='#'+page));
 if(page==='search'){
  view.innerHTML='<h1>Search all music</h1><p class="note">Search Audius, Jamendo and licensed Internet Archive recordings together.</p><form class="bar"><input name="q" placeholder="Song, artist or genre" required><button>Search all</button></form><div id="sourceStatus" class="provider-status"></div><div id="externalLinks" class="provider-status"></div><div id="res"></div>';
  view.querySelector('form').onsubmit=async e=>{
   e.preventDefault();const query=e.target.q.value.trim();if(!query)return;
   const id=++renderId;lists=[];$('#res').innerHTML='<p class="note">Searching music catalogues…</p>';
   $('#sourceStatus').textContent='Contacting music providers…';
   const result=await searchEverywhere(query);if(id!==renderId)return;
   $('#sourceStatus').innerHTML=result.status.map(x=>`<span>${esc(x)}</span>`).join(' · ');
   const encoded=encodeURIComponent(query);$('#externalLinks').innerHTML=`Also search official catalogues: <a href="https://www.youtube.com/results?search_query=${encoded}" target="_blank" rel="noopener">YouTube</a> · <a href="https://open.spotify.com/search/${encoded}" target="_blank" rel="noopener">Spotify</a> · <a href="https://soundcloud.com/search/sounds?q=${encoded}" target="_blank" rel="noopener">SoundCloud</a>`;
   if(!result.tracks.length){$('#res').innerHTML='<p class="note">No playable tracks were returned. Check Settings for the Jamendo Client ID or try another search.</p>';return}
   $('#res').innerHTML=rows(result.tracks);paint();
  };
 }
 else if(page==='radio'){view.innerHTML=`<h1>Live radio</h1><form class="bar"><input name="name" placeholder="Station name"><input name="tag" placeholder="Genre or tag"><select name="country" aria-label="Country"><option value="">All countries</option>${['UG','KE','TZ','RW','NG','GH','ZA','US','GB','FR','DE','BR','IN','JP'].map(c=>`<option value="${c}">${new Intl.DisplayNames('en',{type:'region'}).of(c)}</option>`).join('')}</select><button>Find stations</button></form><div id="res"></div>`;
  const f=view.querySelector('form'),go=()=>fill('#res',()=>stations(Object.fromEntries(new FormData(f))));f.onsubmit=e=>{e.preventDefault();renderId++;lists=[];go()};go()}
 else if(page==='settings'){
  const current=localStorage.getItem('rythm.jamendoClientId')||'';
  view.innerHTML=`<h1>Music providers</h1><p class="note">Rythm combines independent catalogues. Provider access stays optional and your settings are stored in this browser.</p><section class="settings-card"><h2>Jamendo</h2><p>Connect Jamendo's free read API to add its Creative Commons music catalogue and weekly popularity charts. Create your own client ID in the <a href="https://devportal.jamendo.com/" target="_blank" rel="noopener">Jamendo Developer Portal ↗</a>.</p><form id="jamendoConfig" class="bar"><input name="clientId" value="${esc(current)}" placeholder="Jamendo Client ID" autocomplete="off"><button>Save client ID</button><button type="button" id="clearJamendo">Remove</button></form><p class="note">Use your own registered client ID and do not share it. The ID is stored in this browser and sent only to Jamendo's API. Jamendo's free API terms are for non-commercial use; commercial distribution needs a separate agreement. Downloads are shown only when the track's <code>audiodownload_allowed</code> flag permits them.</p></section><section class="settings-card"><h2>Other catalogues</h2><p><strong>Audius</strong> — free on-demand streaming and discovery.</p><p><strong>Internet Archive</strong> — recordings with explicit public-domain or CC BY / CC BY-SA item licences.</p><p><strong>Radio Browser</strong> — live internet radio stations.</p><p class="note">Spotify and YouTube do not provide a general-purpose API for extracting full songs into a third-party audio player. Use their official apps/players for catalogue tracks that are not licensed for Rythm.</p></section>`;
  $('#jamendoConfig').onsubmit=e=>{e.preventDefault();const value=e.target.clientId.value.trim();if(!value){toast('Enter a Jamendo Client ID');return}localStorage.setItem('rythm.jamendoClientId',value);toast('Jamendo connected. Open Search or Home to load its catalogue.')};
  $('#clearJamendo').onclick=()=>{localStorage.removeItem('rythm.jamendoClientId');render();toast('Jamendo client ID removed')};
 }
 else if(page==='library'){view.innerHTML=`<h1>Your library</h1><div class="bar"><button data-a="new">New playlist</button><label><button data-a="import">Add music files</button></label><button data-a="backup">Export backup</button><button data-a="restore">Restore backup</button></div><div class="bar">${lib.playlists.map(p=>`<a href="#pl/${p.id}"><button>${esc(p.name)} (${p.tracks.length})</button></a>`).join('')}</div><h2>Liked songs and stations</h2>${rows(lib.likes)}<h2>Local music</h2>${rows(lib.local)}<h2>Recently played</h2>${rows(lib.recent)}`}
 else if(page==='pl'){const p=lib.playlists.find(p=>p.id===arg);if(!p)return location.hash='library';
  view.innerHTML=`<h1>${esc(p.name)}</h1><p class="note">${p.tracks.length} tracks, ${clock(p.tracks.reduce((n,t)=>n+(t.duration||0),0))}</p><div class="bar"><button data-a="all">Play all</button><button data-a="mix">Shuffle play</button><button data-a="rename">Rename</button><button data-a="delete">Delete playlist</button></div>${rows(p.tracks,p)}`}
 else{view.innerHTML=`<h1>Listen now</h1><div class="bar">${['','Electronic','Hip-Hop/Rap','Pop','R&B/Soul','Lo-Fi','Rock','Latin'].map(g=>`<button data-g="${g}">${g||'All genres'}</button>`).join('')}</div>${lib.recent.length?'<h2>Recently played</h2>'+rows(lib.recent.slice(0,4)):''}<h2>Trending on Audius</h2><div id="audiusResults"></div><h2>Popular on Jamendo this week</h2><div id="jamendoResults"></div><h2>Popular licensed archive recordings</h2><div id="archiveResults"></div>`;fill('#audiusResults',()=>audius.trending());fill('#jamendoResults',()=>jamendo.popular());fill('#archiveResults',()=>archiveMusic.popular())}
 paint()}
function newList(){const name=prompt('Playlist name')?.trim();if(!name)return;const p={id:Date.now().toString(36),name,tracks:[]};lib.playlists.push(p);save();return p}
function choose(t){const d=$('#pick');d.innerHTML='<b>Add to playlist</b>'+lib.playlists.map(p=>`<button value="${p.id}">${esc(p.name)}</button>`).join('')+'<button value="new">New playlist</button><button value="">Cancel</button>';
 d.onclick=e=>{const v=e.target.closest('button')?.value;if(v===undefined)return;d.close();const p=v==='new'?newList():lib.playlists.find(p=>p.id===v);if(!p)return;if(p.tracks.some(x=>x.id===t.id))return toast('Already in that playlist');p.tracks.push(t);save();toast('Added to '+p.name)};d.showModal()}
function fileExtension(blob,fallback='bin'){const type=(blob.type||'').split(';')[0].toLowerCase();return ({'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/ogg':'ogg','audio/opus':'opus','audio/flac':'flac','audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','application/json':'json'})[type]||fallback}
async function saveFile(blob,name){if(window.showSaveFilePicker){try{const handle=await window.showSaveFilePicker({suggestedName:name});const writable=await handle.createWritable();await writable.write(blob);await writable.close();return true}catch(e){if(e.name==='AbortError')return false}}const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),9000);return true}
function pickFiles(accept,multiple,done){const i=document.createElement('input');i.type='file';i.accept=accept;i.multiple=multiple;i.onchange=()=>done([...i.files]);i.click()}
async function addLocal(files){let n=0;for(const f of files.filter(f=>f.type.startsWith('audio/'))){const base=f.name.replace(/\.[^.]+$/,''),[a,...b]=base.split(' - '),id=`local:${f.name}:${f.size}:${f.lastModified}`;if(lib.local.some(t=>t.id===id))continue;
  try{await tx('files','readwrite',s=>s.put(f,id))}catch{toast('Storage is full');break}lib.local.push({id,source:'local',title:b.join(' - ')||base,artist:b.length?a:'Local file',file:f.name});n++}
 await save();toast(`Added ${n} file${n===1?'':'s'}`);render()}
view.onclick=async e=>{
 const g=e.target.closest('[data-g]');if(g){if(!$('#audiusResults'))return;renderId++;return fill('#audiusResults',()=>audius.trending(g.dataset.g))}
 const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a,row=b.closest('[data-i]'),p=lib.playlists.find(p=>location.hash==='#pl/'+p.id);
 if(row){const {list,pl}=lists[row.dataset.l],i=+row.dataset.i,t=list[i];
  if(a==='play')return playList(list,i);if(a==='like')return P.like(t);if(a==='add')return choose(t);
  if(a==='queue'){lib.queue.push(t);lib.original?.push(t);save();paint();return toast('Added to queue')}
  if(a==='dl'){toast('Starting download');try{const r=await fetch(t.download);if(!r.ok)throw 0;const blob=await r.blob(),ext=fileExtension(blob,'mp3');await saveFile(blob,`${t.artist} - ${t.title}.${ext}`.replace(/[\\/:*?"<>|]/g,'_'))}catch{toast('Download failed. The provider may block browser downloads.')}return}
  if(a==='export'){const f=await tx('files','readonly',s=>s.get(t.id));return f&&saveFile(f,t.file)}
  if(a==='forget'){if(!confirm('Delete this file from Rythm?'))return;await tx('files','readwrite',s=>s.delete(t.id));lib.local=lib.local.filter(x=>x.id!==t.id)}
  if(a==='drop')pl.tracks.splice(i,1);
  if(a==='up'&&i)[pl.tracks[i-1],pl.tracks[i]]=[pl.tracks[i],pl.tracks[i-1]]}
 else if(a==='new'){if(!newList())return}
 else if(a==='import')return pickFiles('audio/*',true,addLocal);
 else if(a==='backup')return saveFile(new Blob([JSON.stringify({likes:lib.likes,playlists:lib.playlists})],{type:'application/json'}),'rythm-backup.json');
 else if(a==='restore')return pickFiles('.json',false,async([f])=>{try{const d=JSON.parse(await f.text());if(!Array.isArray(d.likes)||!Array.isArray(d.playlists))throw 0;lib.likes=d.likes;lib.playlists=d.playlists.map(p=>({id:String(p.id).replace(/\W/g,''),name:String(p.name),tracks:[...p.tracks]}));await save();render();toast('Backup restored')}catch{toast('That is not a Rythm backup')}});
 else if(a==='all'||a==='mix'){if(!p.tracks.length)return;lib.shuffle=a==='mix';return playList(p.tracks,a==='mix'?Math.random()*p.tracks.length|0:0)}
 else if(a==='rename'){const n=prompt('New name',p.name)?.trim();if(n)p.name=n}
 else if(a==='delete'){if(!confirm('Delete this playlist?'))return;lib.playlists=lib.playlists.filter(x=>x!==p)}
 save();render()};
$('#player').onclick=e=>{const p=e.target.closest('[data-p]');if(p)P[p.dataset.p]();if(e.target.id==='art')$('#player').classList.toggle('full')};
$('#queue').onclick=e=>{const q=e.target.closest('[data-q]')?.dataset.q,r=e.target.dataset.r;
 if(q==='clear'){lib.queue=cur()?[cur()]:[];lib.index=0;lib.original=null}else if(q!==undefined){lib.index=+q;return load()}
 else if(r!==undefined){const i=+r,was=i===lib.index;lib.queue.splice(i,1);if(i<lib.index)lib.index--;lib.index=Math.min(lib.index,Math.max(0,lib.queue.length-1));if(was){cur()?load(!audio.paused):audio.removeAttribute('src')}}save();paint()};
$('#seek').oninput=e=>{if(isFinite(audio.duration))audio.currentTime=e.target.value/1000*audio.duration};
$('#vol').oninput=e=>{audio.volume=lib.volume=+e.target.value;save()};
let saved=0;
audio.ontimeupdate=()=>{$('#now').textContent=clock(audio.currentTime);$('#dur').textContent=cur()?.live?'LIVE':clock(audio.duration);$('#seek').value=audio.currentTime/audio.duration*1000||0;lib.pos=audio.currentTime;if(Date.now()-saved>5000){saved=Date.now();save()}};
audio.onplay=audio.onpause=paint;audio.onended=()=>P.next(true);
audio.onerror=()=>audio.getAttribute('src')&&toast(cur()?.live?'This station is not responding. Try another.':'This track could not be played.');
if('mediaSession'in navigator)for(const [k,f] of [['play',P.toggle],['pause',()=>audio.pause()],['nexttrack',()=>P.next()],['previoustrack',P.prev]]){try{navigator.mediaSession.setActionHandler(k,f)}catch{}}
addEventListener('keydown',e=>{if(e.target.matches('input,select'))return;if(e.key==='Enter'&&e.target.matches('[role=button]'))e.target.click();else if(e.code==='Space'&&!e.target.matches('button')){e.preventDefault();P.toggle()}else if(e.shiftKey&&e.key==='ArrowRight')P.next();else if(e.shiftKey&&e.key==='ArrowLeft')P.prev()});
addEventListener('beforeinstallprompt',e=>{e.preventDefault();const b=$('#install');b.hidden=false;b.onclick=()=>{e.prompt();b.hidden=true}});
if('serviceWorker'in navigator){let asked=false;navigator.serviceWorker.register('sw.js').then(reg=>{const offer=()=>{if(reg.waiting&&navigator.serviceWorker.controller){const b=$('#update');b.hidden=false;b.onclick=()=>{asked=true;reg.waiting.postMessage('skip')}}};offer();reg.onupdatefound=()=>reg.installing.addEventListener('statechange',offer)});navigator.serviceWorker.oncontrollerchange=()=>asked&&location.reload()}
addEventListener('hashchange',render);
lib={...lib,...await tx('kv','readonly',s=>s.get('lib')).catch(()=>null)};
audio.volume=$('#vol').value=lib.volume;render();load(false,lib.pos);