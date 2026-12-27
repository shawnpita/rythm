import {audius,jamendo,archiveMusic,stations,appleSearch,musicBrainzSearch} from './providers.js';
import {createAudioEffects} from './audio-effects.js';
import {StreamResolver} from './streaming/stream-resolver.js';
import {createStreamProviders,previewProvider} from './streaming/providers.js';
import {lookupRecording} from './identity/recording-lookup.js';
const $=s=>document.querySelector(s), audio=$('#audio'), view=$('#view');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
try { ['rythm.jamendoClientId','rythm.listenbrainzUser','rythm.proxyBaseUrl'].forEach(key=>localStorage.removeItem(key)); } catch {}
const clock=s=>isFinite(s)?`${s/60|0}:${String(s%60|0).padStart(2,'0')}`:'0:00';
const toast=m=>{$('#toast').textContent=m;clearTimeout(toast.t);toast.t=setTimeout(()=>$('#toast').textContent='',3500)};
const dbp=new Promise((ok,no)=>{const r=indexedDB.open('rythm',3);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('kv'))d.createObjectStore('kv');if(!d.objectStoreNames.contains('files'))d.createObjectStore('files');if(!d.objectStoreNames.contains('incomingShares'))d.createObjectStore('incomingShares',{keyPath:'id'});if(!d.objectStoreNames.contains('lookups'))d.createObjectStore('lookups')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(store,mode,fn)=>{const db=await dbp;return new Promise((ok,no)=>{const t=db.transaction(store,mode),q=fn(t.objectStore(store));t.oncomplete=()=>ok(q.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error||new Error('Storage transaction aborted'))})};
let lib={likes:[],recent:[],local:[],playlists:[],queue:[],index:0,pos:0,volume:1,shuffle:false,repeat:'off',original:null};
const save=()=>tx('kv','readwrite',s=>s.put(lib,'lib')).catch(()=>toast('Could not save. Storage may be full.'));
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
const PLAYABLE_SOURCES=new Set(['audius','jamendo','archive','openverse','wikimedia','apple-preview','radio','local']);
let activeCandidateIndex=0,activeTrackId='';
let ytApiPromise=null,ytPlayer=null,ytPlaying=false;
function loadYouTubeApi(){
 if(window.YT?.Player)return Promise.resolve(window.YT);
 if(ytApiPromise)return ytApiPromise;
 ytApiPromise=new Promise((resolve,reject)=>{
  const previous=window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{
   try{if(typeof previous==='function')previous()}catch{}
   if(window.YT?.Player)resolve(window.YT);else reject(new Error('YouTube player API did not initialise'));
  };
  const script=document.createElement('script');
  script.src='https://www.youtube.com/iframe_api';
  script.async=true;
  script.onerror=()=>reject(new Error('Could not load the official video player'));
  document.head.append(script);
 }).catch(error=>{ytApiPromise=null;throw error});
 return ytApiPromise;
}
async function mountYouTubePlayer(videoId,loadToken,autoplay=true){
 const slot=$('#youtubePlayerSlot');
 slot.style.height='';slot.style.aspectRatio='';slot.replaceChildren();slot.hidden=false;
 const target=document.createElement('div');target.id='rythmYoutubeMount';slot.append(target);
 try{
  const YT=await loadYouTubeApi();
  if(loadToken!==loadId)return;
  ytPlayer=new YT.Player(target.id,{
   width:'560',height:'315',videoId,
   playerVars:{autoplay:autoplay?1:0,playsinline:1,rel:0,enablejsapi:1,origin:location.origin},
   events:{
    onReady:event=>{ytPlayer=event.target;if(autoplay)ytPlayer.playVideo();paint()},
    onStateChange:event=>{
     ytPlaying=event.data===YT.PlayerState.PLAYING;
     if(event.data===YT.PlayerState.ENDED){ytPlaying=false;P.next(true)}
     try{if('mediaSession'in navigator)navigator.mediaSession.playbackState=ytPlaying?'playing':'paused'}catch{}
     paint();
    },
    onError:()=>{
     ytPlaying=false;
     const track=cur();
     const alternatives=(track?.youtubeFallbacks||[]).filter(item=>item.videoId&&item.videoId!==track.youtubeVideoId);
     const next=alternatives[0];
     if(next){
      track.youtubeVideoId=next.videoId;
      if(next.title)track.title=next.title;
      if(next.artist)track.artist=next.artist;
      toast('Trying another matching official version…');
      mountYouTubePlayer(next.videoId,loadId,true);
      return;
     }
     toast('This video is unavailable or restricted. Try another matching result.');
     paint();
    }
   }
  });
 }catch(error){
  if(loadToken!==loadId)return;
  ytPlayer=null;ytPlaying=autoplay;
  const frame=document.createElement('iframe');
  frame.title='Official music video player';
  frame.src='https://www.youtube-nocookie.com/embed/'+encodeURIComponent(videoId)+'?playsinline=1&rel=0'+(autoplay?'&autoplay=1':'');
  frame.allow='autoplay; encrypted-media; picture-in-picture; web-share';
  frame.allowFullscreen=true;
  frame.referrerPolicy='strict-origin-when-cross-origin';
  slot.replaceChildren(frame);
  toast('The embedded player loaded in basic mode.');
 }
}


async function load(play=true,at=0,candidateIndex=0){
 const t=cur(), id=++loadId; if(!t)return;
 if(t.embedUrl&&!t.youtubeVideoId){
  if(ytPlayer?.destroy){try{ytPlayer.destroy()}catch{}}
  ytPlayer=null;ytPlaying=false;
  audio.pause();audio.removeAttribute('src');audio.load();
  document.body.classList.remove('youtube-active');document.body.classList.add('embedded-active');
  const slot=$('#youtubePlayerSlot');slot.style.aspectRatio='auto';slot.style.height=(Number(t.embedHeight)||315)+'px';slot.replaceChildren();slot.hidden=false;
  const frame=document.createElement('iframe');
  frame.title=(t.embedProvider||'Official music')+' player';
  frame.src=t.embedUrl;frame.loading='eager';frame.style.height=(Number(t.embedHeight)||315)+'px';
  frame.referrerPolicy='strict-origin-when-cross-origin';
  frame.allow='autoplay; encrypted-media; picture-in-picture; web-share';
  frame.allowFullscreen=true;slot.append(frame);
  if(t.embedNote){const note=document.createElement('p');note.className='note';note.textContent=t.embedNote;slot.append(note)}
  lib.pos=0;expandPlayer();paint();save();return;
 }
 if(t.youtubeVideoId){
  if(ytPlayer?.destroy){try{ytPlayer.destroy()}catch{}}
  ytPlayer=null;ytPlaying=false;
  audio.pause();audio.removeAttribute('src');audio.load();
  document.body.classList.remove('embedded-active');document.body.classList.add('youtube-active');
  lib.pos=0;activeCandidateIndex=0;activeTrackId=t.id;
  await mountYouTubePlayer(t.youtubeVideoId,id,play);
  if(id!==loadId)return;
  if('mediaSession'in navigator&&typeof MediaMetadata!=='undefined'){
   try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:t.album||'',artwork:t.art?[{src:t.art}]:[]});navigator.mediaSession.playbackState=play?'playing':'paused'}catch{}
  }
  expandPlayer();paint();save();return;
 }
 document.body.classList.remove('youtube-active');
 const youtubeSlot=$('#youtubePlayerSlot');if(youtubeSlot){youtubeSlot.hidden=true;youtubeSlot.replaceChildren();youtubeSlot.style.height='';youtubeSlot.style.aspectRatio=''}
 if(ytPlayer?.destroy){try{ytPlayer.destroy()}catch{}}
 ytPlayer=null;ytPlaying=false;
 if(!PLAYABLE_SOURCES.has(t.source)&&!t.playable&&!t.url){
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
  t.activeSource=candidate.providerId;t.url=src;
  t.activeAttribution=candidate.attribution||candidate.providerId;
 }
 if(!src){audio.pause();audio.removeAttribute('src');return toast('This result does not contain a direct audio stream.')}
 audio.src=src;lib.pos=at;audio.load();
 if(at&&!t.live)audio.addEventListener('loadedmetadata',()=>{if(id===loadId)audio.currentTime=at},{once:true});
 if(play){
  audio.play().catch(()=>toast('Playback could not start. Trying another available stream.'));
  lib.recent=[t,...lib.recent.filter(x=>x.id!==t.id)].slice(0,50);
 }
 if('mediaSession'in navigator&&typeof MediaMetadata!=='undefined'){
  try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:t.album||'',artwork:t.art?[{src:t.art}]:[]});navigator.mediaSession.playbackState=play?'playing':'paused'}catch{}
 }
 paint();save()
}
function mix(){const rest=lib.queue.splice(lib.index+1);for(let i=rest.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[rest[i],rest[j]]=[rest[j],rest[i]]}lib.queue.push(...rest)}
function playList(list,i=0){lib.queue=[...list];lib.index=i;if(lib.shuffle){lib.original=[...list];mix()}load()}
const P={
 toggle(){if(!cur())return;if(cur().embedUrl&&!cur().youtubeVideoId)return toast('Use the controls in the embedded player.');if(cur().youtubeVideoId){if(!ytPlayer)return toast('Use the controls in the video player.');const state=ytPlayer.getPlayerState();if(state===1)ytPlayer.pauseVideo();else ytPlayer.playVideo();return}if(!PLAYABLE_SOURCES.has(cur().source)&&!cur().playable&&!cur().url)return toast('No playable audio is attached to this result.');if(!audio.paused)return audio.pause();if(!audio.src||cur().live)return load(true,lib.pos,cur().activeCandidateIndex||0);audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'))},
 next(auto){if(auto===true&&lib.repeat==='one'){if(cur()?.youtubeVideoId&&ytPlayer){ytPlayer.seekTo(0,true);ytPlayer.playVideo();return}audio.currentTime=0;return audio.play()}if(lib.index<lib.queue.length-1)lib.index++;else if(lib.repeat==='all')lib.index=0;else return;load()},
 prev(){if(!cur())return;if(audio.currentTime>3&&!cur().live)return audio.currentTime=0;lib.index=lib.index?lib.index-1:lib.queue.length-1;load()},
 shuffle(){if(!cur())return toast('Play something first');lib.shuffle=!lib.shuffle;if(lib.shuffle){lib.original=[...lib.queue];mix()}else if(lib.original){const id=cur().id;lib.queue=lib.original;lib.index=Math.max(0,lib.queue.findIndex(t=>t.id===id))}paint();save()},
 repeat(){lib.repeat={off:'all',all:'one',one:'off'}[lib.repeat];paint();save()},
 mute(){if(cur()?.youtubeVideoId&&ytPlayer){if(ytPlayer.isMuted())ytPlayer.unMute();else ytPlayer.mute();paint();return}audio.muted=!audio.muted;paint()},
 like(t=cur()){if(!t)return;const i=lib.likes.findIndex(x=>x.id===t.id);i<0?lib.likes.unshift(t):lib.likes.splice(i,1);save();paint();toast(i<0?'Added to Liked songs':'Removed from Liked songs')},
 queue(){const panel=$('#queue');panel.hidden=!panel.hidden;panel.setAttribute('aria-hidden',String(panel.hidden));if(!panel.hidden)$('#queueItems').focus();paint()},equalizer(){$('#eqDialog').showModal();soundEffects.refresh()}};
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
  $('#npSource').textContent='RYTHM PLAYER';
  $('#seek').disabled=!!t.live||!!t.youtubeVideoId||!!t.embedUrl;$('#npSeek').disabled=!!t.live||!!t.youtubeVideoId||!!t.embedUrl;
 }else{
  $('#npTitle').textContent='Nothing playing';$('#npArtist').textContent='Choose a song to get started';
  $('#npSource').textContent='RYTHM PLAYER';$('#npArt').style.backgroundImage='';
 }
 const playing=t?.youtubeVideoId?(ytPlaying?'Ⅱ':'▶'):(audio.paused?'▶':'Ⅱ');$('#pp').textContent=playing;$('#npPlay').textContent=playing;
 document.querySelectorAll('[data-p=shuffle]').forEach(b=>b.classList.toggle('on',lib.shuffle));
 document.querySelectorAll('[data-p=repeat]').forEach(b=>{b.textContent=lib.repeat==='off'?'↻':lib.repeat==='one'?'↻¹':'↻∞';b.classList.toggle('on',lib.repeat!=='off')});
 document.querySelectorAll('[data-p=mute]').forEach(b=>b.classList.toggle('on',audio.muted));
 document.querySelectorAll('[data-p=like]').forEach(b=>{const liked=lib.likes.some(x=>x.id===t?.id);b.textContent=b.closest('.np-tools')?(liked?'♥ Like':'♡ Like'):(liked?'♥':'♡');b.classList.toggle('on',liked)});
 document.querySelectorAll('[data-id]').forEach(e=>e.classList.toggle('on',e.dataset.id===t?.id));
 if(!$('#queue').hidden)$('#queueItems').innerHTML='<button class="queue-clear" data-q="clear">Clear upcoming</button>'+lib.queue.map((x,i)=>'<div class="row queue-row '+(i===lib.index?'on':'')+'"><div data-q="'+i+'" role="button" tabindex="0"><strong>'+esc(x.title)+'</strong><span>'+esc(x.artist)+'</span><small class="queue-source">'+'Rythm'+'</small></div><button data-r="'+i+'" aria-label="Remove '+esc(x.title)+' from queue">×</button></div>').join('');
}
function rows(list,pl){
 const l=lists.push({list,pl})-1;
 return list.length?list.map((t,i)=>{
  const canPlay=!!t.youtubeVideoId||!!t.embedUrl||!!t.url||t.playable===true||t.source==='local';
  const action=canPlay?'play':t.source==='listenbrainz'?'resolve':'find-full';
  const badge=t.requiresAccount
   ? '<span class="result-badge unavailable">Account-dependent player</span>'
   : t.versionType
    ? '<span class="result-badge preview">'+esc(t.versionType)+'</span>'
    : t.isPreview
     ? '<span class="result-badge preview">Preview · 30 sec</span>'
     : t.youtubeVideoId||t.embedUrl
      ? '<span class="result-badge full">Play in Rythm</span>'
      : canPlay?'<span class="result-badge full">Full track</span>':'<span class="result-badge unavailable">Unavailable</span>';
  const actions=canPlay?'<button data-a="like" aria-label="Like track">♥</button><button data-a="queue">Queue</button><button data-a="add">Add</button>':'';
  const creditParts=[t.attribution,t.license].filter(Boolean);
  const details=creditParts.length
   ? '<details class="result-details"><summary>Track details</summary><p>'+esc(creditParts.join(' · '))+'</p></details>'
   : '';
  return '<div class="row music-result" data-id="'+esc(t.id)+'" data-l="'+l+'" data-i="'+i+'">'+(t.art?'<img src="'+esc(t.art)+'" alt="" loading="lazy">':'<div class="cover-fallback" aria-hidden="true">♫</div>')+'<div class="music-result-main" data-a="'+action+'" role="button" tabindex="0"><strong>'+esc(t.title)+'</strong><span>'+esc(t.artist)+(t.album?' · '+esc(t.album):'')+(t.duration?' · '+clock(t.duration):'')+'</span></div>'+badge+actions+(t.download?'<button data-a="dl">Download</button>':t.source==='local'?'<button data-a="edit">Edit info</button><button data-a="export">Export</button><button data-a="forget">Delete</button>':'')+(pl?'<button data-a="up" aria-label="Move up">↑</button><button data-a="drop">Remove</button>':'')+details+'</div>';
 }).join(''):'<p class="note">No playable tracks found.</p>';
}
function officialEmbedFor(input){
 const raw=String(input||'').trim();
 if(!raw)return {error:'Paste a public track or video URL first.'};
 let url;
 try{url=new URL(raw)}catch{return {error:'That is not a valid URL.'}}
 if(url.protocol!=='https:'||url.username||url.password)return {error:'Use a public HTTPS link without embedded credentials.'}
 const host=url.hostname.toLowerCase().replace(/^www\./,'');
 const youtubeHosts=new Set(['youtube.com','m.youtube.com','music.youtube.com','youtu.be','youtube-nocookie.com']);
 if(youtubeHosts.has(host)){
  let id='';
  if(host==='youtu.be')id=url.pathname.split('/').filter(Boolean)[0]||'';
  else id=url.searchParams.get('v')||url.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/)?.[1]||'';
  if(!/^[A-Za-z0-9_-]{11}$/.test(id))return {error:'Open the actual YouTube video, then paste its watch or share link.'};
  return {provider:'YouTube',src:'https://www.youtube-nocookie.com/embed/'+id+'?playsinline=1',height:270,note:'Playback depends on the availability and restrictions of the official video.'};
 }
 if(host==='tiktok.com'||host==='m.tiktok.com'){
  const match=url.pathname.match(/\/video\/(\d+)/)||url.pathname.match(/^\/player\/v1\/(\d+)/);
  if(!match)return {error:'Open the TikTok post, copy its full video link, and paste it here.'};
  return {provider:'TikTok',src:'https://www.tiktok.com/player/v1/'+match[1]+'?music_info=1&description=1',height:700,note:'Official TikTok player. The post may include its original video sound or attached music; TikTok controls availability and playback.'};
 }
 if(host==='soundcloud.com'&&!url.searchParams.has('secret_token')){
  const parts=url.pathname.split('/').filter(Boolean);
  if(parts.length>=1&&parts.length<=2&&!/^(?:search|discover|you|stream|charts|upload|settings)$/i.test(parts[0])){
   const publicUrl='https://soundcloud.com/'+parts.join('/');
   return {provider:'SoundCloud',src:'https://w.soundcloud.com/player/?'+new URLSearchParams({url:publicUrl,auto_play:'false',visual:'true',show_artwork:'true',show_comments:'false',show_user:'true'}),height:parts.length===1?500:450,isProfile:parts.length===1,note:parts.length===1?'Official SoundCloud artist player. Choose available tracks from this artist inside the player.':'Official SoundCloud track player. Playback depends on the uploader’s embed permissions and regional availability.'};
  }
 }
 if(host==='open.spotify.com'){
  const match=url.pathname.match(/^\/(?:embed\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)\/?$/);
  if(!match)return {error:'Paste a Spotify track, album, playlist or episode link.'};
  return {provider:'Spotify',src:'https://open.spotify.com/embed/'+match[1]+'/'+match[2]+'?utm_source=generator',height:match[1]==='track'?152:352,note:'Playback length and availability depend on the listener’s account, region and the rights-holder’s settings.'};
 }
 if(host==='music.apple.com'){
  const match=url.pathname.match(/^\/([a-z]{2})\/(album|song|playlist)\/([^/]+)\/(\d+)\/?$/i);
  if(!match)return {error:'This Apple Music link is not a supported song, album or playlist.'};
  return {provider:'Apple Music',src:'https://embed.music.apple.com'+url.pathname+url.search,height:450,note:'Listeners without an eligible signed-in subscription may receive previews; full playback depends on account and regional availability.'};
 }
 if((host==='bandcamp.com'||host.endsWith('.bandcamp.com'))&&/^\/EmbeddedPlayer\//.test(url.pathname)){
  return {provider:'Bandcamp',src:url.href,height:470,note:'The artist controls which tracks and listening portions are available.'};
 }
 if(host==='bandcamp.com'||host.endsWith('.bandcamp.com'))return {error:'For Bandcamp, open Share/Embed on the album and paste the EmbeddedPlayer URL from its iframe code.'};
 return {error:'Unsupported official player link.'};
}


