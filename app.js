import {audius,jamendo,archiveMusic,stations,appleSearch,musicBrainzSearch} from './providers.js';
import {createAudioEffects} from './audio-effects.js';
import {StreamResolver} from './streaming/stream-resolver.js';
import {createStreamProviders,previewProvider} from './streaming/providers.js';
import {lookupRecording} from './identity/recording-lookup.js';
import {getAppleMusicKit,authorizeAppleMusic,searchAppleMusicTracks,playAppleMusicTrack,pauseAppleMusic,resumeAppleMusic,seekAppleMusic,setAppleMusicVolume,getAppleMusicSnapshot,isAppleMusicPlaying,stopAppleMusic} from './streaming/apple-music.js';
const $=s=>document.querySelector(s), audio=$('#audio'), view=$('#view');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
try { ['rythm.jamendoClientId','rythm.listenbrainzUser','rythm.proxyBaseUrl'].forEach(key=>localStorage.removeItem(key)); } catch {}
const clock=s=>isFinite(s)?`${s/60|0}:${String(s%60|0).padStart(2,'0')}`:'0:00';
const toast=m=>{$('#toast').textContent=m;clearTimeout(toast.t);toast.t=setTimeout(()=>$('#toast').textContent='',3500)};
const dbp=new Promise((ok,no)=>{const r=indexedDB.open('rythm',3);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('kv'))d.createObjectStore('kv');if(!d.objectStoreNames.contains('files'))d.createObjectStore('files');if(!d.objectStoreNames.contains('incomingShares'))d.createObjectStore('incomingShares',{keyPath:'id'});if(!d.objectStoreNames.contains('lookups'))d.createObjectStore('lookups')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(store,mode,fn)=>{const db=await dbp;return new Promise((ok,no)=>{const t=db.transaction(store,mode),q=fn(t.objectStore(store));t.oncomplete=()=>ok(q.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error||new Error('Storage transaction aborted'))})};
let lib={likes:[],recent:[],local:[],playlists:[],queue:[],index:0,pos:0,volume:1,shuffle:false,repeat:'off',original:null};
const isTransientTrack=t=>!!(t&&(t.isEphemeral===true||t.source==='apple-musickit'||t.source==='soundcloud'));
function persistentLibrarySnapshot(){
 const keep=list=>(Array.isArray(list)?list:[]).filter(track=>!isTransientTrack(track));
 const queue=[];let index=0;
 for(let i=0;i<(lib.queue||[]).length;i++){if(!isTransientTrack(lib.queue[i])){if(i<lib.index)index++;queue.push(lib.queue[i])}else if(i<=lib.index)index=queue.length}
 return {...lib,likes:keep(lib.likes),recent:keep(lib.recent),queue,index:queue.length?Math.min(index,queue.length-1):0,original:Array.isArray(lib.original)?keep(lib.original):null,playlists:(lib.playlists||[]).map(p=>({...p,tracks:keep(p.tracks)}))};
}
const save=()=>tx('kv','readwrite',s=>s.put(persistentLibrarySnapshot(),'lib')).catch(()=>toast('Could not save. Storage may be full.'));
const cur=()=>lib.queue[lib.index];
let blobUrl, lists=[], loadId=0;
const soundEffects=createAudioEffects(audio,toast);
const streamResolver=new StreamResolver({
 identityLookup:(query,options={})=>lookupRecording(query,{
  getCache:key=>tx('lookups','readonly',s=>s.get(key)),
  setCache:(key,value)=>tx('lookups','readwrite',s=>s.put(value,key)),
  signal:options.signal
 }),
 providers:createStreamProviders(),
 previewProvider,
 onReject:entry=>console.debug('[Rythm resolver] rejected',entry.providerId,entry.reason,entry.candidate?.track?.title||'')
});
const hasRythmPlayback=t=>!!(t&&(t.source==='apple-musickit'||t.source==='local'||/^https?:\/\//i.test(t.url||'')||(Array.isArray(t.streamCandidates)&&t.streamCandidates.some(item=>/^https?:\/\//i.test(item.streamUrl||'')))));
let activeCandidateIndex=0,activeTrackId='';
let activeAppleTrackId='',appleMuted=false,appleProgressTimer=null,appleWasPlaying=false,appleLastPosition=0,appleEndHandledId='',hlsController=null,hlsLibraryPromise=null;
function stopAppleProgressTimer(){if(appleProgressTimer){clearInterval(appleProgressTimer);appleProgressTimer=null}}
function syncAppleProgress(){
 if(cur()?.source!=='apple-musickit'){stopAppleProgressTimer();return}
 const state=getAppleMusicSnapshot(),time=state.currentTime,duration=state.duration;
 if(appleWasPlaying&&!state.isPlaying&&duration>0&&appleLastPosition>=duration-1.4&&appleEndHandledId!==cur()?.id){
  appleEndHandledId=cur()?.id||'';appleWasPlaying=false;appleLastPosition=0;P.next(true);return;
 }
 appleWasPlaying=state.isPlaying;appleLastPosition=time;
 lib.pos=time;$('#now').textContent=$('#npNow').textContent=clock(time);$('#dur').textContent=$('#npDur').textContent=clock(duration);
 $('#seek').value=$('#npSeek').value=duration?Math.max(0,Math.min(1000,time/duration*1000)):0;
 if('mediaSession'in navigator)try{navigator.mediaSession.playbackState=state.isPlaying?'playing':'paused'}catch{}
 paint();
}
function startAppleProgressTimer(){stopAppleProgressTimer();syncAppleProgress();appleProgressTimer=setInterval(syncAppleProgress,500)}
function destroyHls(){if(hlsController){try{hlsController.destroy()}catch{}hlsController=null}}
async function ensureHlsLibrary(){
 if(window.Hls)return window.Hls;
 if(!hlsLibraryPromise)hlsLibraryPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';script.async=true;
  script.onload=()=>window.Hls?resolve(window.Hls):reject(new Error('HLS playback library did not initialise.'));
  script.onerror=()=>{hlsLibraryPromise=null;reject(new Error('Could not load the HLS playback engine.'))};
  document.head.append(script);
 });
 return hlsLibraryPromise;
}
async function attachHlsStream(src,play,at,id){
 if(audio.canPlayType('application/vnd.apple.mpegurl')){
  audio.src=src;audio.load();if(at)audio.addEventListener('loadedmetadata',()=>{if(id===loadId)audio.currentTime=at},{once:true});if(play)await audio.play();return;
 }
 const Hls=await ensureHlsLibrary();if(id!==loadId)return;if(!Hls.isSupported())throw new Error('This browser cannot play this HLS stream.');
 const controller=new Hls({enableWorker:true,lowLatencyMode:false});hlsController=controller;controller.attachMedia(audio);
 controller.on(Hls.Events.MEDIA_ATTACHED,()=>{if(id===loadId)controller.loadSource(src)});
 controller.on(Hls.Events.MANIFEST_PARSED,()=>{if(id===loadId){if(at)audio.currentTime=at;if(play)audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'))}});
 controller.on(Hls.Events.ERROR,(_event,data)=>{if(data?.fatal&&id===loadId){destroyHls();audio.dispatchEvent(new Event('error'))}});
}

async function load(play=true,at=0,candidateIndex=0){
 const t=cur(), id=++loadId; if(!t)return;
 document.body.classList.remove('youtube-active','embedded-active');
 if(t.source==='apple-musickit'){
  destroyHls();stopAppleProgressTimer();audio.pause();audio.removeAttribute('src');audio.load();activeAppleTrackId=t.id;appleWasPlaying=false;appleLastPosition=0;appleEndHandledId='';lib.pos=0;
  try{
   if(play){await playAppleMusicTrack(t,{proxyBaseUrl:String(window.RYTHM_CONFIG?.PROXY_BASE_URL||''),storefront:'ug'});if(id!==loadId)return;startAppleProgressTimer();}
  }catch(error){if(id!==loadId)return;activeAppleTrackId='';toast('Apple Music needs browser authorization and an eligible Apple Music subscription. '+String(error?.message||'').slice(0,140));paint();return;}
  if('mediaSession'in navigator&&typeof MediaMetadata!=='undefined')try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:t.album||'',artwork:t.art?[{src:t.art}]:[]});navigator.mediaSession.playbackState=play?'playing':'paused'}catch{}
  expandPlayer();paint();save();return;
 }
 stopAppleProgressTimer();if(activeAppleTrackId){activeAppleTrackId='';stopAppleMusic().catch(()=>{})}destroyHls();
 if(!hasRythmPlayback(t)){
  audio.pause();audio.removeAttribute('src');
  return toast('No playable audio source is attached to this result.');
 }
 if(play&&t.source!=='local'&&!navigator.onLine)return toast('You are offline. Only local music can play.');
 let src=t.url;
 if(t.source==='local'){
  const f=await tx('files','readonly',s=>s.get(t.id));if(id!==loadId)return;
  if(!f){audio.pause();audio.removeAttribute('src');return toast('That file is no longer stored here')}
  if(blobUrl)URL.revokeObjectURL(blobUrl);src=blobUrl=URL.createObjectURL(f);
 }else if(Array.isArray(t.streamCandidates)&&t.streamCandidates.length){
  const candidates=t.streamCandidates.filter(item=>item.streamUrl);
  if(!candidates.length)return toast('No playable stream URL was returned.');
  candidateIndex=Math.max(0,Math.min(candidateIndex,candidates.length-1));
  const candidate=candidates[candidateIndex];
  src=candidate.streamUrl;activeCandidateIndex=candidateIndex;activeTrackId=t.id;
  t.activeSource=candidate.providerId;t.url=src;t.isHls=candidate.isHls===true;t.isEphemeral=candidate.isEphemeral===true;
  t.activeAttribution=candidate.attribution||candidate.providerId;
 }
 if(!src){audio.pause();audio.removeAttribute('src');return toast('This result does not contain a direct audio stream.')}
 lib.pos=at;
 try{if(t.isHls)await attachHlsStream(src,play,at,id);else{audio.src=src;audio.load();if(at&&!t.live)audio.addEventListener('loadedmetadata',()=>{if(id===loadId)audio.currentTime=at},{once:true});if(play)audio.play().catch(()=>toast('Playback could not start. Trying another available stream.'))}}
 catch(error){if(id===loadId)toast(error?.message||'This stream could not be attached to the Rythm player.')}
 if(play&&!isTransientTrack(t))lib.recent=[t,...lib.recent.filter(x=>x.id!==t.id)].slice(0,50);
 if('mediaSession'in navigator&&typeof MediaMetadata!=='undefined'){
  try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:t.album||'',artwork:t.art?[{src:t.art}]:[]});navigator.mediaSession.playbackState=play?'playing':'paused'}catch{}
 }
 paint();save()
}
function mix(){const rest=lib.queue.splice(lib.index+1);for(let i=rest.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[rest[i],rest[j]]=[rest[j],rest[i]]}lib.queue.push(...rest)}
function playList(list,i=0){lib.queue=[...list];lib.index=i;if(lib.shuffle){lib.original=[...list];mix()}load()}
const P={
 toggle(){
  if(!cur())return;
  if(cur().source==='apple-musickit'){
   if(isAppleMusicPlaying())return pauseAppleMusic().catch(()=>toast('Apple Music pause failed.'));
   if(activeAppleTrackId===cur().id)return resumeAppleMusic().then(syncAppleProgress).catch(()=>load(true,0));
   return load(true,0);
  }
  if(!hasRythmPlayback(cur()))return toast('No direct audio stream is attached to this item.');
  if(!audio.paused)return audio.pause();
  if(!audio.src||cur().live)return load(true,lib.pos,cur().activeCandidateIndex||0);
  audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'));
 },
 next(auto){
  if(auto===true&&lib.repeat==='one'){if(cur()?.source==='apple-musickit')return seekAppleMusic(0).then(()=>resumeAppleMusic()).catch(()=>toast('Could not restart this Apple Music track.'));audio.currentTime=0;return audio.play()}
  if(lib.index<lib.queue.length-1)lib.index++;else if(lib.repeat==='all')lib.index=0;else return;load();
 },
 prev(){
  if(!cur())return;
  if(cur().source==='apple-musickit'){if(getAppleMusicSnapshot().currentTime>3)return seekAppleMusic(0).catch(()=>toast('Could not seek this Apple Music track.'))}
  else if(audio.currentTime>3&&!cur().live)return audio.currentTime=0;
  lib.index=lib.index?lib.index-1:lib.queue.length-1;load();
 },
 shuffle(){if(!cur())return toast('Play something first');lib.shuffle=!lib.shuffle;if(lib.shuffle){lib.original=[...lib.queue];mix()}else if(lib.original){const id=cur().id;lib.queue=lib.original;lib.index=Math.max(0,lib.queue.findIndex(t=>t.id===id))}paint();save()},
 repeat(){lib.repeat={off:'all',all:'one',one:'off'}[lib.repeat];paint();save()},
 mute(){if(cur()?.source==='apple-musickit'){appleMuted=!appleMuted;setAppleMusicVolume(appleMuted?0:lib.volume);paint();return}audio.muted=!audio.muted;paint()},
 like(t=cur()){if(!t)return;if(isTransientTrack(t))return toast('Apple Music and SoundCloud catalogue tracks are session-only in Rythm.');const i=lib.likes.findIndex(x=>x.id===t.id);i<0?lib.likes.unshift(t):lib.likes.splice(i,1);save();paint();toast(i<0?'Added to Liked songs':'Removed from Liked songs')},
 queue(){const panel=$('#queue');panel.hidden=!panel.hidden;panel.setAttribute('aria-hidden',String(panel.hidden));if(!panel.hidden)$('#queueItems').focus();paint()},
 equalizer(){if(cur()?.source==='apple-musickit')return toast('Apple Music protects its audio stream from external equalizer processing.');$('#eqDialog').showModal();soundEffects.refresh()}
};
function expandPlayer(){if(!cur())return toast('Choose a track first');$('#miniPlayer').hidden=true;$('#nowPlaying').hidden=false;$('.np-scroll').scrollTop=0}
function minimisePlayer(){$('#nowPlaying').hidden=true;$('#miniPlayer').hidden=false}
function paint(){
 const t=cur();
 if(t){
  $('#meta').innerHTML='<strong>'+esc(t.title)+'</strong><span>'+(t.live?'● LIVE, ':'')+esc(t.artist)+'</span>';
  $('#art').style.backgroundImage=t.art?'url("'+encodeURI(t.art)+'")':'';
  $('#npArt').style.backgroundImage=t.art?'url("'+encodeURI(t.art)+'")':'';
  $('#npTitle').textContent=t.title||'Unknown title';
  $('#npArtist').textContent=[t.artist,t.album].filter(Boolean).join(' · ')||'Unknown artist';
  const providerCredit=$('#npProviderCredit');
  if(providerCredit){
   if(t.source==='soundcloud'&&t.page){
    providerCredit.hidden=false;providerCredit.href=t.page;
    providerCredit.innerHTML='<img src="'+esc(t.providerLogo||'')+'" alt="SoundCloud"><span>Uploaded by '+esc(t.uploader||t.artist)+' · Original track</span>';
   }else{providerCredit.hidden=true;providerCredit.removeAttribute('href');providerCredit.replaceChildren()}
  }
  $('#npSource').textContent='RYTHM PLAYER';
  $('#seek').disabled=!!t.live;$('#npSeek').disabled=!!t.live;
 }else{
  $('#npTitle').textContent='Nothing playing';$('#npArtist').textContent='Choose a song to get started';
  $('#npSource').textContent='RYTHM PLAYER';$('#npArt').style.backgroundImage='';
 }
 const playing=t?.source==='apple-musickit'?(isAppleMusicPlaying()?'Ⅱ':'▶'):(audio.paused?'▶':'Ⅱ');$('#pp').textContent=playing;$('#npPlay').textContent=playing;
 document.querySelectorAll('[data-p=shuffle]').forEach(b=>b.classList.toggle('on',lib.shuffle));
 document.querySelectorAll('[data-p=repeat]').forEach(b=>{b.textContent=lib.repeat==='off'?'↻':lib.repeat==='one'?'↻¹':'↻∞';b.classList.toggle('on',lib.repeat!=='off')});
 document.querySelectorAll('[data-p=mute]').forEach(b=>b.classList.toggle('on',t?.source==='apple-musickit'?appleMuted:audio.muted));
 document.querySelectorAll('[data-p=like]').forEach(b=>{const liked=lib.likes.some(x=>x.id===t?.id);b.textContent=b.closest('.np-tools')?(liked?'♥ Like':'♡ Like'):(liked?'♥':'♡');b.classList.toggle('on',liked)});
 document.querySelectorAll('[data-id]').forEach(e=>e.classList.toggle('on',e.dataset.id===t?.id));
 if(!$('#queue').hidden)$('#queueItems').innerHTML='<button class="queue-clear" data-q="clear">Clear upcoming</button>'+lib.queue.map((x,i)=>'<div class="row queue-row '+(i===lib.index?'on':'')+'"><div data-q="'+i+'" role="button" tabindex="0"><strong>'+esc(x.title)+'</strong><span>'+esc(x.artist)+'</span><small class="queue-source">'+'Rythm'+'</small></div><button data-r="'+i+'" aria-label="Remove '+esc(x.title)+' from queue">×</button></div>').join('');
}
function rows(list,pl){
 const l=lists.push({list,pl})-1;
 return list.length?list.map((t,i)=>{
  const canPlay=hasRythmPlayback(t);
  const action=canPlay?'play':t.source==='listenbrainz'?'resolve':'find-full';
  const badge=t.requiresAccount
   ? '<span class="result-badge unavailable">Account-dependent player</span>'
   : t.versionType
    ? '<span class="result-badge preview">'+esc(t.versionType)+'</span>'
    : t.isPreview
     ? '<span class="result-badge preview">Preview · 30 sec</span>'
     : canPlay?'<span class="result-badge full">Play in Rythm</span>':'<span class="result-badge unavailable">Unavailable</span>';
  const transient=isTransientTrack(t);
  const actions=canPlay?(transient?'<button data-a="queue">Queue</button>':'<button data-a="like" aria-label="Like track">♥</button><button data-a="queue">Queue</button><button data-a="add">Add</button>'):'';
  const creditParts=[t.attribution,t.license].filter(Boolean);
  const details=creditParts.length?'<details class="result-details"><summary>Track details</summary><p>'+esc(creditParts.join(' · '))+'</p></details>':'';
  const soundCloudCredit=t.source==='soundcloud'&&t.page?'<a class="soundcloud-attribution" href="'+esc(t.page)+'" target="_blank" rel="noopener noreferrer"><img src="'+esc(t.providerLogo||'')+'" alt="SoundCloud"><span>Original track on SoundCloud</span></a>':'';
  const appleCredit=t.source==='apple-musickit'?'<span class="result-badge">Apple Music · subscriber playback</span>':'';
  return '<div class="row music-result" data-id="'+esc(t.id)+'" data-l="'+l+'" data-i="'+i+'">'+(t.art?'<img src="'+esc(t.art)+'" alt="" loading="lazy">':'<div class="cover-fallback" aria-hidden="true">♫</div>')+'<div class="music-result-main" data-a="'+action+'" role="button" tabindex="0"><strong>'+esc(t.title)+'</strong><span>'+esc(t.artist)+(t.album?' · '+esc(t.album):'')+(t.duration?' · '+clock(t.duration):'')+'</span></div>'+badge+actions+(t.download&&!transient?'<button data-a="dl">Download</button>':t.source==='local'?'<button data-a="edit">Edit info</button><button data-a="export">Export</button><button data-a="forget">Delete</button>':'')+(pl?'<button data-a="up" aria-label="Move up">↑</button><button data-a="drop">Remove</button>':'')+details+soundCloudCredit+appleCredit+'</div>';
 }).join(''):'<p class="note">No playable tracks found.</p>';
}
async function searchEverywhere(query){
 const result=await streamResolver.search(query);
 return {canonical:result.canonical,tracks:result.tracks||[],variants:result.variants||[],previews:result.previews||[],status:result.status||[]};
}
let renderId=0;
async function fill(sel,fn){const id=renderId,el=$(sel);el.innerHTML='<p class="note">Loading…</p>';try{const data=await fn();if(id===renderId){el.innerHTML=rows(data);paint()}}catch(e){if(id===renderId)el.innerHTML=`<p class="note">${esc(navigator.onLine?e.message:'You are offline')}. Try again shortly.</p>`}}
function render(){
 renderId++;lists=[];const [page,arg]=(location.hash.slice(1)||'home').split('/');
 const sharedMusicApi=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('on',a.hash==='#'+page));
 if(page==='shared'){view.innerHTML='<section class="share-import"><p class="eyebrow">SHARED WITH RYTHM</p><h1>Your audio is ready to import</h1><p class="home-copy">Shared audio files are saved locally on this device and are never uploaded.</p><button data-share-import>Import shared audio</button> <a href="#library">Open library</a><p id="shareStatus" class="note">If WhatsApp shared only a link or text, the original audio may not be included.</p></section>';tx('incomingShares','readonly',s=>s.getAll()).then(a=>{const el=$('#shareStatus');if(el&&a.length)el.textContent=a.map(x=>x.title||x.text||x.url||'Shared audio').join(' · ')})}else if(page==='search'){
  view.innerHTML='<h1>Search music</h1><p class="note">Search a song by title or artist. Rythm plays direct audio sources in its own player and keeps remixes, covers and alternate edits separate.</p><form class="bar"><input name="q" placeholder="Song title or artist" autocomplete="off" required><button>Search music</button></form><div id="res"></div>';
  view.querySelector('form').onsubmit=async e=>{
   e.preventDefault();
   const query=e.target.q.value.trim();if(!query)return;
   const id=++renderId;lists=[];
   let searchQuery=query;
   try{
    const submittedUrl=new URL(query);
    const host=submittedUrl.hostname.toLowerCase().replace(/^www\./,'');
    if(host==='soundcloud.com'){
     const parts=submittedUrl.pathname.split('/').filter(Boolean);
     if(parts.length===2){
      const humanize=value=>value.replace(/[-_]+/g,' ').replace(/\s+/g,' ').trim();
      searchQuery=humanize(parts[1])+' '+humanize(parts[0]);
     }else{
      $('#res').innerHTML='<p class="note">That is an artist profile, not a specific recording. Search with the song title and artist name. Rythm will only show versions it can play directly in its own player.</p>';
      return;
     }
    }else{
     $('#res').innerHTML='<p class="note">Rythm does not play third-party embedded video or music links. Search using the song title and artist instead.</p>';
     return;
    }
   }catch{}
   $('#res').innerHTML='<p class="note">Searching direct-audio catalogues…</p>';
   let result;
   try{result=await searchEverywhere(searchQuery)}catch(error){if(id===renderId)$('#res').innerHTML='<p class="note">'+esc(error?.message||'Search failed. Try again.')+'</p>';return}
   if(id!==renderId)return;
   const exactTracks=(result.tracks||[]).filter(hasRythmPlayback);
   const versions=(result.variants||[]).filter(hasRythmPlayback);
   const previews=(result.previews||[]).filter(hasRythmPlayback);
   const fullMarkup=exactTracks.length
    ? '<section class="full-results"><h2>Full-length options</h2>'+rows(exactTracks)+'</section>'
    : '';
   const versionMarkup=versions.length
    ? '<section class="version-results"><h2>Other versions & edits</h2><p class="note">These are playable remixes, covers, live performances, acoustic takes or alternate edits—not necessarily the original studio master.</p>'+rows(versions)+'</section>'
    : '';
   const previewMarkup=previews.length
    ? '<section class="preview-results"><h2>Short previews</h2><p class="note">These are short samples, not complete songs.</p>'+rows(previews)+'</section>'
    : '';
   const emptyMarkup=!fullMarkup&&!versionMarkup&&!previewMarkup
    ? '<p class="note">No direct-play source matched this recording in the connected catalogues. Try a different title spelling or search for an alternate version.</p>'
    : '';
   $('#res').innerHTML=fullMarkup+versionMarkup+previewMarkup+emptyMarkup+'<section id="appleMusicSearch" class="account-players"><h2>Apple Music catalogue</h2><p class="note">Loading catalogue results…</p></section>';
   paint();
   try{
    const appleTracks=await searchAppleMusicTracks(searchQuery,{proxyBaseUrl:sharedMusicApi,storefront:'ug'});
    if(id!==renderId)return;
    const target=$('#appleMusicSearch');
    if(target)target.innerHTML=appleTracks.length
      ? '<h2>Apple Music catalogue</h2><p class="note">Full-song playback requires an Apple Music subscription and a one-time browser sign-in. No Apple device is needed.</p>'+rows(appleTracks)
      : '<h2>Apple Music catalogue</h2><p class="note">No matching Apple Music songs were returned.</p>';
    paint();
   }catch(error){
    if(id!==renderId)return;
    const target=$('#appleMusicSearch');
    if(target)target.innerHTML='<h2>Apple Music catalogue</h2><p class="note">Not connected yet. Open Providers to finish the MusicKit setup.</p>';
   }

  };
 }
 else if(page==='radio'){view.innerHTML=`<h1>Live radio</h1><form class="bar"><input name="name" placeholder="Station name"><input name="tag" placeholder="Genre or tag"><select name="country" aria-label="Country"><option value="">All countries</option>${['UG','KE','TZ','RW','NG','GH','ZA','US','GB','FR','DE','BR','IN','JP'].map(c=>`<option value="${c}">${new Intl.DisplayNames('en',{type:'region'}).of(c)}</option>`).join('')}</select><button>Find stations</button></form><div id="res"></div>`;
  const f=view.querySelector('form'),go=()=>fill('#res',()=>stations(Object.fromEntries(new FormData(f))));f.onsubmit=e=>{e.preventDefault();renderId++;lists=[];go()};go()}
 else if(page==='settings'){
  const sharedProxy=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
  view.innerHTML=`<h1>Rythm music network</h1>
   <p class="note">Rythm uses one player interface. Apple Music can be connected in a desktop or mobile browser; no Apple hardware is required.</p>
   <section class="settings-card"><h2>Apple Music on the web</h2><p id="appleMusicStatus" class="provider-status">Checking the private MusicKit connection…</p><p>Full-length playback requires an active Apple Music subscription and a one-time sign-in in this browser. You do not need an iPhone, iPad or Mac. Apple Developer enrollment is available on the web, but needs an Apple Account with two-factor authentication and a paid membership (99 USD per year, or local pricing where available).</p><button type="button" data-apple-connect disabled>Connect Apple Music</button><p><a href="https://developer.apple.com/help/account/membership/program-enrollment/" target="_blank" rel="noopener">Enroll on the Apple Developer website ↗</a></p><p class="note">The shared Worker requires three private secrets: APPLE_MUSICKIT_KEY_ID, APPLE_MUSICKIT_TEAM_ID and APPLE_MUSICKIT_PRIVATE_KEY_P8. Never put the .p8 private key in GitHub or this chat.</p></section>
   <section class="settings-card"><h2>Native audio catalogues</h2><p><strong>Audius</strong> — direct artist-uploaded audio streams.</p><p><strong>Jamendo</strong> — full tracks under Creative Commons licences, through Rythm's shared private API connection.</p><p><strong>Internet Archive</strong> — public-domain and approved Creative Commons recordings with a known runtime.</p><p><strong>Openverse</strong> — openly licensed audio search.</p><p><strong>Wikimedia Commons</strong> — freely licensed audio with creator and licence details.</p><p><strong>Apple Music</strong> — catalogue search and subscriber playback through MusicKit in Rythm's player.</p></section>
   <section class="settings-card"><h2>SoundCloud custom-player access</h2><p id="soundcloudStatus" class="provider-status">Checking the SoundCloud approval gate…</p><p>Rythm's connector is prepared for SoundCloud AAC HLS streams, but remains locked until SoundCloud gives written permission for this multi-catalogue on-demand use. API credentials alone do not grant this permission. Current SoundCloud API registration requires an Artist Pro subscription, so request written approval for Rythm's exact use case before paying for Artist Pro. SoundCloud tracks stay session-only in Rythm and are not downloaded or cached for offline playback.</p><p><a href="https://developers.soundcloud.com/docs/api/register-app" target="_blank" rel="noopener">SoundCloud API registration requirements ↗</a> · <a href="https://soundcloud.com/you/apps" target="_blank" rel="noopener">Manage SoundCloud apps ↗</a></p><button type="button" data-copy-soundcloud-request>Copy SoundCloud approval request</button><p class="note">After written approval, add SOUNDCLOUD_CLIENT_ID, SOUNDCLOUD_CLIENT_SECRET, SOUNDCLOUD_MULTI_CATALOGUE_APPROVED=true and SOUNDCLOUD_MULTI_CATALOGUE_LICENSE_REFERENCE to Cloudflare Worker secrets.</p></section>
   <section class="settings-card"><h2>Recording identity</h2><p><strong>MusicBrainz</strong> helps identify exact recordings and releases. <strong>ListenBrainz</strong> may contribute recording metadata. Neither service supplies audio streams.</p><p>Search separates exact recordings from playable remixes, covers, live takes, acoustic versions and slowed or sped-up edits.</p></section>
   <section class="settings-card"><h2>Shared provider connection</h2><p id="sharedMusicStatus" class="provider-status">${sharedProxy?'Checking Rythm shared services…':'The shared music service has not been connected yet. Direct catalogue searches remain available.'}</p><p>The shared connection supplies Jamendo search, MusicBrainz identity metadata, Apple MusicKit developer tokens and (after written approval) SoundCloud API access. Secrets remain on the Cloudflare Worker.</p><p><a href="https://github.com/shawnpita/rythm/blob/main/workers/README.md" target="_blank" rel="noopener">Open the one-time setup guide ↗</a></p></section>`;
  if(sharedProxy){
   getAppleMusicKit({proxyBaseUrl:sharedProxy,storefront:'ug'}).then(()=>{
    const target=$('#appleMusicStatus');if(target)target.textContent='MusicKit is ready. Connect your Apple Music account to enable full songs.';
    const connect=$('[data-apple-connect]');if(connect)connect.disabled=false;
   }).catch(error=>{
    const target=$('#appleMusicStatus');if(target)target.textContent=error?.message||'Apple MusicKit is not configured on the shared service yet.';
    const connect=$('[data-apple-connect]');if(connect)connect.disabled=true;
   });
   fetch(sharedProxy+'/soundcloud/status',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(status=>{
    const target=$('#soundcloudStatus');if(!target||!status)return;
    target.textContent=status.ready?'SoundCloud is approved and configured. Playable search results can be included.':status.approved?'Approval is recorded; add the SoundCloud API credentials to finish setup.':'Awaiting explicit written permission from SoundCloud. The connector remains locked.';
   }).catch(error=>{
    const target=$('#soundcloudStatus');if(target)target.textContent='Could not check SoundCloud status: '+error.message;
   });
   fetch(sharedProxy+'/health').then(response=>{if(!response.ok)throw new Error('Shared service returned '+response.status);return response.json()}).then(status=>{
    const parts=['MusicBrainz: '+(status.musicbrainz?'ready':'unavailable'),'Jamendo: '+(status.jamendo?'connected':'awaiting shared Client ID'),'Apple MusicKit: '+(status.apple_musickit?'configured':'developer key required'),'SoundCloud: '+(status.soundcloud_approved?'approved':'waiting for approval')];
    const target=$('#sharedMusicStatus');if(target)target.textContent=parts.join(' · ');
   }).catch(error=>{const target=$('#sharedMusicStatus');if(target)target.textContent='Could not reach the shared Rythm service. '+error.message});
  }
 }
 else if(page==='library'){view.innerHTML=`<h1>Your library</h1><div class="bar"><button data-a="new">New playlist</button><label><button data-a="import">Add music files</button></label><button data-a="backup">Export backup</button><button data-a="restore">Restore backup</button></div><div class="bar">${lib.playlists.map(p=>`<a href="#pl/${p.id}"><button>${esc(p.name)} (${p.tracks.length})</button></a>`).join('')}</div><h2>Liked songs and stations</h2>${rows(lib.likes)}<h2>Local music</h2>${rows(lib.local)}<h2>Recently played</h2>${rows(lib.recent)}`}
 else if(page==='pl'){const p=lib.playlists.find(p=>p.id===arg);if(!p)return location.hash='library';
  view.innerHTML=`<h1>${esc(p.name)}</h1><p class="note">${p.tracks.length} tracks, ${clock(p.tracks.reduce((n,t)=>n+(t.duration||0),0))}</p><div class="bar"><button data-a="all">Play all</button><button data-a="mix">Shuffle play</button><button data-a="rename">Rename</button><button data-a="delete">Delete playlist</button></div>${rows(p.tracks,p)}`}
 else{view.innerHTML=`<section class="home-intro"><div><p class="eyebrow">YOUR SOUND, YOUR WAY</p><h1>What are we listening to?</h1><p class="home-copy">Find a new favourite, return to a familiar mood, or let the next track surprise you.</p><div class="bar"><button data-nav="search">Explore all music</button><button data-nav="radio">Play live radio</button></div></div><div class="home-feature"><span class="eyebrow">START HERE</span><h2>Something for the moment.</h2><p>Discover independent music and recordings you can actually play.</p><button data-nav="search">Find your sound ↗</button></div></section><section class="mood-row"><h2>Pick a mood</h2><div class="mood-grid">${[['Dreamy','Chill'],['Late night','R&B/Soul'],['High energy','Electronic'],['Feel good','Pop'],['Focus','Lo-Fi'],['Guitars','Rock']].map(([n,g])=>`<button data-mood="${g}">${n}<span>${g}</span></button>`).join('')}</div></section>${lib.recent.length?'<h2>Pick up where you left off</h2>'+rows(lib.recent.slice(0,6)):''}<section class="home-shelf"><div class="shelf-heading"><h2>Trending on Audius</h2><a href="#search">Find more</a></div><div id="audiusResults"></div></section>${sharedMusicApi?'<section class="home-shelf"><div class="shelf-heading"><h2>Popular on Jamendo this week</h2><a href="#settings">Provider status</a></div><div id="jamendoResults"></div></section>':''}<section class="home-shelf"><div class="shelf-heading"><h2>Open-licensed archive picks</h2><a href="#search">Search all catalogues</a></div><div id="archiveResults"></div></section>`;view.querySelectorAll('[data-mood]').forEach(b=>b.onclick=()=>{location.hash='search';setTimeout(()=>{const input=view.querySelector('input[name=q]');if(input){input.value=b.dataset.mood;view.querySelector('form')?.requestSubmit()}},0)});fill('#audiusResults',()=>audius.trending());if(sharedMusicApi)fill('#jamendoResults',()=>jamendo.popular());fill('#archiveResults',()=>archiveMusic.popular())}
 view.insertAdjacentHTML('beforeend','<div class="app-credit" role="contentinfo"><span>From <strong>SP-Flow</strong></span><span>Designed by <strong>shawnpita</strong></span></div>');
 paint()}