function officialTracksFor(identity){
 const results=[];
 if(!identity?.urls?.length)return results;
 for(const relation of identity.urls){
  const parsed=officialEmbedFor(relation.url);
  if(parsed.error)continue;
  if(results.some(item=>item.embedUrl===parsed.src||(item.youtubeVideoId&&parsed.provider==='YouTube'&&parsed.src.includes(item.youtubeVideoId))))continue;
  const base={
   id:'official:'+parsed.provider.toLowerCase()+':'+parsed.src,
   source:parsed.provider==='YouTube'?'youtube':'official-embed',
   title:identity.title||'Matched recording',
   artist:identity.artist||'Official recording',
   album:identity.album||'',
   duration:identity.durationMs?Math.round(identity.durationMs/1000):0,
   durationMs:identity.durationMs||null,
   art:identity.coverArtUrl||'',
   attribution:'Official embedded player',
   requiresAccount:['Apple Music','Spotify'].includes(parsed.provider),
   isArtistProfile:parsed.isProfile===true,
   page:relation.url
  };
  if(parsed.provider==='YouTube'){
   const match=parsed.src.match(/embed\/([A-Za-z0-9_-]{11})/);
   if(match)results.push({...base,youtubeVideoId:match[1],playable:true});
  }else results.push({...base,embedUrl:parsed.src,embedProvider:parsed.provider,embedHeight:parsed.height||315,embedNote:parsed.note||'',playable:true});
 }
 return results;
}