function newList(){const name=prompt('Playlist name')?.trim();if(!name)return;const p={id:Date.now().toString(36),name,tracks:[]};lib.playlists.push(p);save();return p}
function choose(t){if(isTransientTrack(t))return toast('Apple Music and SoundCloud catalogue items are session-only in Rythm.');const d=$('#pick');d.innerHTML='<b>Add to playlist</b>'+lib.playlists.map(p=>`<button value="${p.id}">${esc(p.name)}</button>`).join('')+'<button value="new">New playlist</button><button value="">Cancel</button>';
 d.onclick=e=>{const v=e.target.closest('button')?.value;if(v===undefined)return;d.close();const p=v==='new'?newList():lib.playlists.find(p=>p.id===v);if(!p)return;if(p.tracks.some(x=>x.id===t.id))return toast('Already in that playlist');p.tracks.push(t);save();toast('Added to '+p.name)};d.showModal()}
function fileExtension(blob,fallback='bin'){const type=(blob.type||'').split(';')[0].toLowerCase();return ({'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/ogg':'ogg','audio/opus':'opus','audio/flac':'flac','audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','application/json':'json'})[type]||fallback}
async function saveFile(blob,name){if(window.showSaveFilePicker){try{const handle=await window.showSaveFilePicker({suggestedName:name});const writable=await handle.createWritable();await writable.write(blob);await writable.close();return true}catch(e){if(e.name==='AbortError')return false}}const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),9000);return true}
function pickFiles(accept,multiple,done){const i=document.createElement('input');i.type='file';i.accept=accept;i.multiple=multiple;i.onchange=()=>done([...i.files]);i.click()}
async function addLocal(files){let n=0;for(const f of files.filter(f=>f.type.startsWith('audio/'))){const base=f.name.replace(/\.[^.]+$/,''),[a,...b]=base.split(' - '),id=`local:${f.name}:${f.size}:${f.lastModified}`;if(lib.local.some(t=>t.id===id))continue;
  try{await tx('files','readwrite',s=>s.put(f,id))}catch{toast('Storage is full');break}lib.local.push({id,source:'local',title:b.join(' - ')||base,artist:b.length?a:'Local file',file:f.name});n++}
 await save();toast(`Added ${n} file${n===1?'':'s'}`);render()}
function editLocalTrack(t){
 const original=lib.local.find(x=>x.id===t.id);if(!original)return;
 const title=prompt('Song title',original.title||'');if(title===null)return;
 const artist=prompt('Artist',original.artist||'');if(artist===null)return;
 const album=prompt('Album',original.album||'');if(album===null)return;
 const art=prompt('Artwork image URL (leave blank for fallback)',original.art||'');if(art===null)return;
 Object.assign(original,{title:title.trim()||original.title,artist:artist.trim()||'Unknown artist',album:album.trim(),art:art.trim()});
 const sync=a=>a.forEach(x=>{if(x.id===t.id)Object.assign(x,original)});
 sync(lib.likes);sync(lib.recent);sync(lib.queue);lib.playlists.forEach(p=>sync(p.tracks));
 save();render();toast('Local track details updated');
}
async function importShared(){
 const pending=await tx('incomingShares','readonly',s=>s.getAll()).catch(()=>[]);
 if(!pending.length){toast('No shared audio files waiting');return}
 let count=0;
 for(const item of pending){
  for(const f of (item.files||[]).filter(x=>x.blob&&String(x.type||'').startsWith('audio/'))){
   await addLocal([new File([f.blob],f.name||'Shared audio',{type:f.type||'audio/mpeg',lastModified:Date.now()})]);count++;
  }
  await tx('incomingShares','readwrite',s=>s.delete(item.id));
 }
 toast(count?('Imported '+count+' shared audio file'+(count===1?'':'s')):'No audio file was included in that share');
 location.hash='library';
}