async function soundcloudArtistPlayerFor(identity) {
 const proxy=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
 const artist=String(identity?.artist||'').trim();
 if(!proxy||!artist)return null;
 const relation=(identity.urls||[]).map(item=>item.url||'').find(value=>{
  try{const u=new URL(value);return u.hostname.replace(/^www\./,'')==='soundcloud.com'&&u.pathname.split('/').filter(Boolean).length===1}catch{return false}
 });
 const slug=artist.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 if(!relation&&!slug)return null;
 const profile=relation||('https://soundcloud.com/'+slug);
 try{
  const response=await fetch(proxy+'/soundcloud/oembed?'+new URLSearchParams({url:profile}),{signal:AbortSignal.timeout(2600)});
  const data=response.ok?await response.json():null;
  if(!data?.embedUrl||data.provider!=='SoundCloud')return null;
  return {
   id:'soundcloud-profile:'+slug,
   source:'official-embed',
   title:artist+' — SoundCloud uploads',
   artist,
   art:data.thumbnail||'',
   embedUrl:data.embedUrl,
   embedProvider:'SoundCloud',
   embedHeight:500,
   embedNote:'Official SoundCloud artist player. Choose an available track in this player; SoundCloud controls playback, embedding permissions and regional availability.',
   playable:true,
   isArtistProfile:true,
   attribution:'SoundCloud · official artist-profile player',
   page:profile
  };
 }catch{return null}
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
  view.innerHTML='<h1>Search music</h1><p class="note">Search a song by title or artist, explore alternate edits, or paste a public YouTube, SoundCloud or TikTok link to play it in Rythm.</p><form class="bar"><input name="q" placeholder="Song title, artist, or public music/video link" autocomplete="off" required><button>Search music</button></form><div id="res"></div>';
  view.querySelector('form').onsubmit=async e=>{
   e.preventDefault();
   const query=e.target.q.value.trim();if(!query)return;
   const id=++renderId;lists=[];
   let directUrl=null;try{directUrl=new URL(query)}catch{}
   if(directUrl){
    const parsed=officialEmbedFor(query);
    if(!parsed.error){
     const videoId=parsed.provider==='YouTube'?(parsed.src.match(/embed\/([A-Za-z0-9_-]{11})/)||[])[1]:'';
     const directTrack=videoId
      ? {id:'platform:youtube:'+videoId,source:'youtube',title:'YouTube video',artist:'Official YouTube player',youtubeVideoId:videoId,playable:true,attribution:'YouTube · official embedded player',page:query}
      : {id:'platform:'+parsed.provider.toLowerCase()+':'+parsed.src,source:'official-embed',title:parsed.provider+' post',artist:'Official '+parsed.provider+' player',embedUrl:parsed.src,embedProvider:parsed.provider,embedHeight:parsed.height||315,embedNote:parsed.note||'',playable:true,attribution:'Official embedded player',page:query};
     $('#res').innerHTML='<section class="full-results"><h2>Play from '+esc(parsed.provider)+'</h2>'+rows([directTrack])+'</section>';
     paint();return;
    }
   }
   $('#res').innerHTML='<p class="note">Searching catalogues in parallel…</p>';
   let result;
   try{result=await searchEverywhere(query)}catch(error){if(id===renderId)$('#res').innerHTML='<p class="note">'+esc(error?.message||'Search failed. Try again.')+'</p>';return}
   if(id!==renderId)return;
   const officialTracks=officialTracksFor(result.canonical);
   const appleEmbeds=[];
   for(const preview of result.previews||[]){
    const parsed=officialEmbedFor(preview.page);
    if(!parsed.error&&parsed.provider==='Apple Music')appleEmbeds.push({...preview,id:'apple-embed:'+preview.id,source:'official-embed',url:'',isPreview:false,requiresAccount:true,embedUrl:parsed.src,embedProvider:parsed.provider,embedHeight:parsed.height,embedNote:parsed.note,playable:true,attribution:'Official embedded player'});
   }
   const accountPlayers=[
    ...officialTracks.filter(item=>item.requiresAccount),
    ...appleEmbeds
   ];
   const artistProfilePlayers=officialTracks.filter(item=>item.isArtistProfile&&!item.requiresAccount);
   const unifiedTracks=[...(result.tracks||[])];
   for(const official of officialTracks.filter(item=>!item.requiresAccount&&!item.isArtistProfile)){
    if(!unifiedTracks.some(item=>(item.youtubeVideoId&&item.youtubeVideoId===official.youtubeVideoId)||(item.embedUrl&&item.embedUrl===official.embedUrl)))unifiedTracks.push(official);
   }
   const fullMarkup=unifiedTracks.length
    ? '<section class="full-results"><h2>Full-length options</h2>'+rows(unifiedTracks)+'</section>'
    : '<p class="note">No verified exact full-length source was found. Check alternate versions and platform players below.</p>';
   let soundcloudProfile=artistProfilePlayers[0]||null;
   if(!unifiedTracks.length&&!(result.variants||[]).length&&!soundcloudProfile) soundcloudProfile=await soundcloudArtistPlayerFor(result.canonical);
   const versionMarkup=!unifiedTracks.length&&(result.variants||[]).length
    ? '<section class="version-results"><h2>Other versions & edits</h2><p class="note">Related remixes, covers, live performances, acoustic takes, slowed or sped-up edits—not verified copies of the original studio master.</p>'+rows(result.variants)+'</section>'
    : '';
   const soundcloudMarkup=!unifiedTracks.length&&!(result.variants||[]).length&&soundcloudProfile
    ? '<section class="version-results"><h2>More from '+esc(soundcloudProfile.artist)+'</h2><p class="note">No exact full-track result was verified from the direct catalogues. This is the artist’s official SoundCloud player; choose the requested track inside it.</p>'+rows([soundcloudProfile])+'</section>'
    : '';
   const accountMarkup=accountPlayers.length
    ? '<section class="account-players"><h2>Platform players</h2><p class="note">Playback length depends on the platform, your account and regional availability. These are not verified free full-track streams.</p>'+rows(accountPlayers)+'</section>'
    : '';
   const applePreviewIds=new Set(appleEmbeds.map(item=>String(item.id).replace(/^apple-embed:/,'')));
   const remainingPreviews=(result.previews||[]).filter(item=>!applePreviewIds.has(String(item.id)));
   const previewMarkup=remainingPreviews.length
    ? '<section class="preview-results"><h2>Short previews</h2><p class="note">These are short previews, not complete songs.</p>'+rows(remainingPreviews)+'</section>'
    : '';
   const searchTerms=encodeURIComponent([result.canonical?.title||query,result.canonical?.artist||''].filter(Boolean).join(' '));
   const discoveryMarkup='<section class="version-discovery"><h2>Search more versions</h2><p class="note">Find public uploads on other platforms, then paste the post or track link above to use its official player.</p><p><a href="https://www.tiktok.com/search?q='+searchTerms+'" target="_blank" rel="noopener noreferrer">TikTok edits ↗</a> · <a href="https://soundcloud.com/search/sounds?q='+searchTerms+'" target="_blank" rel="noopener noreferrer">SoundCloud uploads ↗</a></p></section>';
   $('#res').innerHTML=fullMarkup+versionMarkup+soundcloudMarkup+accountMarkup+previewMarkup+discoveryMarkup;
   paint();
  };
 }
 else if(page==='radio'){view.innerHTML=`<h1>Live radio</h1><form class="bar"><input name="name" placeholder="Station name"><input name="tag" placeholder="Genre or tag"><select name="country" aria-label="Country"><option value="">All countries</option>${['UG','KE','TZ','RW','NG','GH','ZA','US','GB','FR','DE','BR','IN','JP'].map(c=>`<option value="${c}">${new Intl.DisplayNames('en',{type:'region'}).of(c)}</option>`).join('')}</select><button>Find stations</button></form><div id="res"></div>`;
  const f=view.querySelector('form'),go=()=>fill('#res',()=>stations(Object.fromEntries(new FormData(f))));f.onsubmit=e=>{e.preventDefault();renderId++;lists=[];go()};go()}
 else if(page==='settings'){
  const sharedProxy=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
  view.innerHTML=`<h1>Rythm music network</h1>
  <p class="note">Music providers are connected once for the whole Rythm app. Listeners do not need to create API accounts, enter usernames or paste provider keys on their devices.</p>
  <section class="settings-card"><h2>Shared provider connection</h2><p id="sharedMusicStatus" class="provider-status">${sharedProxy?'Checking Rythm shared services…':'The shared music service has not been connected yet. Audius, Internet Archive, Openverse and Wikimedia searches can still work without it.'}</p><p class="note">The shared service provides Jamendo search, ListenBrainz and MusicBrainz identity metadata, optional official YouTube catalogue search, and cached provider responses. Slow identity lookups no longer block the playable catalogue search.</p></section>
  <section class="settings-card"><h2>Free full-track catalogues</h2><p><strong>Audius</strong> — artist-approved independent full-track streams.</p><p><strong>Jamendo</strong> — Creative Commons music and weekly popularity charts, through Rythm's shared private API connection.</p><p><strong>Internet Archive</strong> — public-domain and approved Creative Commons recordings with a known runtime.</p><p><strong>Openverse</strong> — anonymous search for openly licensed music.</p><p><strong>Wikimedia Commons</strong> — freely licensed audio with known duration and attribution.</p><p><strong>YouTube</strong> — optional official Data API search for public videos that permit embedding; playback stays in YouTube's official player and follows its ads, region and account rules.</p><p><strong>Apple Music</strong> — preview fallback and official embedded player; full catalogue playback depends on an eligible signed-in subscription.</p></section>
  <section class="settings-card"><h2>Alternate versions and platform embeds</h2><p>Rythm separates exact recording matches from remixes, covers, live versions, acoustic takes, slowed edits and sped-up uploads. Public SoundCloud tracks and TikTok posts can be opened in their official embedded players when you paste the public link. TikTok's public developer API does not provide general song-by-title search.</p></section>
  <section class="settings-card"><h2>Recording identity</h2><p><strong>ListenBrainz</strong> can provide recording MBIDs through one shared service token. It supplies metadata only, never audio. No listener needs a ListenBrainz username or token.</p><p><strong>MusicBrainz</strong> supplies canonical recording details, ISRCs and relationships. Rythm uses the shared service to set the descriptive User-Agent and respect its rate limit.</p></section>
  <section class="settings-card"><h2>App-wide setup</h2><p>The shared connection is maintained by Rythm, not individual listeners. The Jamendo Client ID, optional ListenBrainz token and optional YouTube Data API key are stored as private Cloudflare Worker secrets, never in this website's public code.</p><p><a href="https://github.com/shawnpita/rythm/blob/main/workers/README.md" target="_blank" rel="noopener">Open the one-time setup guide ↗</a></p></section>`;
  if(sharedProxy){
   fetch(sharedProxy+'/health').then(response=>{if(!response.ok)throw new Error('Shared service returned '+response.status);return response.json()}).then(status=>{
    const parts=['MusicBrainz: '+(status.musicbrainz?'ready':'unavailable'),'Jamendo: '+(status.jamendo?'connected':'awaiting shared Client ID'),'ListenBrainz identity: '+(status.listenbrainz?'connected':'optional token not configured'),'Official YouTube search: '+(status.youtube_data_api?'connected':'optional API key not configured')];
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
function choose(t){const d=$('#pick');d.innerHTML='<b>Add to playlist</b>'+lib.playlists.map(p=>`<button value="${p.id}">${esc(p.name)}</button>`).join('')+'<button value="new">New playlist</button><button value="">Cancel</button>';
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
$('#seek').oninput=$('#npSeek').oninput=e=>{if(isFinite(audio.duration))audio.currentTime=e.target.value/1000*audio.duration};
$('#vol').oninput=e=>{lib.volume=+e.target.value;if(cur()?.youtubeVideoId){if(ytPlayer)ytPlayer.setVolume(Math.round(lib.volume*100));else toast('Use the video player controls for volume.')}else if(cur()?.embedUrl)toast('Use the embedded player controls for volume.');else audio.volume=lib.volume;save()};
let saved=0;
audio.ontimeupdate=()=>{$('#now').textContent=$('#npNow').textContent=clock(audio.currentTime);$('#dur').textContent=$('#npDur').textContent=cur()?.live?'LIVE':clock(audio.duration);$('#seek').value=$('#npSeek').value=audio.currentTime/audio.duration*1000||0;lib.pos=audio.currentTime;if(Date.now()-saved>5000){saved=Date.now();save()}};
audio.onplay=()=>{if('mediaSession'in navigator)try{navigator.mediaSession.playbackState='playing'}catch{}paint()};
audio.onpause=()=>{if('mediaSession'in navigator)try{navigator.mediaSession.playbackState='paused'}catch{}paint()};
audio.onended=()=>P.next(true);
audio.onerror=()=>{
 const track=cur();
 const playableCandidates=(track?.streamCandidates||[]).filter(item=>item.streamUrl);
 if(track&&activeTrackId===track.id&&activeCandidateIndex<playableCandidates.length-1){
  const next=activeCandidateIndex+1;
  toast('This stream failed. Trying another available version…');
  load(true,0,next);return;
 }
 const fallback=track?.youtubeFallbacks?.[0];
 if(track&&fallback?.videoId){
  toast('Trying the official video player…');
  Object.assign(track,{youtubeVideoId:fallback.videoId,embedUrl:'',source:'youtube'});
  load(true,0);return;
 }
 if(track?.source==='local')toast('This local file could not be played.');
 else if(track?.isPreview)toast('The preview could not be played. Try another matching result.');
 else toast(track?.live?'This station is not responding. Try another.':'This stream could not be played by the provider.');
};
if('mediaSession'in navigator){
 const handlers=[
  ['play',P.toggle],['pause',()=>audio.pause()],['nexttrack',()=>P.next()],['previoustrack',P.prev],
  ['seekbackward',details=>{audio.currentTime=Math.max(0,audio.currentTime-(details.seekOffset||10))}],
  ['seekforward',details=>{audio.currentTime=Math.min(audio.duration||Infinity,audio.currentTime+(details.seekOffset||10))}],
  ['seekto',details=>{if(Number.isFinite(details.seekTime))audio.currentTime=details.seekTime}]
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
audio.volume=$('#vol').value=lib.volume;render();load(false,lib.pos);