view.onclick=async e=>{
 const appleConnect=e.target.closest('[data-apple-connect]');
 if(appleConnect){
  appleConnect.disabled=true;
  const status=$('#appleMusicStatus');
  try{
   await authorizeAppleMusic({proxyBaseUrl:String(window.RYTHM_CONFIG?.PROXY_BASE_URL||''),storefront:'ug'});
   if(status)status.textContent='Apple Music is connected in this browser. Full-length playback requires an active subscription.';
   toast('Apple Music connected.');
  }catch(error){
   if(status)status.textContent=error?.message||'Apple Music connection failed.';
   toast(error?.message||'Could not connect Apple Music.');
  }finally{appleConnect.disabled=false}
  return;
 }
 const copyRequest=e.target.closest('[data-copy-soundcloud-request]');
 if(copyRequest){
  const requestText='Rythm is a browser-based music player. I am requesting explicit written permission under the SoundCloud API Terms to search and stream public tracks from multiple creators inside Rythm’s custom AAC HLS player alongside other separately licensed catalogues. Rythm will only use API results marked playable, respect uploader and territorial restrictions, not download or persistently cache SoundCloud content, and display creator credit, SoundCloud branding and a visible original-track permalink. Please confirm in writing whether this specific multi-catalogue on-demand use is licensed and provide the applicable API access and attribution requirements.';
  try{await navigator.clipboard.writeText(requestText);toast('SoundCloud approval request copied.')}catch{toast('Clipboard access is unavailable in this browser.')}
  return;
 }
 const nav=e.target.closest('[data-nav]');if(nav){location.hash=nav.dataset.nav;return}
 if(e.target.closest('[data-share-import]'))return importShared();
 const g=e.target.closest('[data-g]');if(g){if(!$('#audiusResults'))return;renderId++;return fill('#audiusResults',()=>audius.trending(g.dataset.g))}
 const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a,row=b.closest('[data-i]'),p=lib.playlists.find(p=>location.hash==='#pl/'+p.id);
 if(row){const {list,pl}=lists[row.dataset.l],i=+row.dataset.i,t=list[i];if(a==='open'){toast('Track details are available under Track details.');return}if(a==='resolve'||a==='find-full'){const query=[t.title,t.artist].filter(Boolean).join(' ');location.hash='search';setTimeout(()=>{const form=view.querySelector('form');if(form?.elements?.q){form.elements.q.value=query;form.requestSubmit()}},80);return}if(a==='edit'){editLocalTrack(t);return}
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
$('#player').onclick=e=>{const p=e.target.closest('[data-p]');if(p&&P[p.dataset.p])P[p.dataset.p]();if(e.target.closest('[data-player-expand]')||e.target.id==='art')expandPlayer();if(e.target.closest('[data-player-minimise]')||e.target.closest('[data-player-close]'))minimisePlayer();if(e.target.closest('[data-player-lyrics]')){const content=$('#lyricsContent'),button=e.target.closest('[data-player-lyrics]');content.hidden=!content.hidden;button.setAttribute('aria-expanded',String(!content.hidden));$('#lyricsToggle').textContent=content.hidden?'⌄':'⌃'}};
$('#queue').onclick=e=>{
 if(e.target.closest('[data-queue-close]')){const panel=$('#queue');panel.hidden=true;panel.setAttribute('aria-hidden','true');return}
 const q=e.target.closest('[data-q]')?.dataset.q,r=e.target.closest('[data-r]')?.dataset.r;
 if(q==='clear'){lib.queue=cur()?[cur()]:[];lib.index=0;lib.original=null}
 else if(q!==undefined){lib.index=+q;return load()}
 else if(r!==undefined){const i=+r,was=i===lib.index;lib.queue.splice(i,1);if(i<lib.index)lib.index--;lib.index=Math.min(lib.index,Math.max(0,lib.queue.length-1));if(was){cur()?load(!audio.paused):audio.removeAttribute('src')}}
 save();paint()
};
addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#queue').hidden){$('#queue').hidden=true;$('#queue').setAttribute('aria-hidden','true')}});
$('#seek').oninput=$('#npSeek').oninput=e=>{
 const fraction=Number(e.target.value)/1000;
 if(cur()?.source==='apple-musickit')seekAppleMusic(fraction*getAppleMusicSnapshot().duration).catch(()=>toast('Apple Music seek is unavailable.'));
 else if(isFinite(audio.duration))audio.currentTime=fraction*audio.duration;
};
$('#vol').oninput=e=>{
 lib.volume=+e.target.value;
 if(cur()?.source==='apple-musickit')setAppleMusicVolume(appleMuted?0:lib.volume);
 else audio.volume=lib.volume;
 save();
};
let saved=0;
audio.ontimeupdate=()=>{if(cur()?.source==='apple-musickit')return;$('#now').textContent=$('#npNow').textContent=clock(audio.currentTime);$('#dur').textContent=$('#npDur').textContent=cur()?.live?'LIVE':clock(audio.duration);$('#seek').value=$('#npSeek').value=audio.currentTime/audio.duration*1000||0;lib.pos=audio.currentTime;if(Date.now()-saved>5000){saved=Date.now();save()}};
audio.onplay=()=>{if('mediaSession'in navigator)try{navigator.mediaSession.playbackState='playing'}catch{}paint()};
audio.onpause=()=>{if('mediaSession'in navigator)try{navigator.mediaSession.playbackState='paused'}catch{}paint()};
audio.onended=()=>P.next(true);
audio.onerror=()=>{
 if(cur()?.source==='apple-musickit')return;
 const track=cur();
 const playableCandidates=(track?.streamCandidates||[]).filter(item=>item.streamUrl);
 if(track&&activeTrackId===track.id&&activeCandidateIndex<playableCandidates.length-1){
  const next=activeCandidateIndex+1;
  toast('This stream failed. Trying another available version…');
  load(true,0,next);return;
 } if(track?.source==='local')toast('This local file could not be played.');
 else if(track?.isPreview)toast('The preview could not be played. Try another matching result.');
 else toast(track?.live?'This station is not responding. Try another.':'This stream could not be played by the provider.');
};
if('mediaSession'in navigator){
 const handlers=[
  ['play',P.toggle],['pause',()=>cur()?.source==='apple-musickit'?pauseAppleMusic():audio.pause()],['nexttrack',()=>P.next()],['previoustrack',P.prev],
  ['seekbackward',details=>{const offset=details.seekOffset||10;if(cur()?.source==='apple-musickit')seekAppleMusic(Math.max(0,getAppleMusicSnapshot().currentTime-offset)).catch(()=>{});else audio.currentTime=Math.max(0,audio.currentTime-offset)}],
  ['seekforward',details=>{const offset=details.seekOffset||10;if(cur()?.source==='apple-musickit')seekAppleMusic(Math.min(getAppleMusicSnapshot().duration,getAppleMusicSnapshot().currentTime+offset)).catch(()=>{});else audio.currentTime=Math.min(audio.duration||Infinity,audio.currentTime+offset)}],
  ['seekto',details=>{if(Number.isFinite(details.seekTime)){if(cur()?.source==='apple-musickit')seekAppleMusic(details.seekTime).catch(()=>{});else audio.currentTime=details.seekTime}}]
 ];
 for(const [key,handler] of handlers){try{navigator.mediaSession.setActionHandler(key,handler)}catch{}}
}
addEventListener('keydown',e=>{if(e.target.matches('input,select'))return;if(e.key==='Enter'&&e.target.matches('[role=button]'))e.target.click();else if(e.code==='Space'&&!e.target.matches('button')){e.preventDefault();P.toggle()}else if(e.shiftKey&&e.key==='ArrowRight')P.next();else if(e.shiftKey&&e.key==='ArrowLeft')P.prev()});
let deferredInstallPrompt=null;
const installButton=$('#install'),installDock=$('#installDock'),installHelpDialog=$('#installHelp');
function showInstallInstructions(){
 const ua=navigator.userAgent||'';
 const ios=/iPhone|iPad|iPod/i.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 let steps;
 if(ios)steps='<p>On iPhone or iPad, open Rythm in <strong>Safari</strong>, then:</p><ol><li>Tap the <strong>Share</strong> button.</li><li>Scroll down and choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> to finish.</li></ol><p class="eq-note">Some in-app browsers do not offer this option. Open this page directly in Safari.</p>';
 else if(/Android/i.test(ua))steps='<p>On Android, open Rythm in <strong>Chrome</strong>, then:</p><ol><li>Tap the three-dot menu in the top corner.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li><li>Confirm <strong>Install</strong> or <strong>Add</strong>.</li></ol>';
 else if(/Edg/i.test(ua))steps='<p>In Microsoft Edge, open the browser menu, choose <strong>Apps</strong>, then <strong>Install this site as an app</strong>.</p>';
 else if(/Chrome|Chromium|CriOS/i.test(ua))steps='<p>In Chrome, use the browser menu or address-bar install icon, choose <strong>Install Rythm</strong>, and confirm.</p>';
 else if(/Safari/i.test(ua))steps='<p>In Safari on macOS, use <strong>File → Add to Dock</strong> where available. On iPhone or iPad, use <strong>Share → Add to Home Screen</strong>.</p>';
 else steps='<p>Open this page in a browser that supports web app installation. Look in its menu or address bar for <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</p>';
 $('#installInstructions').innerHTML=steps;if(!installHelpDialog.open)installHelpDialog.showModal();
}
function markInstalled(){try{localStorage.setItem('rythm.installed.v1','1')}catch{}installDock.hidden=true;installButton.disabled=true}
function syncInstallState(){
 const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 let stored=false;try{stored=localStorage.getItem('rythm.installed.v1')==='1'}catch{}
 if(standalone||stored){markInstalled();return}
 installDock.hidden=false;installButton.disabled=false;installButton.textContent='Install app';
}
installButton.addEventListener('click',async()=>{
 if(deferredInstallPrompt){
  const promptEvent=deferredInstallPrompt;deferredInstallPrompt=null;
  try{await promptEvent.prompt();const choice=await promptEvent.userChoice;if(choice?.outcome==='accepted'){installButton.textContent='Installing…';toast('Rythm installation accepted')}else{installButton.textContent='Install app';toast('Installation dismissed. You can try again from the browser menu.')}}
  catch{showInstallInstructions()}return;
 }
 showInstallInstructions();
});
addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstallPrompt=event;installDock.hidden=false;installButton.disabled=false;installButton.textContent='Install app'});
addEventListener('appinstalled',()=>{deferredInstallPrompt=null;markInstalled();toast('Rythm is installed on this device')});
syncInstallState();
if(typeof navigator.getInstalledRelatedApps==='function')navigator.getInstalledRelatedApps().then(apps=>{if(apps?.length)markInstalled()}).catch(()=>{});
if('serviceWorker' in navigator){
 let refreshing=false;
 navigator.serviceWorker.addEventListener('controllerchange',()=>{
  if(refreshing)return;
  refreshing=true;
  location.reload();
 });
 navigator.serviceWorker.register(new URL('./sw.js',import.meta.url),{
  scope:new URL('./',import.meta.url).pathname,
  updateViaCache:'none'
 }).then(reg=>reg.update().catch(()=>{}))
 .catch(error=>console.error('Rythm service worker registration failed',error));
}
addEventListener('hashchange',render);
lib={...lib,...await tx('kv','readonly',s=>s.get('lib')).catch(()=>null)};
for(const key of ['likes','recent','queue'])lib[key]=(Array.isArray(lib[key])?lib[key]:[]).filter(track=>!isTransientTrack(track)&&hasRythmPlayback(track));
lib.playlists=(Array.isArray(lib.playlists)?lib.playlists:[]).map(playlist=>({...playlist,tracks:(playlist.tracks||[]).filter(track=>!isTransientTrack(track)&&hasRythmPlayback(track))}));
audio.volume=$('#vol').value=lib.volume;render();load(false,lib.pos);