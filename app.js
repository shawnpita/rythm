import {audius,jamendo,archiveMusic,stations,appleSearch,musicBrainzSearch} from './providers.js';
import {createAudioEffects} from './audio-effects.js';
import {StreamResolver} from './streaming/stream-resolver.js';
import {createStreamProviders,previewProvider} from './streaming/providers.js';
import {lookupRecording} from './identity/recording-lookup.js';
import {getAppleMusicKit,authorizeAppleMusic,searchAppleMusicTracks,playAppleMusicTrack,pauseAppleMusic,resumeAppleMusic,seekAppleMusic,setAppleMusicVolume,getAppleMusicSnapshot,isAppleMusicPlaying,stopAppleMusic} from './streaming/apple-music.js';
import {THEME_STORAGE_KEY,GLASS_STORAGE_KEY,GLASS_INTENSITY_STORAGE_KEY,BG_CLARITY_STORAGE_KEY,BG_DARK_STORAGE_KEY,BG_LIGHT_STORAGE_KEY,WALLPAPER_PRESETS,normalizeThemeMode,normalizeGlassMode,normalizeGlassIntensity,normalizeBgClarity,normalizeWallpaperChoice,resolveWallpaperCssValue,computeGlassTokens,computeWallpaperScrim,resolveEffectiveTheme,getNextThemeMode,getPlaylistCoverArt,formatRank,deriveTopArtists,safeCssUrl,formatThemeLabel} from './theme.js';
import {AUTO_LYRICS_STORAGE_KEY,isSupportedAudioFile,inferAudioMimeType,buildLyricsLines,fetchLyricsForTrack,findActiveLyricIndex} from './lyrics.js';
import {MIX_BLEND_STORAGE_KEY,MIX_DURATION_STORAGE_KEY,UPDATE_MODE_STORAGE_KEY,normalizeUpdateMode,normalizeCrossfadeSeconds,recordTrackPlay,getTrackPlayCount,mergeTrackPools,computePersonalizedTopTen,computePersonalizedTopArtists,summarizeQueueGenres,synchronizeQueueOrder,extractDominantColorFromImage} from './rythm-engine.js';
import {QUEUE_MEDIA_SESSION_ACTIONS,clearMediaSessionHandlers,registerMediaSessionHandlers,updateMediaSessionState} from './media-session.js';
const $=s=>document.querySelector(s), view=$('#view');
const isIOSViewport=/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
function syncIOSViewportHeight(){
 if(!isIOSViewport)return;
 const viewport=window.visualViewport;
 const height=Number(viewport?.height)||window.innerHeight||document.documentElement.clientHeight;
 if(Number.isFinite(height)&&height>0)document.documentElement.style.setProperty('--rythm-ios-viewport-height',`${Math.round(height*100)/100}px`);
}
if(isIOSViewport){
 syncIOSViewportHeight();
 window.addEventListener('resize',syncIOSViewportHeight,{passive:true});
 window.addEventListener('orientationchange',()=>window.setTimeout(syncIOSViewportHeight,80),{passive:true});
 window.visualViewport?.addEventListener('resize',syncIOSViewportHeight,{passive:true});
 window.visualViewport?.addEventListener('scroll',syncIOSViewportHeight,{passive:true});
}
let audio=$('#audio'), deckB=$('#audioDeckB');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
try { ['rythm.jamendoClientId','rythm.listenbrainzUser','rythm.proxyBaseUrl'].forEach(key=>localStorage.removeItem(key)); } catch {}
window.syncNpPagerDots = () => {};
const themeMedia=window.matchMedia?window.matchMedia('(prefers-color-scheme: dark)'):null;
let currentThemeMode=normalizeThemeMode((()=>{try{return localStorage.getItem(THEME_STORAGE_KEY)||'dark'}catch{return 'dark'}})());
let currentGlassMode=normalizeGlassMode((()=>{try{return localStorage.getItem(GLASS_STORAGE_KEY)}catch{return 'full'}})());
let currentGlassIntensity=normalizeGlassIntensity((()=>{try{return localStorage.getItem(GLASS_INTENSITY_STORAGE_KEY)}catch{return 75}})());
let currentBgClarity=normalizeBgClarity((()=>{try{return localStorage.getItem(BG_CLARITY_STORAGE_KEY)}catch{return 85}})());
let darkWallpaperChoice=normalizeWallpaperChoice('dark',(()=>{try{return localStorage.getItem(BG_DARK_STORAGE_KEY)}catch{return 'default'}})());
let lightWallpaperChoice=normalizeWallpaperChoice('light',(()=>{try{return localStorage.getItem(BG_LIGHT_STORAGE_KEY)}catch{return 'default'}})());
let darkCustomWallpaper='', lightCustomWallpaper='';
let autoLyricsEnabled=(()=>{try{return localStorage.getItem(AUTO_LYRICS_STORAGE_KEY)==='1'}catch{return false}})();
let mixBlendEnabled=(()=>{try{return localStorage.getItem(MIX_BLEND_STORAGE_KEY)==='1'}catch{return false}})();
let mixBlendSeconds=normalizeCrossfadeSeconds((()=>{try{return localStorage.getItem(MIX_DURATION_STORAGE_KEY)||6}catch{return 6}})());
let updateMode=normalizeUpdateMode((()=>{try{return localStorage.getItem(UPDATE_MODE_STORAGE_KEY)||'auto'}catch{return 'auto'}})());
let settingsTab='appearance';
const APP_WINDOW_SCALE_KEY='rythm.appWindowScale.v1';
const normalizeAppWindowScale=value=>Math.min(102,Math.max(90,Math.round(Number(value)||100)));
let appWindowScale=normalizeAppWindowScale((()=>{try{return localStorage.getItem(APP_WINDOW_SCALE_KEY)||100}catch{return 100}})());
function applyAppWindowScale(value,persist=false){
 appWindowScale=normalizeAppWindowScale(value);
 document.documentElement.style.setProperty('--rythm-app-window-scale',String(appWindowScale/100));
 if(persist){try{localStorage.setItem(APP_WINDOW_SCALE_KEY,String(appWindowScale))}catch{}}
 const slider=$('[data-app-window-scale]');
 const label=$('#appWindowScaleValue');
 if(slider)slider.value=String(appWindowScale);
 if(label)label.textContent=appWindowScale+'%';
}
applyAppWindowScale(appWindowScale,false);
let lastTrendingTracks=[];
let showAllTrending=false;
let activeDiscoverHandlers=null;
let discoverObserver=null;
let artistRailMotionCleanup=null;
let homeHeroArtworkTimer=null;
let activeTop10Index=0;
let isPlaylistQueue=false;
let activePlaylistQueueId='';
let lastLibraryRoute=(()=>{try{const route=localStorage.getItem('rythm.lastLibraryRoute.v1')||'#library';return /^#(?:library(?:\/(?:likes|recent))?|pl\/[a-z0-9_-]+)$/i.test(route)?route:'#library'}catch{return '#library'}})();
let swRegistration=null, waitingSw=null;
let storageStatus={persisted:false,usageMB:0,quotaMB:0,checked:false,supported:typeof navigator!=='undefined'&&!!navigator.storage};
let crossfadeInProgress=false, crossfadeTimer=null, deckBBlobUrl=null, crossfadeTargetIdx=-1, crossfadeSrc='', crossfadeTargetIsHls=false, crossfadeBlockedTargetId='';
let lastAccentArt='', lastBackdropArt='', activeNpBgLayer='A';
let lastMediaTrackKey='', lastPositionSyncMs=0;
const AUDIO_ACCEPT='audio/*,.mp3,.mpga,.mpeg,.m4a,.m4b,.m4p,.m4r,.aac,.wav,.wave,.flac,.ogg,.oga,.opus,.webm,.aiff,.aif,.aifc,.caf,.alac,.amr,.awb,.wma,.3gp,.3ga,.ac3,.mp4,.spx';
let currentLyrics={trackId:'',record:null,lines:[],isSynced:false,isEstimated:false,activeIndex:-1,loading:false};
let lyricsAutoScrollPausedUntil=0,lyricsReqSeq=0;
const DISCOVER_GENRES=[
 {name:'Pop',query:'Pop',c1:'#ff3d7f',c2:'#8a2be2',tag:'Chart hits & hooks'},
 {name:'Hip-Hop / Rap',query:'Hip-Hop/Rap',c1:'#f97316',c2:'#dc2626',tag:'Bars, beats & flow'},
 {name:'Electronic',query:'Electronic',c1:'#06b6d4',c2:'#2563eb',tag:'House, synth & club'},
 {name:'Afrobeats',query:'Afrobeats',c1:'#f59e0b',c2:'#15803d',tag:'Global rhythm wave'},
 {name:'R&B / Soul',query:'R&B/Soul',c1:'#ec4899',c2:'#6d28d9',tag:'Velvet late nights'},
 {name:'Chill',query:'Chill',c1:'#14b8a6',c2:'#0f766e',tag:'Soft & dreamy'},
 {name:'Lo-Fi',query:'Lo-Fi',c1:'#8b5cf6',c2:'#312e81',tag:'Focus & study beats'},
 {name:'Rock',query:'Rock',c1:'#ef4444',c2:'#7f1d1d',tag:'Guitars & anthems'},
 {name:'Jazz',query:'Jazz',c1:'#eab308',c2:'#78350f',tag:'Warm brass & keys'},
 {name:'Indie',query:'Indie',c1:'#6366f1',c2:'#4338ca',tag:'Alternative gems'},
 {name:'Reggae',query:'Reggae',c1:'#22c55e',c2:'#ca8a04',tag:'Sun-soaked grooves'},
 {name:'Classical',query:'Classical',c1:'#64748b',c2:'#1e293b',tag:'Timeless orchestral'}
];
const HOME_MOODS=[
 {name:"Dreamy",genre:"Chill",tag:"Soft, weightless sounds",c1:"#a9b8ff",c2:"#d88fc9"},
 {name:"Late night",genre:"R&B/Soul",tag:"Slow-burn soul and velvet",c1:"#e08aaf",c2:"#62407d"},
 {name:"High energy",genre:"Electronic",tag:"Pulse, movement and bass",c1:"#62c9d8",c2:"#3359c9"},
 {name:"Feel good",genre:"Pop",tag:"Bright hooks and big moods",c1:"#ffb15d",c2:"#e94c72"},
 {name:"Focus",genre:"Lo-Fi",tag:"Beats for your own space",c1:"#9c8de8",c2:"#45478e"},
 {name:"Guitars",genre:"Rock",tag:"Strings, riffs and anthems",c1:"#e97865",c2:"#793d4f"}
];
function applyAppearanceTokens(effective=resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),persist=false){
 const rootStyle=document.documentElement.style;
 const glass=computeGlassTokens(currentGlassMode,currentGlassIntensity,effective);
 rootStyle.setProperty('--shell-bg',glass.shellBg);
 rootStyle.setProperty('--card-glass-bg',glass.cardGlassBg);
 rootStyle.setProperty('--glass-bg',glass.glassBg);
 rootStyle.setProperty('--glass-bg-hover',glass.glassBgHover);
 rootStyle.setProperty('--glass-bg-elevated',glass.glassBgElevated);
 rootStyle.setProperty('--shell-blur',glass.shellBlurCss);
 rootStyle.setProperty('--card-blur',glass.cardBlurCss);
 rootStyle.setProperty('--glass-blur',glass.glassBlurCss);
 rootStyle.setProperty('--glass-blur-subtle',glass.glassBlurSubtleCss);
 rootStyle.setProperty('--scrim',computeWallpaperScrim(effective,currentBgClarity));
 rootStyle.setProperty('--wallpaper-dark',resolveWallpaperCssValue('dark',darkWallpaperChoice,darkCustomWallpaper));
 rootStyle.setProperty('--wallpaper-light',resolveWallpaperCssValue('light',lightWallpaperChoice,lightCustomWallpaper));
 if(persist){
  try{
   localStorage.setItem(GLASS_INTENSITY_STORAGE_KEY,String(currentGlassIntensity));
   localStorage.setItem(BG_CLARITY_STORAGE_KEY,String(currentBgClarity));
   localStorage.setItem(BG_DARK_STORAGE_KEY,darkWallpaperChoice);
   localStorage.setItem(BG_LIGHT_STORAGE_KEY,lightWallpaperChoice);
  }catch{}
 }
}
function applyTheme(mode=currentThemeMode,glass=currentGlassMode,persist=false){
 currentThemeMode=normalizeThemeMode(mode);
 currentGlassMode=normalizeGlassMode(glass);
 const effective=resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true);
 document.documentElement.dataset.themeMode=currentThemeMode;
 document.documentElement.dataset.theme=effective;
 document.documentElement.dataset.glass=currentGlassMode;
 applyAppearanceTokens(effective,persist);
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.setAttribute('content',effective==='light'?'#eef3f7':'#0b0b12');
 const statusLabel=$('#themeStatusLabel');
 if(statusLabel)statusLabel.textContent=`${formatThemeLabel(currentThemeMode)} theme`;
 if(persist){
  try{localStorage.setItem(THEME_STORAGE_KEY,currentThemeMode);localStorage.setItem(GLASS_STORAGE_KEY,currentGlassMode)}catch{}
 }
}
themeMedia?.addEventListener?.('change',()=>{if(currentThemeMode==='system')applyTheme('system',currentGlassMode,false)});
applyTheme(currentThemeMode,currentGlassMode,false);
function renderCdCover(playlist,extraClass=''){
 const art=getPlaylistCoverArt(playlist)||'./images/discover-no-art.webp';
 const safeArt=esc(art);
 return `<div class="cd-cover ${esc(extraClass)}" role="img" aria-label="${esc(playlist?.name||'Playlist')} cover"><img class="cd-case-base" src="./images/playlist-cd-case.jpeg" alt="" loading="lazy"><img class="cd-disc-art" src="${safeArt}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='./images/discover-no-art.webp'"><img class="cd-case-overlay" src="./images/playlist-cd-case.jpeg" alt="" loading="lazy"><span class="cd-sheen" aria-hidden="true"></span></div>`;
}
function syncPlaylistAtmosphere(playlist,pageEl){
 if(!playlist||!pageEl)return;
 const art=getPlaylistCoverArt(playlist);
 const safeArt=art?safeCssUrl(art):'';
 if(safeArt)pageEl.style.setProperty('--pl-cover-image',`url("${safeArt}")`);
 const playlistId=String(playlist.id||'');
 extractDominantColorFromImage(art).then(color=>{
  if(!pageEl.isConnected||pageEl.dataset.playlistId!==playlistId)return;
  pageEl.style.setProperty('--pl-accent-rgb',`${color.r}, ${color.g}, ${color.b}`);
  pageEl.style.setProperty('--pl-accent-color',color.hex||'#f97316');
 }).catch(()=>{});
}
function renderLikedSongsCdCover(){
 return '<div class="cd-cover liked-songs-cover" role="img" aria-label="Fixed red compact disc cover for Liked Songs"><img class="cd-case-base" src="./images/playlist-cd-case.jpeg" alt="" loading="lazy"><span class="liked-red-disc" aria-hidden="true"></span><img class="cd-case-overlay" src="./images/playlist-cd-case.jpeg" alt="" loading="lazy"><span class="cd-sheen" aria-hidden="true"></span></div>';
}
function renderSidebarPlaylists(){
 const mount=$('#sidePlaylists');if(!mount)return;
 const currentPl=location.hash.startsWith('#pl/')?location.hash.slice(4):'';
 if(!lib.playlists.length){
  mount.innerHTML='<p class="side-pl-empty">No playlists yet</p>';
  return;
 }
 mount.innerHTML=lib.playlists.map(p=>{
  const art=getPlaylistCoverArt(p);
  const thumb=art
   ? `<img class="side-pl-thumb" src="${esc(art)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
   : `<img class="side-pl-thumb" src="./images/playlist-cd-case.jpeg" alt="" loading="lazy">`;
  return `<div class="side-pl-item"><a class="side-pl-link ${currentPl===p.id?'on':''}" href="#pl/${esc(p.id)}">${thumb}<span>${esc(p.name)}</span></a><button type="button" class="side-pl-del" data-side-del="${esc(p.id)}" aria-label="Delete playlist ${esc(p.name)}" title="Delete playlist"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg></button></div>`;
 }).join('');
}
function renderTopArtists(tracks=[]){
 const mount=$('#topArtists');if(!mount)return;
 const pool=mergeTrackPools(tracks,lib.local||[],lib.recent||[],lib.likes||[]);
 const artists=computePersonalizedTopArtists(pool,lib.stats||{},4);
 if(!artists.length){
  mount.innerHTML='<p class="note">Play or discover tracks to see trending artists.</p>';
  return;
 }
 mount.innerHTML=artists.map((entry,idx)=>{
  const thumb=entry.art
   ? `<span class="artist-thumb-wrap"><span class="artist-thumb-fallback" aria-hidden="true">♪</span><img class="artist-thumb" src="${esc(entry.art)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>`
   : `<span class="artist-thumb-wrap"><span class="artist-thumb-fallback" aria-hidden="true">♪</span></span>`;
  const sub=entry.plays>0?`${entry.plays} ${entry.plays===1?'play':'plays'}${entry.hasLocal?' · Library':''}`:`${entry.count} ${entry.count===1?'track':'tracks'}`;
  return `<button type="button" class="artist-row" data-artist-search="${esc(entry.artist)}">${thumb}<span class="artist-meta"><strong>${esc(entry.artist)}</strong><span>${sub}</span></span><span class="artist-rank">${formatRank(idx)}</span></button>`;
 }).join('');
}
const clock=s=>isFinite(s)?`${s/60|0}:${String(s%60|0).padStart(2,'0')}`:'0:00';
const toast=m=>{$('#toast').textContent=m;clearTimeout(toast.t);toast.t=setTimeout(()=>$('#toast').textContent='',3500)};
const dbp=new Promise((ok,no)=>{const r=indexedDB.open('rythm',3);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('kv'))d.createObjectStore('kv');if(!d.objectStoreNames.contains('files'))d.createObjectStore('files');if(!d.objectStoreNames.contains('incomingShares'))d.createObjectStore('incomingShares',{keyPath:'id'});if(!d.objectStoreNames.contains('lookups'))d.createObjectStore('lookups')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(store,mode,fn)=>{const db=await dbp;return new Promise((ok,no)=>{const t=db.transaction(store,mode),q=fn(t.objectStore(store));t.oncomplete=()=>ok(q.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error||new Error('Storage transaction aborted'))})};
let lib={likes:[],recent:[],local:[],playlists:[],queue:[],index:0,pos:0,volume:1,shuffle:false,repeat:'off',original:null,stats:{}};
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
let downloadsFolderTimer=null,downloadsFolderBusy=false;
const soundEffects=createAudioEffects(audio,toast,()=>audio);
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
 syncActiveLyric(time);
 syncMediaSession({track:cur(),playbackState:state.isPlaying?'playing':'paused',duration,currentTime:time,playbackRate:1,live:!!cur()?.live});
 paint();
}
function ensureAudioPlaybackSession(){
 if(typeof navigator!=='undefined'&&'audioSession'in navigator){
  try{if(navigator.audioSession.type!=='playback')navigator.audioSession.type='playback'}catch{}
 }
}
function playCurrentTrack(){
 const t=cur();
 if(!t)return;
 ensureAudioPlaybackSession();
 if(t.source==='apple-musickit'){
  if(activeAppleTrackId===t.id)return resumeAppleMusic().then(syncAppleProgress).catch(()=>load(true,0));
  return load(true,0);
 }
 if(!hasRythmPlayback(t))return toast('No direct audio source is attached to this item.');
 if(!audio.src||t.live)return load(true,lib.pos,t.activeCandidateIndex||0);
 return audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'));
}
function pauseCurrentTrack(){
 const t=cur();
 if(!t)return;
 cancelCrossfade();
 if(t.source==='apple-musickit')return pauseAppleMusic().catch(()=>toast('Apple Music pause failed.'));
 audio.pause();
}
function stopCurrentTrack(){
 const t=cur();
 if(!t)return;
 cancelCrossfade();
 if(t.source==='apple-musickit'){
  stopAppleProgressTimer();
  stopAppleMusic().catch(()=>{});
  syncMediaSession({track:t,playbackState:'paused',currentTime:0,duration:getAppleMusicSnapshot().duration,forcePosition:true});
  paint();
  return;
 }
 audio.pause();
 if(!t.live&&Number.isFinite(audio.duration)&&audio.duration>0){
  try{audio.currentTime=0}catch{}
 }
 lib.pos=0;
 syncMediaSession({track:t,playbackState:'paused',currentTime:0,duration:audio.duration,forcePosition:true});
 paint();
}
function seekCurrentTrack(targetSeconds){
 const t=cur();
 if(!t||t.live||!Number.isFinite(targetSeconds))return;
 cancelCrossfade();
 if(t.source==='apple-musickit'){
  const dur=Number(getAppleMusicSnapshot().duration)||0;
  const clamped=dur>0?Math.max(0,Math.min(dur,targetSeconds)):Math.max(0,targetSeconds);
  seekAppleMusic(clamped).then(()=>syncMediaSession({track:t,playbackState:isAppleMusicPlaying()?'playing':'paused',duration:dur,currentTime:clamped,forcePosition:true})).catch(()=>{});
  return;
 }
 const dur=Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:0;
 const clamped=dur>0?Math.max(0,Math.min(dur,targetSeconds)):Math.max(0,targetSeconds);
 try{audio.currentTime=clamped}catch{}
 lib.pos=clamped;
 syncMediaSession({track:t,playbackState:!audio.paused?'playing':'paused',duration:dur,currentTime:clamped,forcePosition:true});
}
function syncMediaSession({track=cur(),playbackState,duration,currentTime,playbackRate,live,forceMetadata=false,forcePosition=false}={}){
 if(!('mediaSession'in navigator))return;
 const isApple=track?.source==='apple-musickit';
 const dur=Number.isFinite(duration)?duration:(isApple?Number(getAppleMusicSnapshot().duration):audio.duration);
 const pos=Number.isFinite(currentTime)?currentTime:(isApple?Number(getAppleMusicSnapshot().currentTime):audio.currentTime);
 const rate=Number.isFinite(playbackRate)?playbackRate:(isApple?1:(audio.playbackRate||1));
 const isLive=live!==undefined?live:!!track?.live;
 const state=playbackState||(track?(isApple?(isAppleMusicPlaying()?'playing':'paused'):(!audio.paused?'playing':'paused')):'none');
 const trackKey=track?`${track.id}|${track.title||''}|${track.artist||''}|${track.album||''}|${track.art||''}`:'';
 const shouldUpdateMeta=forceMetadata||trackKey!==lastMediaTrackKey;
 const now=Date.now();
 const shouldUpdatePos=forcePosition||shouldUpdateMeta||now-lastPositionSyncMs>=1000;
 if(shouldUpdateMeta)lastMediaTrackKey=trackKey;
 if(shouldUpdatePos)lastPositionSyncMs=now;
 updateMediaSessionState(navigator.mediaSession,{
  track,
  baseHref:location.href,
  playbackState:state,
  duration:dur,
  currentTime:pos,
  playbackRate:rate,
  live:isLive,
  updateMetadata:shouldUpdateMeta,
  updatePosition:shouldUpdatePos
 });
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

function switchPrimaryAudioElement(next){
 if(!next||next===audio)return;
 const outgoing=audio;
 try{unbindPrimaryAudioEvents(outgoing)}catch{}
 audio=next;deckB=outgoing;
 audio.id='audio';deckB.id='audioDeckB';
 bindPrimaryAudioEvents(audio);
 audio.volume=lib.volume;
}
function replaceSpareAudioDeck(){
 const old=deckB,fresh=document.createElement('audio');
 fresh.id='audioDeckB';fresh.preload='metadata';fresh.volume=audio?.volume??lib.volume;fresh.muted=!!audio?.muted;
 if(old?.parentNode)old.replaceWith(fresh);else document.body.append(fresh);
 deckB=fresh;
}
async function load(play=true,at=0,candidateIndex=0){
 cancelCrossfade();
 const t=cur(), id=++loadId; if(!t)return;
 if(play)ensureAudioPlaybackSession();
 audio.volume=lib.volume;
 document.body.classList.remove('youtube-active','embedded-active');
 if(t.source==='apple-musickit'){
  destroyHls();stopAppleProgressTimer();audio.pause();audio.removeAttribute('src');audio.load();activeAppleTrackId=t.id;appleWasPlaying=false;appleLastPosition=0;appleEndHandledId='';lib.pos=0;
  try{
   if(play){await playAppleMusicTrack(t,{proxyBaseUrl:String(window.RYTHM_CONFIG?.PROXY_BASE_URL||''),storefront:'ug'});if(id!==loadId)return;startAppleProgressTimer();}
  }catch(error){if(id!==loadId)return;activeAppleTrackId='';toast('Apple Music needs browser authorization and an eligible Apple Music subscription. '+String(error?.message||'').slice(0,140));paint();return;}
  syncMediaSession({track:t,playbackState:play?'playing':'paused',duration:t.duration||0,currentTime:0,forceMetadata:true,forcePosition:true});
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
  if(blobUrl)URL.revokeObjectURL(blobUrl);
  const typed=f.type&&f.type.startsWith('audio/')?f:new Blob([f],{type:inferAudioMimeType(f)});
  src=blobUrl=URL.createObjectURL(typed);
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
 // Keep a native, unprocessed deck available for streams that the browser will not expose to Web Audio.
 if(!soundEffects.canProcessSource(src)&&soundEffects.isAttached(audio)&&deckB){
  audio.pause();
  if(soundEffects.isAttached(deckB))replaceSpareAudioDeck();
  switchPrimaryAudioElement(deckB);
 }
 if(soundEffects.isEnabled()&&soundEffects.canProcessSource(src)){
  try{soundEffects.attachCurrentAudio(src)}catch(error){console.warn('[Rythm EQ]',error)}
 }
 lib.pos=at;
 try{
  if(t.isHls)await attachHlsStream(src,play,at,id);
  else{
   audio.src=src;
   if(at&&!t.live)audio.addEventListener('loadedmetadata',()=>{if(id===loadId)audio.currentTime=at},{once:true});
   if(play)audio.play().catch(()=>toast('Playback could not start. Trying another available stream.'));
  }
 }catch(error){if(id===loadId)toast(error?.message||'This stream could not be attached to the Rythm player.')}
 if(play&&!isTransientTrack(t)){
  lib.recent=[t,...lib.recent.filter(x=>x.id!==t.id)].slice(0,50);
  if(!t.live){lib.stats=recordTrackPlay(lib.stats,t.id);renderTopArtists(lastTrendingTracks)}
 }
 syncMediaSession({track:t,playbackState:play?'playing':'paused',duration:t.duration||0,currentTime:at,forceMetadata:true,forcePosition:true});
 paint();save();loadLyricsForCurrentTrack(t,{allowAutoFetch:play&&autoLyricsEnabled})
}
const lyricsKey=trackId=>'lyrics:'+String(trackId||'');
function updateLyricsBadge(){
 const badge=$('#lyricsSyncBadge'),clearBtn=$('#lyricsClearBtn'),srcLabel=$('#lyricsSourceLabel');
 if(!badge)return;
 if(currentLyrics.loading){badge.hidden=false;badge.textContent='Searching…';badge.className='lyrics-sync-badge is-loading';return}
 if(currentLyrics.record&&currentLyrics.lines.length){
  badge.hidden=false;
  badge.textContent=currentLyrics.isSynced?'Synced':'Auto-timed';
  badge.className='lyrics-sync-badge '+(currentLyrics.isSynced?'is-synced':'is-estimated');
  if(clearBtn)clearBtn.hidden=false;
  if(srcLabel)srcLabel.textContent=[currentLyrics.record.source,currentLyrics.isSynced?'Synced LRC':'Timing estimated'].filter(Boolean).join(' · ');
 }else{
  badge.hidden=true;
  if(clearBtn)clearBtn.hidden=true;
  if(srcLabel)srcLabel.textContent='';
 }
}
function syncLyricsCardState(){
 const card=$('#npLyricsCard'),content=$('#lyricsContent'),hint=$('#lyricsStatusHint'),form=$('#lyricsQueryForm'),qInput=$('#lyricsQuickInput');
 const hasLines=currentLyrics.lines.length>0;
 const searching=!!currentLyrics.loading;
 const formOpen=!!(form&&!form.hidden);
 const quickSearch=$('#lyricsQuickSearch'),lyricsActions=$('#npLyricsCard .np-lyrics-actions');
 if(quickSearch)quickSearch.hidden=hasLines;
 if(lyricsActions)lyricsActions.hidden=false;
 if(card){
  card.classList.toggle('has-lyrics',hasLines);
  card.classList.toggle('is-searching',searching);
  card.classList.toggle('has-query-open',formOpen);
 }
 if(hint){
  if(searching){hint.hidden=false;hint.textContent='Searching free lyrics sources (LRCLIB, lyrics.ovh)…'}
  else{hint.hidden=true;hint.textContent=''}
 }
 if(content){
  const shouldOpen=hasLines||formOpen;
  content.hidden=!shouldOpen;
  document.querySelectorAll('[data-player-lyrics]').forEach(el=>el.setAttribute('aria-expanded',String(shouldOpen)));
 }
 if(qInput&&!qInput.matches(':focus')){
  const t=cur();
  qInput.placeholder=t?'Search lyrics for '+(t.title||'this track')+'…':'Search lyrics…';
 }
}
function renderLyricsPanel(){
 const mount=$('#lyricsLines');
 updateLyricsBadge();
 const t=cur();
 const emptyMsg=currentLyrics.loading
  ? '<p class="lyrics-empty">Searching free lyrics sources (LRCLIB, lyrics.ovh)…</p>'
  : t
   ? '<p class="lyrics-empty">No lyrics saved for this track yet.</p><button type="button" class="cassette-lyrics-btn" data-lyrics-search>Search lyrics</button>'
   : '<p class="lyrics-empty">Play a song to view or search synced lyrics.</p>';
 if(currentLyrics.loading||!currentLyrics.lines.length){
  if(mount)mount.innerHTML='';
  syncLyricsCardState();
  return;
 }
 const linesHtml=currentLyrics.lines.map((line,i)=>`<button type="button" class="lyric-line ${i===currentLyrics.activeIndex?'active':i<currentLyrics.activeIndex?'past':''}" data-lyric-time="${line.time.toFixed(2)}" data-lyric-idx="${i}">${esc(line.text)}</button>`).join('');
 if(mount)mount.innerHTML=linesHtml;
 syncLyricsCardState();
 syncActiveLyric(currentPlaybackTime(),true);
}
function currentPlaybackTime(){
 return cur()?.source==='apple-musickit'?(getAppleMusicSnapshot()?.currentTime||0):(audio.currentTime||0);
}
function syncActiveLyric(time=currentPlaybackTime(),forceScroll=false){
 if(!currentLyrics.lines.length)return;
 const next=findActiveLyricIndex(currentLyrics.lines,time);
 if(!forceScroll&&next===currentLyrics.activeIndex)return;
 currentLyrics.activeIndex=next;
 const updateContainer=(mount,scrollEl,anchorRatio)=>{
  if(!mount)return;
  mount.querySelectorAll('.lyric-line').forEach((el,i)=>{
   el.classList.toggle('active',i===next);
   el.classList.toggle('past',next>=0&&i<next);
  });
  if(next>=0&&(forceScroll||Date.now()>lyricsAutoScrollPausedUntil)){
   const activeEl=mount.querySelector(`.lyric-line[data-lyric-idx="${next}"]`);
   if(activeEl&&scrollEl&&!scrollEl.hidden){
    const top=activeEl.offsetTop-mount.offsetTop-(scrollEl.clientHeight*anchorRatio)+(activeEl.offsetHeight/2);
    scrollEl.scrollTo({top:Math.max(0,top),behavior:forceScroll?'auto':'smooth'});
   }
  }
 };
 updateContainer($('#lyricsLines'),$('#lyricsContent'),0.36);
}
async function loadLyricsForCurrentTrack(t=cur(),{allowAutoFetch=false}={}){
 const seq=++lyricsReqSeq;
 if(!t){currentLyrics={trackId:'',record:null,lines:[],isSynced:false,isEstimated:false,activeIndex:-1,loading:false};renderLyricsPanel();return}
 if(currentLyrics.trackId===t.id&&currentLyrics.record){syncActiveLyric(currentPlaybackTime(),true);return}
 currentLyrics={trackId:t.id,record:null,lines:[],isSynced:false,isEstimated:false,activeIndex:-1,loading:false};
 let savedRecord=null;
 try{savedRecord=await tx('kv','readonly',s=>s.get(lyricsKey(t.id)))}catch{}
 if(seq!==lyricsReqSeq||cur()?.id!==t.id)return;
 if(savedRecord&&(savedRecord.syncedLyrics||savedRecord.plainLyrics)){
  const dur=Number(t.duration)||(isFinite(audio.duration)?audio.duration:0)||Number(savedRecord.duration)||0;
  const built=buildLyricsLines(savedRecord,dur);
  currentLyrics={trackId:t.id,record:savedRecord,...built,activeIndex:-1,loading:false};
  renderLyricsPanel();
  return;
 }
 renderLyricsPanel();
 if(allowAutoFetch&&navigator.onLine&&t.live!==true){
  searchAndSaveLyrics(t,{silent:true});
 }
}
async function searchAndSaveLyrics(t=cur(),{overrideArtist='',overrideTitle='',silent=false,openPanel=false}={}){
 if(!t){if(!silent)toast('Play a song first to search lyrics.');return}
 if(t.live){if(!silent)toast('Lyrics search is not available for live radio stations.');return}
 if(!navigator.onLine){if(!silent)toast('You are offline. Connect to search lyrics.');return}
 if(openPanel){
  const content=$('#lyricsContent');
  if(content&&content.hidden){content.hidden=false;document.querySelectorAll('[data-player-lyrics]').forEach(el=>el.setAttribute('aria-expanded','true'))}
 }
 const seq=++lyricsReqSeq;
 currentLyrics={...currentLyrics,trackId:t.id,loading:true};
 renderLyricsPanel();
 const duration=Number(t.duration)||(isFinite(audio.duration)&&audio.duration>0?audio.duration:0);
 const result=await fetchLyricsForTrack({...t,duration},{overrideArtist,overrideTitle});
 if(seq!==lyricsReqSeq||cur()?.id!==t.id)return;
 if(!result){
  currentLyrics={trackId:t.id,record:null,lines:[],isSynced:false,isEstimated:false,activeIndex:-1,loading:false};
  renderLyricsPanel();
  if(!silent)toast('No matching lyrics found. Try editing the artist or title.');
  return;
 }
 try{await tx('kv','readwrite',s=>s.put(result,lyricsKey(t.id)))}catch{}
 const built=buildLyricsLines(result,duration||result.duration||0);
 currentLyrics={trackId:t.id,record:result,...built,activeIndex:-1,loading:false};
 renderLyricsPanel();
 if(!silent)toast(built.isSynced?'Synced lyrics saved for this song!':'Lyrics saved (auto-timed to song length).');
}
async function clearSavedLyrics(t=cur()){
 if(!t)return;
 try{await tx('kv','readwrite',s=>s.delete(lyricsKey(t.id)))}catch{}
 currentLyrics={trackId:t.id,record:null,lines:[],isSynced:false,isEstimated:false,activeIndex:-1,loading:false};
 renderLyricsPanel();
 toast('Saved lyrics cleared');
}
function cancelCrossfade(){
 if(crossfadeTimer){clearInterval(crossfadeTimer);crossfadeTimer=null}
 crossfadeInProgress=false;crossfadeTargetIdx=-1;crossfadeSrc='';crossfadeTargetIsHls=false;
 if(deckB){try{deckB.pause();deckB.removeAttribute('src');deckB.load()}catch{}}
 if(deckBBlobUrl){try{URL.revokeObjectURL(deckBBlobUrl)}catch{}deckBBlobUrl=null}
 if(audio)audio.volume=lib.volume;
}
function getNextQueueIndex(){
 if(lib.repeat==='one')return -1;
 if(lib.index<lib.queue.length-1)return lib.index+1;
 if(lib.repeat==='all'&&lib.queue.length>1)return 0;
 return -1;
}
async function resolveAudioSourceForDeck(track){
 if(!track||track.live||track.source==='apple-musickit'||!hasRythmPlayback(track))return null;
 if(track.source==='local'){
  const f=await tx('files','readonly',s=>s.get(track.id));
  if(!f)return null;
  const typed=f.type&&f.type.startsWith('audio/')?f:new Blob([f],{type:inferAudioMimeType(f)});
  const url=URL.createObjectURL(typed);
  return {src:url,isBlob:true,isHls:false};
 }
 if(Array.isArray(track.streamCandidates)&&track.streamCandidates.length){
  const preferredIndex=Number.isInteger(track.activeCandidateIndex)?track.activeCandidateIndex:0;
  const candidateIndex=track.streamCandidates[preferredIndex]?.streamUrl?preferredIndex:track.streamCandidates.findIndex(item=>item.streamUrl);
  const cand=candidateIndex>=0?track.streamCandidates[candidateIndex]:null;
  if(cand)return {
   src:cand.streamUrl,isBlob:false,isHls:cand.isHls===true,candidateIndex,
   providerId:cand.providerId,isEphemeral:cand.isEphemeral===true,attribution:cand.attribution
  };
 }
 return track.url?{src:track.url,isBlob:false,isHls:track.isHls===true}:null;
}
function finishMixBlendCrossfade(resolved,finishIdx){
 if(!crossfadeInProgress)return;
 if(crossfadeTimer){clearInterval(crossfadeTimer);crossfadeTimer=null}
 const handoffTime=deckB.currentTime||0;
 const targetBlob=deckBBlobUrl;
 deckBBlobUrl=null;
 // Keep the incoming deck running; only rotate which element is the primary deck.
 const outgoingDeck=audio;
 const incomingDeck=deckB;
 unbindPrimaryAudioEvents(outgoingDeck);
 audio=incomingDeck;
 deckB=outgoingDeck;
 audio.id='audio';
 deckB.id='audioDeckB';
 bindPrimaryAudioEvents(audio);
 deckB.pause();deckB.removeAttribute('src');deckB.load();deckB.volume=0;
 if(blobUrl&&blobUrl!==targetBlob)URL.revokeObjectURL(blobUrl);
 blobUrl=targetBlob||null;
 audio.volume=lib.volume;
 if(soundEffects.isEnabled()&&soundEffects.canProcessSource(resolved.src)){
  try{soundEffects.attachCurrentAudio(resolved.src)}catch(error){console.warn('[Rythm EQ]',error)}
 }
 crossfadeInProgress=false;crossfadeTargetIdx=-1;crossfadeSrc='';crossfadeTargetIsHls=false;
 lib.index=finishIdx;lib.pos=handoffTime;
 const swapped=cur();
 if(swapped){
  activeTrackId=swapped.id;
  activeCandidateIndex=Number.isInteger(resolved.candidateIndex)?resolved.candidateIndex:-1;
  if(activeCandidateIndex>=0){
   swapped.activeCandidateIndex=activeCandidateIndex;
   swapped.activeSource=resolved.providerId;
   swapped.url=resolved.src;
   swapped.isHls=resolved.isHls===true;
   swapped.isEphemeral=resolved.isEphemeral===true;
   swapped.activeAttribution=resolved.attribution||resolved.providerId;
  }
 }
 if(swapped&&!isTransientTrack(swapped)){
  lib.recent=[swapped,...lib.recent.filter(x=>x.id!==swapped.id)].slice(0,50);
  if(!swapped.live){lib.stats=recordTrackPlay(lib.stats,swapped.id);renderTopArtists(lastTrendingTracks)}
 }
 if(swapped)syncMediaSession({track:swapped,playbackState:'playing',duration:swapped.duration||0,currentTime:handoffTime,forceMetadata:true,forcePosition:true});
 paint();save();loadLyricsForCurrentTrack(swapped,{allowAutoFetch:autoLyricsEnabled});
}
async function startMixBlendCrossfade(fadeSeconds){
 if(!deckB||crossfadeInProgress||!mixBlendEnabled||cur()?.isHls||hlsController)return;
 const nextIdx=getNextQueueIndex();
 if(nextIdx<0||nextIdx===lib.index)return;
 const nextTrack=lib.queue[nextIdx];
 if(!nextTrack||nextTrack.live||nextTrack.source==='apple-musickit'||nextTrack.isHls||crossfadeBlockedTargetId===nextTrack.id)return;
 crossfadeInProgress=true;crossfadeTargetIdx=nextIdx;
 try{
  const resolved=await resolveAudioSourceForDeck(nextTrack);
  if(!resolved||resolved.isHls||!crossfadeInProgress||crossfadeTargetIdx!==nextIdx){
   if(resolved?.isBlob)try{URL.revokeObjectURL(resolved.src)}catch{}
   cancelCrossfade();return;
  }
  if(soundEffects.isAttached(deckB)&&!soundEffects.canProcessSource(resolved.src)){
   crossfadeBlockedTargetId=nextTrack.id;cancelCrossfade();return;
  }
  if(deckBBlobUrl)URL.revokeObjectURL(deckBBlobUrl);
  deckBBlobUrl=resolved.isBlob?resolved.src:null;
  crossfadeSrc=resolved.src;crossfadeTargetIsHls=resolved.isHls;
  deckB.preload='auto';deckB.src=resolved.src;deckB.currentTime=0;deckB.volume=0;deckB.muted=audio.muted;
  await deckB.play();
  if(!crossfadeInProgress||crossfadeTargetIdx!==nextIdx){cancelCrossfade();return}
  const remainingNow=Number.isFinite(audio.duration)?Math.max(0,audio.duration-audio.currentTime):Math.max(0,fadeSeconds);
  const baseVol=lib.volume;
  if(audio.ended||remainingNow<=0.12){
   deckB.volume=baseVol;
   finishMixBlendCrossfade(resolved,nextIdx);
   return;
  }
  const totalMs=Math.max(120,Math.min(Math.max(120,fadeSeconds*1000),remainingNow*1000));
  const startAt=Date.now();
  crossfadeTimer=setInterval(()=>{
   if(!crossfadeInProgress||crossfadeTargetIdx!==nextIdx){
    clearInterval(crossfadeTimer);crossfadeTimer=null;return;
   }
   const ratio=Math.min(1,(Date.now()-startAt)/totalMs);
   const fadeOut=Math.cos(ratio*Math.PI*0.5)*baseVol;
   const fadeIn=Math.sin(ratio*Math.PI*0.5)*baseVol;
   audio.volume=Math.max(0,Math.min(1,fadeOut));
   deckB.volume=Math.max(0,Math.min(1,fadeIn));
   if(ratio>=1)finishMixBlendCrossfade(resolved,nextIdx);
  },30);
 }catch{cancelCrossfade()}
}
function updateNpArtworkBackdrop(art=''){
 const safeArt=safeCssUrl(art);
 if(safeArt===lastBackdropArt)return;
 lastBackdropArt=safeArt;
 const layerA=$('#npArtBgA'), layerB=$('#npArtBgB');
 if(!layerA||!layerB)return;
 if(!safeArt){
  layerA.classList.remove('is-active','has-art');
  layerB.classList.remove('is-active','has-art');
  layerA.style.backgroundImage='';
  layerB.style.backgroundImage='';
  return;
 }
 const incoming=activeNpBgLayer==='A'?layerB:layerA;
 const outgoing=activeNpBgLayer==='A'?layerA:layerB;
 activeNpBgLayer=activeNpBgLayer==='A'?'B':'A';
 incoming.style.backgroundImage=`url("${safeArt}")`;
 incoming.classList.add('has-art');
 incoming.classList.add('is-active');
 outgoing.classList.remove('is-active');
}
function applyTrackAccent(t){
 const np=$('#nowPlaying'), shell=$('#appShell');
 const art=t?.art||'';
 updateNpArtworkBackdrop(art);
 if(!np&&!shell)return;
 if(art===lastAccentArt)return;
 lastAccentArt=art;
 if(!art){
  np?.style.removeProperty('--np-accent');
  np?.style.removeProperty('--np-accent-rgb');
  shell?.style.setProperty('--playing-rgb','52, 211, 153');
  return;
 }
 extractDominantColorFromImage(art).then(col=>{
  if(lastAccentArt!==art||!col)return;
  np?.style.setProperty('--np-accent',col.hex);
  np?.style.setProperty('--np-accent-rgb',`${col.r}, ${col.g}, ${col.b}`);
  shell?.style.setProperty('--playing-rgb',`${col.r}, ${col.g}, ${col.b}`);
 }).catch(()=>{});
}
function ensureDesktopLyricsOpen(){
 syncLyricsCardState();
}
function mix(){const rest=lib.queue.splice(lib.index+1);for(let i=rest.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[rest[i],rest[j]]=[rest[j],rest[i]]}lib.queue.push(...rest)}
function playList(list,i=0,{fromPlaylist=false,playlistId=''}={}){isPlaylistQueue=!!fromPlaylist;activePlaylistQueueId=isPlaylistQueue?String(playlistId||''):'';lib.queue=[...list];lib.index=i;if(lib.shuffle){lib.original=[...list];mix()}load()}
const P={
 toggle(){
  if(!cur())return;
  ensureAudioPlaybackSession();
  if(cur().source==='apple-musickit'){
   if(isAppleMusicPlaying())return pauseAppleMusic().catch(()=>toast('Apple Music pause failed.'));
   if(activeAppleTrackId===cur().id)return resumeAppleMusic().then(syncAppleProgress).catch(()=>load(true,0));
   return load(true,0);
  }
  if(!hasRythmPlayback(cur()))return toast('No direct audio stream is attached to this item.');
  if(!audio.paused){cancelCrossfade();return audio.pause()}
  if(!audio.src||cur().live)return load(true,lib.pos,cur().activeCandidateIndex||0);
  audio.play().catch(()=>toast('Playback could not start. Tap Play to retry.'));
 },
 next(auto){
  if(!lib.queue.length)return;
  crossfadeBlockedTargetId='';
  ensureAudioPlaybackSession();
  cancelCrossfade();
  if(auto===true&&lib.repeat==='one'){
   if(cur()?.source==='apple-musickit')return seekAppleMusic(0).then(()=>resumeAppleMusic()).catch(()=>toast('Could not restart this Apple Music track.'));
   audio.currentTime=0;
   syncMediaSession({track:cur(),currentTime:0,forcePosition:true});
   return audio.play();
  }
  if(lib.index<lib.queue.length-1)lib.index++;else if(lib.repeat==='all')lib.index=0;else return;
  load();
 },
 prev(){
  if(!lib.queue.length||!cur())return;
  ensureAudioPlaybackSession();
  cancelCrossfade();
  if(cur().source==='apple-musickit'){
   if(getAppleMusicSnapshot().currentTime>3)return seekAppleMusic(0).then(()=>syncMediaSession({track:cur(),currentTime:0,forcePosition:true})).catch(()=>toast('Could not seek this Apple Music track.'));
  }else if(audio.currentTime>3&&!cur().live){
   audio.currentTime=0;
   syncMediaSession({track:cur(),currentTime:0,forcePosition:true});
   return;
  }
  lib.index=lib.index?lib.index-1:lib.queue.length-1;
  load();
 },
 shuffle(){if(!cur())return toast('Play something first');lib.shuffle=!lib.shuffle;if(lib.shuffle){lib.original=[...lib.queue];mix()}else if(lib.original){const id=cur().id;lib.queue=lib.original;lib.index=Math.max(0,lib.queue.findIndex(t=>t.id===id))}paint();save()},
 repeat(){lib.repeat={off:'all',all:'one',one:'off'}[lib.repeat];paint();save()},
 mute(){if(cur()?.source==='apple-musickit'){appleMuted=!appleMuted;setAppleMusicVolume(appleMuted?0:lib.volume);paint();return}audio.muted=!audio.muted;if(deckB)deckB.muted=audio.muted;paint()},
 like(t=cur()){if(!t)return;if(isTransientTrack(t))return toast('Apple Music and SoundCloud catalogue tracks are session-only in Rythm.');const i=lib.likes.findIndex(x=>x.id===t.id);i<0?lib.likes.unshift(t):lib.likes.splice(i,1);save();paint();toast(i<0?'Added to Liked songs':'Removed from Liked songs')},
 queue(){const panel=$('#queue');panel.hidden=!panel.hidden;panel.setAttribute('aria-hidden',String(panel.hidden));if(!panel.hidden)$('#queueItems').focus();paint()},
 equalizer(){if(cur()?.source==='apple-musickit')return toast('Apple Music protects its audio stream from external equalizer processing.');$('#eqDialog').showModal();soundEffects.refresh()}
};
function updateNowPlayingCdArtwork(art='',track=null){
 const image=$('#npCdDiscArt'),cover=$('#npCdCover');
 if(!image)return;
 const fallbackArt='./images/discover-no-art.webp';
 const next=track?String(art||fallbackArt).trim():'';
 if(cover)cover.setAttribute('aria-label',track?((track.title||'Current song')+' by '+(track.artist||'Unknown artist')+' compact disc'):'Current song compact disc');
 if(!next){
  image.dataset.artSrc='';
  image.removeAttribute('src');
  image.classList.remove('has-art');
  return;
 }
 if(image.dataset.artSrc===next)return;
 image.classList.remove('has-art');
 const loadArtwork=src=>{
  image.dataset.artSrc=src;
  image.onload=()=>{if(image.dataset.artSrc===src)image.classList.add('has-art')};
  image.onerror=()=>{
   if(image.dataset.artSrc!==src)return;
   if(src!==fallbackArt){loadArtwork(fallbackArt);return}
   image.classList.remove('has-art');
  };
  image.src=src;
 };
 loadArtwork(next);
}
function expandPlayer(){
 if(!cur())return toast('Choose a track first');
 $('#miniPlayer').hidden=true;$('#nowPlaying').hidden=false;
 if(window.innerWidth<960){
  const swipe=$('#npMediaSwipe');
  if(swipe)requestAnimationFrame(()=>swipe.scrollTo({left:swipe.clientWidth,behavior:'auto'}));
 }
 ensureDesktopLyricsOpen();
 const sc=$('.np-scroll');if(sc)sc.scrollTop=0;
}
function minimisePlayer(){$('#nowPlaying').hidden=true;$('#miniPlayer').hidden=false;}
function syncNowPlayingQueueCds(){
 const shelf=$('#npQueueCdShelf'),strip=$('#npQueueCdStrip');
 if(!shelf||!strip)return;
 const upcoming=lib.queue.slice(lib.index+1,lib.index+5).map((track,offset)=>({track,index:lib.index+offset+1}));
 shelf.hidden=!upcoming.length;
 if(!upcoming.length){strip.replaceChildren();return}
 const previous=[...strip.querySelectorAll('.np-queue-cd-item')];
 const before=new Map(previous.map(node=>[node,node.getBoundingClientRect()]));
 const used=new Set(),ordered=[];
 upcoming.forEach(({track,index})=>{
  let node=previous.find(item=>!used.has(item)&&item._npQueueTrack===track);
  const fresh=!node;
  if(!node){node=document.createElement('button');node.type='button';node.className='np-queue-cd-item is-entering';node._npQueueTrack=track;}
  used.add(node);
  node.dataset.npQueueIndex=String(index);
  node.setAttribute('aria-label','Play next: '+(track.title||'Unknown song')+' by '+(track.artist||'Unknown artist'));
  node.title=[track.title,track.artist].filter(Boolean).join(' · ');
  const art=String(track.art||track.coverArt||track.image||track.thumbnail||track.albumArt||'./images/discover-no-art.webp').trim(),renderKey=[art,track.title||'',track.artist||''].join('|');
  if(node.dataset.renderKey!==renderKey){
   node.dataset.renderKey=renderKey;
   node.innerHTML='<span class="cd-cover np-queue-cd-cover"><img class="cd-case-base" src="./images/playlist-cd-case.jpeg" alt="" draggable="false">'+
    '<img class="cd-disc-art np-queue-cd-disc-art has-art" src="'+esc(art)+'" alt="" loading="eager" decoding="async" fetchpriority="high" referrerpolicy="no-referrer">'+
    '<img class="cd-case-overlay" src="./images/playlist-cd-case.jpeg" alt="" draggable="false"><span class="cd-sheen" aria-hidden="true"></span></span>'+
    '<span class="np-queue-cd-caption"><b>'+String(index+1).padStart(2,'0')+'</b><span>'+esc(track.title||'Unknown track')+'</span></span>';
   const discArt=node.querySelector('.np-queue-cd-disc-art');
   if(discArt){
    discArt.onload=()=>discArt.classList.add('has-art');
    discArt.onerror=()=>{if(discArt.dataset.fallbackApplied!=='1'&&!discArt.src.endsWith('/discover-no-art.webp')){discArt.dataset.fallbackApplied='1';discArt.src='./images/discover-no-art.webp';discArt.classList.add('has-art');return}discArt.classList.add('has-art')};
    if(discArt.complete&&discArt.naturalWidth)discArt.classList.add('has-art');
   }
  }else{
   const rank=node.querySelector('.np-queue-cd-caption b');
   if(rank)rank.textContent=String(index+1).padStart(2,'0');
  }
  ordered.push({node,fresh});
 });
 previous.forEach(node=>{if(!used.has(node))node.remove()});
 ordered.forEach(item=>strip.append(item.node));
 ordered.forEach(({node,fresh})=>{
  const oldRect=before.get(node);
  if(oldRect){
   const nextRect=node.getBoundingClientRect(),dx=oldRect.left-nextRect.left;
   if(Math.abs(dx)>1){
    node.style.transition='none';node.style.transform='translate3d('+dx+'px,0,0) scale(.94)';
    node.getBoundingClientRect();
    requestAnimationFrame(()=>{node.style.transition='';node.style.transform=''});
   }
  }else if(fresh){
   node.style.opacity='0';node.style.transform='translate3d(15px,0,0) scale(.88)';
   requestAnimationFrame(()=>{node.style.transition='';node.style.opacity='';node.style.transform=''});
  }
 });
 const count=$('#npQueueCdCount');if(count)count.textContent=upcoming.length+' NEXT';
}
function paint(){
 const t=cur();
 const isPlayingNow=t?.source==='apple-musickit'?isAppleMusicPlaying():!audio.paused;
 const isActivePlayback=!!(t&&isPlayingNow);
 const appShell=$('#appShell');
 appShell?.classList.toggle('is-playing',isActivePlayback);
 const playlistPlaying=!!(isPlaylistQueue&&isActivePlayback);
 appShell?.classList.toggle('is-playlist-playing',playlistPlaying);
 document.querySelectorAll('[data-playlist-id]').forEach(el=>el.classList.toggle('is-queue-source',playlistPlaying&&el.dataset.playlistId===activePlaylistQueueId));
 $('#nowPlaying')?.classList.toggle('is-playing',isActivePlayback);
 syncNowPlayingQueueCds();
 if(t){
  $('#meta').innerHTML='<strong>'+esc(t.title)+'</strong><span>'+(t.live?'● LIVE · ':'')+esc(t.artist)+'</span>';
  const safeArt=safeCssUrl(t.art||'./images/discover-no-art.webp');
  updateNowPlayingCdArtwork(t.art||'',t);
  $('#art').style.backgroundImage=safeArt?'url("'+safeArt+'")':'';
  $('#npArt').style.backgroundImage=safeArt?'url("'+safeArt+'")':'';
  $('#npTitle').textContent=t.title||'Unknown title';
  $('#npArtist').textContent=[t.artist,t.album].filter(Boolean).join(' · ')||'Unknown artist';
  const providerCredit=$('#npProviderCredit');
  if(providerCredit){
   if(t.source==='soundcloud'&&t.page){
    providerCredit.hidden=false;providerCredit.href=t.page;
    providerCredit.innerHTML='<img src="'+esc(t.providerLogo||'')+'" alt="SoundCloud"><span>Uploaded by '+esc(t.uploader||t.artist)+' · Original track</span>';
   }else{providerCredit.hidden=true;providerCredit.removeAttribute('href');providerCredit.replaceChildren()}
  }
  $('#npSource').textContent=t.live?'LIVE RADIO':(t.source||'RYTHM PLAYER').toUpperCase();
  $('#seek').disabled=!!t.live;$('#npSeek').disabled=!!t.live;
  const editBtn=$('#npEditBtn');
  if(editBtn){editBtn.disabled=false;editBtn.textContent=t.source==='local'?'Edit song':'Edit song (local only)'}
  applyTrackAccent(t);
  if(currentLyrics.trackId!==t.id)loadLyricsForCurrentTrack(t,{allowAutoFetch:false});
 }else{
  $('#npTitle').textContent='Nothing playing';$('#npArtist').textContent='Choose a song to get started';
  $('#npSource').textContent='RYTHM PLAYER';$('#npArt').style.backgroundImage='';$('#art').style.backgroundImage='';
  updateNowPlayingCdArtwork('',null);
  const editBtn=$('#npEditBtn');if(editBtn)editBtn.disabled=true;
  applyTrackAccent(null);
  if(currentLyrics.trackId)loadLyricsForCurrentTrack(null);
 }
 const playing=isPlayingNow?'Ⅱ':'▶';$('#pp').textContent=playing;$('#npPlay').textContent=playing;
 document.querySelectorAll('[data-p=shuffle]').forEach(b=>b.classList.toggle('on',lib.shuffle));
 document.querySelectorAll('[data-p=repeat]').forEach(b=>{b.textContent=lib.repeat==='off'?'↻':lib.repeat==='one'?'↻¹':'↻∞';b.classList.toggle('on',lib.repeat!=='off')});
 document.querySelectorAll('[data-p=mute]').forEach(b=>b.classList.toggle('on',t?.source==='apple-musickit'?appleMuted:audio.muted));
 document.querySelectorAll('[data-p=like]').forEach(b=>{const liked=lib.likes.some(x=>x.id===t?.id);b.textContent=b.closest('.np-tools')?(liked?'♥ Like':'♡ Like'):b.closest('.np-more-menu')?(liked?'♥ Liked':'♡ Like track'):(liked?'♥':'♡');b.classList.toggle('on',liked)});
 document.querySelectorAll('[data-id]').forEach(e=>e.classList.toggle('on',e.dataset.id===t?.id));
 renderSidebarPlaylists();
 const syncBtn=$('#queueSyncBtn');
 if(syncBtn)syncBtn.hidden=!(mixBlendEnabled&&lib.queue.length>=2);
 if(!$('#queue').hidden)$('#queueItems').innerHTML=lib.queue.length
  ? (mixBlendEnabled?'<p class="queue-flow-note">Mix &amp; Blend active ('+mixBlendSeconds+'s crossfade) — tap <strong>Rythm Flow</strong> above to match vibes.</p>':'')+'<button class="queue-clear" data-q="clear">Clear upcoming</button>'+lib.queue.map((x,i)=>'<div class="row queue-row '+(i===lib.index?'on':'')+'"><div data-q="'+i+'" role="button" tabindex="0"><strong>'+esc(x.title)+'</strong><span>'+esc(x.artist)+'</span><small class="queue-source">'+(x.source==='local'?'Local Library':'Rythm')+'</small></div><button data-r="'+i+'" aria-label="Remove '+esc(x.title)+' from queue">×</button></div>').join('')
  : '<p class="queue-empty">Your queue is empty.<br>Pick a track or station to start listening.</p>';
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
  const liked=lib.likes.some(x=>x.id===t.id);
  const menuItems=[];
  if(canPlay){
   if(!transient)menuItems.push('<button type="button" role="menuitem" data-a="like">'+(liked?'♥ Unlike':'♡ Like')+'</button>');
   menuItems.push('<button type="button" role="menuitem" data-a="queue">Add to queue</button>');
   if(!transient)menuItems.push('<button type="button" role="menuitem" data-a="add">Add to playlist</button>');
  }else if(action==='resolve'||action==='find-full'){
   menuItems.push('<button type="button" role="menuitem" data-a="'+action+'">Find playable version</button>');
  }
  if(t.download&&!transient)menuItems.push('<button type="button" role="menuitem" data-a="dl">Save to Library</button>');
  if(t.source==='local'){
   menuItems.push('<button type="button" role="menuitem" data-a="edit">Edit info</button>');
   menuItems.push('<button type="button" role="menuitem" data-a="export">Export file</button>');
   menuItems.push('<button type="button" role="menuitem" class="is-danger" data-a="forget">Delete file</button>');
  }
  if(pl){
   menuItems.push('<button type="button" role="menuitem" data-a="up">Move up</button>');
   menuItems.push('<button type="button" role="menuitem" data-a="down">Move down</button>');
   menuItems.push('<button type="button" role="menuitem" class="is-danger" data-a="drop">Remove from playlist</button>');
  }
  const moreMenu=menuItems.length?'<details class="music-result-more"><summary aria-label="More track options" title="More track options">⋮</summary><div class="music-result-more-menu" role="menu">'+menuItems.join('')+'</div></details>':'';
  const creditParts=[t.attribution,t.license].filter(Boolean);
  const details=creditParts.length?'<details class="result-details"><summary>Track details</summary><p>'+esc(creditParts.join(' · '))+'</p></details>':'';
  const soundCloudCredit=t.source==='soundcloud'&&t.page?'<a class="soundcloud-attribution" href="'+esc(t.page)+'" target="_blank" rel="noopener noreferrer"><img src="'+esc(t.providerLogo||'')+'" alt="SoundCloud"><span>Original track on SoundCloud</span></a>':'';
  const appleCredit=t.source==='apple-musickit'?'<span class="result-badge">Apple Music · subscriber playback</span>':'';
  return '<div class="row music-result" data-id="'+esc(t.id)+'" data-l="'+l+'" data-i="'+i+'">'+(t.art?'<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span><img src="'+esc(t.art)+'" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>':'<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span></span>')+'<div class="music-result-main" data-a="'+action+'" role="button" tabindex="0"><strong>'+esc(t.title)+'</strong><span>'+esc(t.artist)+(t.album?' · '+esc(t.album):'')+(t.duration?' · '+clock(t.duration):'')+'</span></div>'+badge+moreMenu+details+soundCloudCredit+appleCredit+'</div>';
 }).join(''):'<p class="note">No playable tracks found.</p>';
}
async function searchEverywhere(query){
 const result=await streamResolver.search(query);
 return {canonical:result.canonical,tracks:result.tracks||[],variants:result.variants||[],previews:result.previews||[],status:result.status||[]};
}
let renderId=0;
function trendingTableRows(list){
 const l=lists.push({list,pl:null})-1;
 if(!list.length)return '<p class="note">No playable tracks found.</p>';
 const isHome=(location.hash.slice(1)||'home').split('/')[0]==='home';
 const shown=(isHome&&!showAllTrending&&list.length>10)?list.slice(0,10):list;
 const rowsHtml=shown.map((t,i)=>{
  const liked=lib.likes.some(x=>x.id===t.id);
  const artHtml=t.art
   ? `<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span><img class="track-thumb-sm" src="${esc(t.art)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>`
   : `<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span></span>`;
  return `<div class="row track-table-row" data-id="${esc(t.id)}" data-l="${l}" data-i="${i}" data-a="play" role="button" tabindex="0"><span class="track-rank">${formatRank(i)}</span><div class="track-song-cell">${artHtml}<div class="track-title-cell"><strong>${esc(t.title)}</strong><span class="mobile-artist">${esc(t.artist)} · ${t.duration?clock(t.duration):'Stream'}</span></div></div><span class="track-artist-cell">${esc(t.artist)}</span><span class="track-time-cell">${t.duration?clock(t.duration):'--:--'}</span><div class="track-actions-cell"><button type="button" data-a="like" class="${liked?'on':''}" aria-label="${liked?'Unlike':'Like'} ${esc(t.title)}">${liked?'♥':'♡'}</button><button type="button" data-a="add" aria-label="Add ${esc(t.title)} to playlist" title="Add to playlist">+</button></div></div>`;
 }).join('');
 const toggle=(isHome&&list.length>10)?`<div class="trending-toggle-row"><button type="button" class="trending-toggle-btn" data-toggle-trending>${showAllTrending?'Show top 10':`Show all ${list.length} trending`}</button></div>`:'';
 return '<div class="table-head" aria-hidden="true"><span>#</span><span>Name Song</span><span>Artist</span><span>Time</span><span>Like</span></div>'+rowsHtml+toggle;
}
function renderAlbumStack(tracks){
 const artTracks=tracks.filter(t=>t&&t.art).slice(0,8);
 if(!artTracks.length)return '';
 const l=lists.push({list:artTracks,pl:null})-1;
 return `<section class="album-stack-section"><div class="shelf-heading"><div><span class="section-kicker">Your crate</span><h2>Quick spin</h2></div></div><div class="album-stack">${artTracks.map((t,i)=>`<button type="button" class="album-sleeve" data-l="${l}" data-i="${i}" data-a="play" aria-label="Play ${esc(t.title)} by ${esc(t.artist)}"><img src="${esc(t.art)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="album-sleeve-caption"><strong>${esc(t.title)}</strong><span>${esc(t.artist)}</span></span></button>`).join('')}</div></section>`;
}
function stopHomeHeroArtworkRotation(){
 if(homeHeroArtworkTimer){window.clearInterval(homeHeroArtworkTimer);homeHeroArtworkTimer=null}
}
function startHomeHeroArtworkRotation(tracks=[]){
 stopHomeHeroArtworkRotation();
 const front=$('#heroArtImg'),back=$('#heroArtNext');
 if(!front||!back)return;
 const seen=new Set();
 const covers=(tracks||[]).filter(t=>{
  const art=String(t?.art||'').trim();
  if(!art||seen.has(art))return false;
  seen.add(art);return true;
 }).slice(0,12).map(t=>String(t.art).trim());
 if(!covers.length){front.hidden=true;back.hidden=true;return}
 let active=front,inactive=back,index=0,changeToken=0;
 front.classList.remove('is-active');back.classList.remove('is-active');
 front.hidden=false;back.hidden=true;
 front.onload=()=>{front.classList.add('is-active');front.onload=null};
 front.onerror=()=>{front.hidden=true;front.onerror=null};
 front.src=covers[0];
 if(covers.length<2)return;
 index=1;
 homeHeroArtworkTimer=window.setInterval(()=>{
  if(!active.isConnected||!inactive.isConnected){stopHomeHeroArtworkRotation();return}
  const target=covers[index];index=(index+1)%covers.length;
  const token=++changeToken;
  inactive.onload=()=>{
   if(token!==changeToken||!inactive.isConnected)return;
   inactive.hidden=false;inactive.classList.add('is-active');active.classList.remove('is-active');
   const old=active;active=inactive;inactive=old;inactive.onload=null;inactive.hidden=true;
  };
  inactive.onerror=()=>{if(token===changeToken){inactive.onload=null;inactive.onerror=null}};
  inactive.classList.remove('is-active');inactive.hidden=false;inactive.src=target;
 },4000);
}
async function fill(sel,fn,renderer=rows){
 const id=renderId,el=$(sel);if(!el)return;
 el.innerHTML='<p class="note">Loading…</p>';
 try{
  const data=await fn();
  if(id===renderId){
   el.innerHTML=renderer(data);
   if(sel==='#audiusResults'&&Array.isArray(data)&&data.length){
    lastTrendingTracks=data;
    renderTopArtists(data);
    const heroTitle=$('#heroTrackTitle');
    if(heroTitle&&data[0]?.title)heroTitle.textContent='Top Song Of The Week';
    if(sel==='#audiusResults')startHomeHeroArtworkRotation(data);
   }
   paint();
  }
 }catch(e){
  if(id===renderId)el.innerHTML=`<p class="note">${esc(navigator.onLine?e.message:'You are offline')}. Try again shortly.</p>`;
 }
}
function disconnectDiscoverObserver(){
 if(discoverObserver){try{discoverObserver.disconnect()}catch{}discoverObserver=null}
 if(artistRailMotionCleanup){try{artistRailMotionCleanup()}catch{}artistRailMotionCleanup=null}
}
function attachDiscoverObserver(){
 disconnectDiscoverObserver();
 const targets=view.querySelectorAll('.discover-reveal');
 if(!targets.length)return;
 const reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(reduced||typeof IntersectionObserver==='undefined'){
  targets.forEach(el=>el.classList.add('is-inview'));
  return;
 }
 discoverObserver=new IntersectionObserver(entries=>{
  entries.forEach(entry=>{
   if(entry.isIntersecting){
    entry.target.classList.add('is-inview');
    discoverObserver?.unobserve(entry.target);
   }
  });
 },{rootMargin:'0px 0px -6% 0px',threshold:0.06});
 targets.forEach(el=>discoverObserver.observe(el));
}
function startArtistRailMotion(rail){
 if(!rail)return;
 if(artistRailMotionCleanup){artistRailMotionCleanup();artistRailMotionCleanup=null}
 let frame=0,lastTime=0,direction=1,paused=false,pointerHeld=false,resumeTimer=0,edgePauseUntil=0;
 rail.style.display='flex';
 rail.style.width='100%';
 rail.style.minWidth='0';
 rail.style.maxWidth='100%';
 rail.style.overflowX='auto';
 rail.style.scrollSnapType='none';
 rail.style.scrollBehavior='auto';
 const pause=()=>{paused=true;lastTime=0;window.clearTimeout(resumeTimer)};
 const resume=()=>{paused=false;lastTime=0;window.clearTimeout(resumeTimer)};
 const pauseBriefly=()=>{pause();resumeTimer=window.setTimeout(resume,850)};
 const onDown=()=>{pointerHeld=true;pause()};
 const onUp=()=>{pointerHeld=false;pauseBriefly()};
 const onWheel=()=>pauseBriefly();
 const onFocus=()=>pause();
 const onBlur=e=>{if(!rail.contains(e.relatedTarget))resume()};
 const onVisibility=()=>document.hidden?pause():resume();
 const onResize=()=>{lastTime=0};
 const tick=now=>{
  const max=Math.max(0,rail.scrollWidth-rail.clientWidth);
  if(max>8&&!paused&&!pointerHeld){
   if(!lastTime)lastTime=now;
   const elapsed=Math.min(50,now-lastTime);
   lastTime=now;
   if(now>=edgePauseUntil){
    const next=rail.scrollLeft+direction*38*elapsed/1000;
    if(next>=max-1){rail.scrollLeft=max;direction=-1;edgePauseUntil=now+500}
    else if(next<=1){rail.scrollLeft=0;direction=1;edgePauseUntil=now+500}
    else rail.scrollLeft=next;
   }
  }else lastTime=0;
  frame=window.requestAnimationFrame(tick);
 };
 rail.addEventListener('pointerdown',onDown);
 window.addEventListener('pointerup',onUp);
 window.addEventListener('pointercancel',onUp);
 rail.addEventListener('wheel',onWheel,{passive:true});
 rail.addEventListener('focusin',onFocus);
 rail.addEventListener('focusout',onBlur);
 window.addEventListener('resize',onResize,{passive:true});
 document.addEventListener('visibilitychange',onVisibility);
 frame=window.requestAnimationFrame(()=>{frame=window.requestAnimationFrame(tick)});
 artistRailMotionCleanup=()=>{
  window.cancelAnimationFrame(frame);window.clearTimeout(resumeTimer);
  rail.removeEventListener('pointerdown',onDown);
  window.removeEventListener('pointerup',onUp);
  window.removeEventListener('pointercancel',onUp);
  rail.removeEventListener('wheel',onWheel);
  rail.removeEventListener('focusin',onFocus);
  rail.removeEventListener('focusout',onBlur);
  window.removeEventListener('resize',onResize);
  document.removeEventListener('visibilitychange',onVisibility);
 };
}

function render(){
 stopHomeHeroArtworkRotation();
 disconnectDiscoverObserver();
 renderId++;lists=[];const [rawPage,arg]=(location.hash.slice(1)||'home').split('/');
 const page=rawPage==='providers'?'settings':rawPage;
 if(page==='library'){
  lastLibraryRoute=location.hash||'#library';
  try{localStorage.setItem('rythm.lastLibraryRoute.v1',lastLibraryRoute)}catch{}
 }else if(page==='pl'&&lib.playlists.some(playlist=>playlist.id===arg)){
  lastLibraryRoute='#pl/'+arg;
  try{localStorage.setItem('rythm.lastLibraryRoute.v1',lastLibraryRoute)}catch{}
 }
 if(rawPage==='providers')settingsTab='providers';
 const sharedMusicApi=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
 document.querySelectorAll('#sidebar a[data-route]').forEach(a=>{
  const r=a.dataset.route;
  const active=(page==='library'&&arg&&r===arg)||(page==='library'&&!arg&&r==='library')||(page==='pl'&&r==='library')||(page!=='library'&&page!=='pl'&&r===page);
  a.classList.toggle('on',active);
 });
 renderSidebarPlaylists();
 renderTopArtists(lastTrendingTracks);
 if(page==='shared'){view.innerHTML='<section class="share-import"><p class="eyebrow">SHARED WITH RYTHM</p><h1 class="page-title">Your audio is ready to import</h1><p class="note">Shared audio files are saved locally on this device and are never uploaded.</p><div class="bar"><button data-share-import class="primary-btn">Import shared audio</button><a href="#library"><button type="button">Open library</button></a></div><p id="shareStatus" class="note">If WhatsApp shared only a link or text, the original audio may not be included.</p></section>';tx('incomingShares','readonly',s=>s.getAll()).then(a=>{const el=$('#shareStatus');if(el&&a.length)el.textContent=a.map(x=>x.title||x.text||x.url||'Shared audio').join(' · ')}) }else if(page==='search'){
  const discoverGenresHtml=DISCOVER_GENRES.map((g,idx)=>`<button type="button" class="discover-genre-card" data-discover-query="${esc(g.query)}" aria-label="Browse ${esc(g.name)} music" style="--g1:${g.c1};--g2:${g.c2};--genre-index:${idx}"><span class="genre-card-banner"><span class="genre-banner-brand">RYTHM / GENRE</span><span class="genre-banner-index">${String(idx+1).padStart(2,"0")}</span></span><span class="genre-card-panel"><span class="genre-card-label">CURATED SOUND</span><strong>${esc(g.name)}</strong><span class="genre-card-description">${esc(g.tag)}</span><span class="genre-card-footer"><span><b>${String(idx+1).padStart(2,"0")}</b><small>GENRE</small></span><span class="genre-card-open">Explore <i aria-hidden="true">↗</i></span></span></span></button>`).join("");
  view.innerHTML=`<section class="discover-header">
    <div class="discover-hero-copy">
     <span class="section-kicker">Explore Rythm</span>
     <h1 class="page-title discover-title">Discover</h1>
     <p class="note">Charts, popular genres, rising artists, and direct audio across open catalogues.</p>
    </div>
    <form class="bar discover-search-bar" role="search">
     <input name="q" type="search" placeholder="What do you want to listen to?" autocomplete="off" required aria-label="Search songs, artists, or genres">
     <button class="primary-btn">Search</button>
    </form>
   </section>
   <div id="res" class="discover-search-results" hidden></div>
   <div id="discoverShowcase" class="discover-showcase">
    <section class="discover-artists-section discover-reveal">
     <div class="shelf-heading">
      <div><span class="section-kicker">Trending &amp; your rotation</span><h2>Top Artists</h2></div>
      <button type="button" class="text-link-btn" data-nav="radio">Live Radio →</button>
     </div>
     <div id="discoverArtists" class="discover-artists-rail"><p class="note">Loading artists…</p></div>
    </section>
    <section class="discover-top10-section discover-reveal">
     <div class="shelf-heading">
      <div><span class="section-kicker">Device-calibrated chart</span><h2>Top 10 Songs of the Month</h2></div>
      <span class="chart-live-hint">Tap or hover</span>
     </div>
     <div id="discoverTop10" class="discover-top10-list is-stacked"><p class="note">Loading monthly chart…</p></div>
    </section>
    <section class="discover-genres-section discover-reveal">
     <div class="shelf-heading">
      <div><span class="section-kicker">Browse all</span><h2>Most Popular Genres</h2></div>
     </div>
     <div class="discover-genre-grid">${discoverGenresHtml}</div>
    </section>
    <section class="discover-spotlight-grid discover-reveal">
     <button type="button" class="discover-spotlight-card spotlight-radio" data-nav="radio">
      <span class="section-kicker">24/7 Streams</span>
      <h3>Live World Radio</h3>
      <p>Tune into stations from Uganda, East Africa, UK, US, and beyond.</p>
      <span class="spotlight-cta">Explore stations →</span>
     </button>
     <button type="button" class="discover-spotlight-card spotlight-import" data-a="import">
      <span class="section-kicker">Your Collection</span>
      <h3>Import Local Music</h3>
      <p>Add MP3, M4A, FLAC, WAV, AAC, OGG, AIFF, OPUS, and more with covers &amp; synced lyrics.</p>
      <span class="spotlight-cta">Add files →</span>
     </button>
     <button type="button" class="discover-spotlight-card spotlight-mp3juice" data-a="show-mp3juice">
      <span class="section-kicker">External music search</span>
      <h3>MP3Juice</h3>
      <p>Open the MP3Juice website inside Discover and use its own search box. If embedding is blocked, use the standalone link below.</p>
      <span class="spotlight-cta">Open MP3Juice here ↓</span>
     </button>
     <button type="button" class="discover-spotlight-card spotlight-downloads" data-a="watch-downloads">
      <span class="section-kicker">Library automation</span>
      <h3>Watch Downloads</h3>
      <p>Choose a folder and Rythm will check it for new audio files, then add them to your Library automatically while the app is open.</p>
      <span class="spotlight-cta">Connect folder →</span>
     </button>
    </section>
    <section class="discover-mp3juice-section discover-reveal">
     <div class="shelf-heading">
      <div><span class="section-kicker">Third-party web search</span><h2>MP3Juice</h2></div>
      <a class="text-link-btn" href="https://mp3juice.nom.es/" target="_blank" rel="noopener noreferrer">Open standalone ↗</a>
     </div>
     <p class="note discover-mp3juice-note">Use the search box inside this embedded website. MP3Juice is still a separate website, so Rythm’s search field cannot inspect or control its results. Only download audio you own or are authorized to save.</p>
     <details id="mp3juicePanel" class="discover-mp3juice-panel">
      <summary>Load MP3Juice inside Discover</summary>
      <div class="discover-mp3juice-frame">
       <iframe src="https://mp3juice.nom.es/" title="MP3Juice website" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"></iframe>
      </div>
      <p class="note">If the panel stays blank, MP3Juice may block being displayed inside another website. <a href="https://mp3juice.nom.es/" target="_blank" rel="noopener noreferrer">Open MP3Juice in a separate tab</a>.</p>
     </details>
    </section>
   </div>`;
  attachDiscoverObserver();
  const renderDiscoverShowcase=tracks=>{
   const topEl=$('#discoverTop10'),artEl=$('#discoverArtists');
   if(topEl){
    const ranked=computePersonalizedTopTen(tracks||[],lib.local||[],lib.recent||[],lib.stats||{},10);
    if(ranked.length){
     const topList=ranked.map(item=>item.track);
     const l=lists.push({list:topList,pl:null})-1;
     if(activeTop10Index>=ranked.length)activeTop10Index=0;
     topEl.innerHTML=ranked.map((item,i)=>{
      const t=item.track;
      const liked=lib.likes.some(x=>x.id===t.id);
      const thumb=t.art
       ? `<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span><img src="${esc(t.art)}" alt="" width="48" height="48" decoding="async" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>`
       : `<span class="track-thumb-wrap"><span class="cover-fallback" aria-hidden="true">♫</span></span>`;
      const statText=item.plays>0?` · ${item.plays} ${item.plays===1?'play':'plays'}`:'';
      const localBadge=item.isLocalBoosted?'<span class="rank-source-pill">Library</span>':'';
      return `<div class="row discover-rank-card discover-stack-card ${i===activeTop10Index?'is-active':''}" data-stack-idx="${i}" data-id="${esc(t.id)}" data-l="${l}" data-i="${i}" role="button" tabindex="0" style="--stack-i:${i}"><span class="discover-rank-num">${formatRank(i)}</span>${thumb}<div class="discover-rank-meta"><strong>${esc(t.title)} ${localBadge}</strong><span>${esc(t.artist)}${t.duration?' · '+clock(t.duration):''}${statText}</span></div><div class="discover-rank-actions"><button type="button" class="stack-play-btn" data-a="play" aria-label="Play ${esc(t.title)}">▶</button><button type="button" data-a="like" class="${liked?'on':''}" aria-label="${liked?'Unlike':'Like'} ${esc(t.title)}">${liked?'♥':'♡'}</button><button type="button" data-a="add" aria-label="Add ${esc(t.title)} to playlist">+</button></div>${i===0?'<img class="top-one-chrome-sticker" src="./images/top-one-chrome.webp" alt="" aria-hidden="true" decoding="async">':''}</div>`;
     }).join('');
     const setActiveCard=idx=>{
      activeTop10Index=idx;
      topEl.querySelectorAll('.discover-stack-card').forEach((card,cIdx)=>card.classList.toggle('is-active',cIdx===idx));
     };
     topEl.querySelectorAll('.discover-stack-card').forEach((card,idx)=>{
      card.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')setActiveCard(idx)});
      card.addEventListener('focusin',()=>setActiveCard(idx));
     });
    }else{
     topEl.innerHTML='<p class="note">Import local songs or connect online to populate the Top 10 chart.</p>';
    }
   }
   if(artEl){
    const pool=mergeTrackPools(tracks||[],lib.local||[],lib.recent||[],lib.likes||[]);
    const artists=computePersonalizedTopArtists(pool,lib.stats||{},8);
    if(artists.length){
     artEl.innerHTML=artists.map((entry,idx)=>{
      const plays=entry.plays>0?`${entry.plays} ${entry.plays===1?"play":"plays"}`:`${entry.count} ${entry.count===1?"track":"tracks"}`;
      const sourceLabel=entry.hasLocal?"In your library":"Rythm rotation";
      const portrait=entry.art
       ? `<img class="artist-card-portrait" src="${esc(entry.art)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
       : `<span class="artist-card-portrait artist-card-portrait-empty" aria-hidden="true">♪</span>`;
      const mini=entry.art
       ? `<img src="${esc(entry.art)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
       : `<span aria-hidden="true">${esc(String(entry.artist||"♪").trim().slice(0,1).toUpperCase())}</span>`;
      return `<div class="discover-artist-card-wrap">
       <button type="button" class="discover-artist-card" data-discover-query="${esc(entry.artist)}" aria-label="View ${esc(entry.artist)} tracks">
       <span class="artist-card-media">${portrait}<span class="artist-card-shade"></span></span>
       <span class="artist-card-head"><strong>${esc(entry.artist)}</strong><span class="artist-card-status"><i aria-hidden="true"></i> Top artist · ${String(idx+1).padStart(2,"0")}</span></span>
       <span class="artist-card-foot"><span class="artist-card-mini">${mini}</span><span class="artist-card-meta"><b>${plays}</b><small>${sourceLabel}</small></span></span>
       </button>
       ${idx===0?'<img class="artist-one-chrome-sticker" src="./images/top-one-chrome.webp" alt="" aria-hidden="true" decoding="async">':""}
      </div>`;
     }).join("");
     startArtistRailMotion(artEl);
    }else{
     if(artistRailMotionCleanup){artistRailMotionCleanup();artistRailMotionCleanup=null}
     artEl.innerHTML="<p class=\"note\">Play or discover tracks to highlight top artists.</p>";
    }
   }
   paint();
  };
  const discId=renderId;
  if(lastTrendingTracks.length){
   renderDiscoverShowcase(lastTrendingTracks);
  }else{
   audius.trending().then(data=>{
    if(discId!==renderId)return;
    if(Array.isArray(data)&&data.length){lastTrendingTracks=data;renderTopArtists(data)}
    renderDiscoverShowcase(data||[]);
   }).catch(()=>{if(discId===renderId)renderDiscoverShowcase([])});
  }
  const runDiscoverSearch=async rawQuery=>{
   const query=String(rawQuery||'').trim();if(!query)return;
   const id=++renderId;lists=[];
   const resEl=$('#res'),showcase=$('#discoverShowcase');
   if(showcase)showcase.hidden=true;
   if(resEl)resEl.hidden=false;
   const input=view.querySelector('.discover-search-bar input[name=q]');
   if(input)input.value=query;
   let searchQuery=query;
   const clearBar=`<div class="discover-results-head"><h2>Results for “${esc(query)}”</h2><button type="button" class="lyrics-chip-btn" data-discover-clear>← Back to Discover</button></div>`;
   try{
    const submittedUrl=new URL(query);
    const host=submittedUrl.hostname.toLowerCase().replace(/^www\./,'');
    if(host==='soundcloud.com'){
     const parts=submittedUrl.pathname.split('/').filter(Boolean);
     if(parts.length===2){
      const humanize=value=>value.replace(/[-_]+/g,' ').replace(/\s+/g,' ').trim();
      searchQuery=humanize(parts[1])+' '+humanize(parts[0]);
     }else{
      resEl.innerHTML=clearBar+'<p class="note">That is an artist profile, not a specific recording. Search with the song title and artist name. Rythm will only show versions it can play directly in its own player.</p>';
      return;
     }
    }else{
     resEl.innerHTML=clearBar+'<p class="note">Rythm does not play third-party embedded video or music links. Search using the song title and artist instead.</p>';
     return;
    }
   }catch{}
   resEl.innerHTML=clearBar+'<p class="note">Searching direct-audio catalogues…</p>';
   let result;
   try{result=await searchEverywhere(searchQuery)}catch(error){if(id===renderId)resEl.innerHTML=clearBar+'<p class="note">'+esc(error?.message||'Search failed. Try again.')+'</p>';return}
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
   const downloadCount=[...exactTracks,...versions].filter(track=>track.download&&!track.isPreview).length;
   const downloadNote='<p class="discover-download-note">'+(downloadCount?downloadCount+' provider-authorised file'+(downloadCount===1?' is':'s are')+' available to save directly into your Library.':'Download buttons appear only when the source explicitly permits a full-file download.')+' Short previews are listen-only.</p>';
   resEl.innerHTML=clearBar+downloadNote+fullMarkup+versionMarkup+previewMarkup+emptyMarkup+'<section id="appleMusicSearch" class="account-players"><h2>Apple Music catalogue</h2><p class="note">Loading catalogue results…</p></section>';
   paint();
   try{
    const appleTracks=await searchAppleMusicTracks(searchQuery,{proxyBaseUrl:sharedMusicApi,storefront:'ug'});
    if(id!==renderId)return;
    const target=$('#appleMusicSearch');
    if(target)target.innerHTML=appleTracks.length
      ? '<h2>Apple Music catalogue</h2><p class="note">Full-song playback requires an Apple Music subscription and a one-time browser sign-in. No Apple device is needed.</p>'+rows(appleTracks)
      : '<h2>Apple Music catalogue</h2><p class="note">No matching Apple Music songs were returned.</p>';
    paint();
   }catch{
    if(id!==renderId)return;
    const target=$('#appleMusicSearch');
    if(target)target.innerHTML='<h2>Apple Music catalogue</h2><p class="note">Not connected yet. Open Providers to finish the MusicKit setup.</p>';
   }
  };
  view.querySelector('.discover-search-bar').onsubmit=e=>{e.preventDefault();runDiscoverSearch(e.target.q.value)};
  activeDiscoverHandlers={
   run:q=>runDiscoverSearch(q),
   clear:()=>{
    const resEl=$('#res'),showcase=$('#discoverShowcase');
    if(resEl){resEl.hidden=true;resEl.innerHTML=''}
    if(showcase)showcase.hidden=false;
    const input=view.querySelector('.discover-search-bar input[name=q]');
    if(input)input.value='';
    renderDiscoverShowcase(lastTrendingTracks);
   }
  };
 }
 else if(page==='radio'){view.innerHTML=`<h1 class="page-title">Live radio</h1><form class="bar"><input name="name" placeholder="Station name"><input name="tag" placeholder="Genre or tag"><select name="country" aria-label="Country"><option value="">All countries</option>${['UG','KE','TZ','RW','NG','GH','ZA','US','GB','FR','DE','BR','IN','JP'].map(c=>`<option value="${c}">${new Intl.DisplayNames('en',{type:'region'}).of(c)}</option>`).join('')}</select><button class="primary-btn">Find stations</button></form><div id="res"></div>`;
  const f=view.querySelector('form'),go=()=>fill('#res',()=>stations(Object.fromEntries(new FormData(f))));f.onsubmit=e=>{e.preventDefault();renderId++;lists=[];go()};go()}
 else if(page==='settings'){
  const sharedProxy=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
  const renderBgSwatches=(kind,activeChoice,customUrl)=>{
   const presets=WALLPAPER_PRESETS[kind].map(p=>`<button type="button" class="bg-swatch ${activeChoice===p.id?'active':''}" data-bg-pick="${kind}:${p.id}" aria-pressed="${activeChoice===p.id}"><span class="bg-swatch-thumb" style="background:${p.preview}"></span><span>${esc(p.label)}</span></button>`).join('');
   const customBtn=customUrl?`<button type="button" class="bg-swatch ${activeChoice==='custom'?'active':''}" data-bg-pick="${kind}:custom" aria-pressed="${activeChoice==='custom'}"><span class="bg-swatch-thumb" style="background-image:url('${esc(safeCssUrl(customUrl))}')"></span><span>Custom photo</span></button>`:'';
   return `<div class="bg-custom-section"><div class="bg-custom-head"><div><strong>${kind==='dark'?'Dark mode background':'Light mode background'}</strong><small>Pick a canvas preset or upload your own photo.</small></div><div class="bg-custom-actions"><button type="button" class="bg-action-btn" data-bg-upload="${kind}">Upload photo</button>${customUrl?`<button type="button" class="bg-action-btn" data-bg-reset="${kind}">Reset</button>`:''}</div></div><div class="bg-preset-grid">${presets}${customBtn}</div></div>`;
  };
  const appearanceHtml=`
   <section class="settings-card">
    <h2>Appearance</h2>
    <p>Choose your wallpaper and glass theme. Switching transitions smoothly between your Dark and Light canvas.</p>
    <div class="theme-grid" role="radiogroup" aria-label="Color theme">
     <button type="button" class="theme-option ${currentThemeMode==='dark'?'active':''}" data-theme-pick="dark" role="radio" aria-checked="${currentThemeMode==='dark'}">
      <div class="theme-preview theme-preview-dark"><div class="theme-mini-window"></div></div>
      <strong>Dark ${currentThemeMode==='dark'?'<span class="theme-check">Active</span>':''}</strong>
      <span>Deep obsidian glass and night wallpaper.</span>
     </button>
     <button type="button" class="theme-option ${currentThemeMode==='light'?'active':''}" data-theme-pick="light" role="radio" aria-checked="${currentThemeMode==='light'}">
      <div class="theme-preview theme-preview-light"><div class="theme-mini-window"></div></div>
      <strong>Light ${currentThemeMode==='light'?'<span class="theme-check">Active</span>':''}</strong>
      <span>Luminous frosted glass with bright canvas.</span>
     </button>
     <button type="button" class="theme-option ${currentThemeMode==='system'?'active':''}" data-theme-pick="system" role="radio" aria-checked="${currentThemeMode==='system'}">
      <div class="theme-preview theme-preview-system"><div class="theme-mini-window"></div></div>
      <strong>Default ${currentThemeMode==='system'?'<span class="theme-check">Active</span>':''}</strong>
      <span>Automatically matches your device appearance.</span>
     </button>
    </div>
    <div class="setting-row">
     <div><strong>Glass surface blur</strong><small>Adjust translucency across navigation bars, shell frame, and player cards.</small></div>
     <div class="segmented" role="group" aria-label="Glass blur">
      <button type="button" class="seg-btn ${currentGlassMode==='full'?'active':''}" data-glass-pick="full">Full glass</button>
      <button type="button" class="seg-btn ${currentGlassMode==='subtle'?'active':''}" data-glass-pick="subtle">Subtle</button>
     </div>
    </div>
    <div class="setting-row range-setting-row ${currentGlassMode==='full'?'':'is-disabled'}">
     <div><strong>Glass effect intensity</strong><small>${currentGlassMode==='full'?'Fine-tune frosted transparency and backdrop blur depth.':'Select Full glass above to adjust glass intensity.'}</small></div>
     <div class="setting-slider-wrap">
      <input type="range" class="setting-slider" min="10" max="100" step="5" value="${currentGlassIntensity}" data-glass-intensity aria-label="Glass effect intensity" ${currentGlassMode==='full'?'':'disabled'}>
      <span class="setting-slider-val" id="glassIntensityVal">${currentGlassIntensity}%</span>
     </div>
    </div>
    <div class="setting-row range-setting-row">
     <div><strong>Wallpaper clarity</strong><small>Reduce backdrop tint so your selected wallpaper shines through clearly.</small></div>
     <div class="setting-slider-wrap">
      <input type="range" class="setting-slider" min="25" max="100" step="5" value="${currentBgClarity}" data-bg-clarity aria-label="Wallpaper clarity">
      <span class="setting-slider-val" id="bgClarityVal">${currentBgClarity}%</span>
     </div>
    </div>
    ${window.matchMedia?.('(min-width: 761px)').matches?`
    <div class="setting-row app-window-size-row">
     <div><strong>App panel size</strong><small>Resize the Rythm window without changing the layout of its pages. Available from 90% to 102%.</small></div>
     <div class="app-window-size-control">
      <button type="button" class="app-window-size-step" data-app-window-size-step="-1" aria-label="Decrease app panel size">−</button>
      <input type="range" min="90" max="102" step="1" value="${appWindowScale}" class="setting-slider" data-app-window-scale aria-label="App panel size">
      <button type="button" class="app-window-size-step" data-app-window-size-step="1" aria-label="Increase app panel size">+</button>
      <span class="setting-slider-val" id="appWindowScaleValue">${appWindowScale}%</span>
     </div>
    </div>`:''}
    ${renderBgSwatches('dark',darkWallpaperChoice,darkCustomWallpaper)}
    ${renderBgSwatches('light',lightWallpaperChoice,lightCustomWallpaper)}
   </section>`;
  const storagePercent=storageStatus.quotaMB>0?Math.min(100,Math.max(2,Math.round(storageStatus.usageMB/storageStatus.quotaMB*100))):0;
  const playbackHtml=`
   <section class="settings-card">
    <h2>Playback &amp; Mix engine</h2>
    <div class="setting-row">
     <div><strong>Mix &amp; Blend mode</strong><small>Smoothly crossfade the ending song into the next track and unlock <strong>Rythm Flow</strong> inside your Queue.</small></div>
     <button type="button" role="switch" aria-checked="${mixBlendEnabled}" class="toggle-switch ${mixBlendEnabled?'on':''}" data-toggle-mix-blend><span>${mixBlendEnabled?'On':'Off'}</span></button>
    </div>
    <div class="setting-row">
     <div><strong>Crossfade duration</strong><small>Choose how long tracks blend together when Mix &amp; Blend is on.</small></div>
     <div class="segmented" role="group" aria-label="Crossfade seconds">
      ${[4,6,8,12].map(sec=>`<button type="button" class="seg-btn ${mixBlendSeconds===sec?'active':''}" data-mix-sec="${sec}">${sec}s</button>`).join('')}
     </div>
    </div>
    <div class="setting-row">
     <div><strong>Get lyrics when a song plays</strong><small>Automatically search free sources (LRCLIB, lyrics.ovh) for synced lyrics on streamed and local songs using artist &amp; title, then save them with the song.</small></div>
     <button type="button" role="switch" aria-checked="${autoLyricsEnabled}" class="toggle-switch ${autoLyricsEnabled?'on':''}" data-toggle-auto-lyrics><span>${autoLyricsEnabled?'On':'Off'}</span></button>
    </div>
    <div class="setting-row">
     <div><strong>Equalizer &amp; amplifier</strong><small>Tune the 9-band EQ, bass boost, and output level for direct streams.</small></div>
     <button type="button" data-open-eq>Open equalizer</button>
    </div>
    <div class="setting-row">
     <div><strong>Listening history</strong><small>${lib.recent.length} recent tracks · ${Object.keys(lib.stats||{}).length} calibrated play counts on this device.</small></div>
     <button type="button" data-clear-recent>Clear recent</button>
    </div>
   </section>
   <section class="settings-card">
    <h2>Device permissions &amp; storage</h2>
    <p>Grant persistent device storage so Rythm can safely import, keep, and export your audio files without the phone clearing them.</p>
    <div class="setting-row">
     <div>
      <strong id="storagePermLabel">${storageStatus.checked?(storageStatus.persisted?'Persistent storage granted':'Standard browser storage'):'Checking storage permission…'}</strong>
      <small id="storageUsageLabel">${storageStatus.quotaMB>0?`${storageStatus.usageMB.toFixed(1)} MB used of ${storageStatus.quotaMB>=1024?(storageStatus.quotaMB/1024).toFixed(1)+' GB':storageStatus.quotaMB.toFixed(0)+' MB'}`:'Supports MP3, M4A, AAC, WAV, FLAC, OGG, OPUS, AIFF, CAF, ALAC, WMA, WebM & more.'}</small>
     </div>
     <button type="button" data-request-storage>${storageStatus.persisted?'Granted ✓':'Allow storage'}</button>
    </div>
    ${storageStatus.quotaMB>0?`<div class="storage-meter" aria-hidden="true"><span style="width:${storagePercent}%"></span></div>`:''}
    <div class="bar"><button type="button" data-a="import">Import audio files</button><button type="button" data-a="backup">Export backup</button><button type="button" data-a="restore">Restore backup</button></div>
   </section>
   <section class="settings-card">
    <h2>App updates</h2>
    <div class="setting-row">
     <div><strong>Update behavior</strong><small>Auto installs new versions immediately. Manual waits until you tap Update now.</small></div>
     <div class="segmented" role="group" aria-label="Update mode">
      <button type="button" class="seg-btn ${updateMode==='auto'?'active':''}" data-update-mode="auto">Auto</button>
      <button type="button" class="seg-btn ${updateMode==='manual'?'active':''}" data-update-mode="manual">Manual</button>
     </div>
    </div>
    <div class="setting-row">
     <div><strong id="updateStatusTitle">${waitingSw?'New update ready':'You are up to date'}</strong><small>${waitingSw?'Tap Update now to reload with the latest Rythm release.':'Checks the service worker for newly released Rythm updates.'}</small></div>
     <div class="update-btn-row">
      <button type="button" data-check-update>Check updates</button>
      ${waitingSw?'<button type="button" class="update-banner-btn" data-apply-update>Update now</button>':''}
     </div>
    </div>
   </section>`;
  const providersHtml=`
   <section class="settings-card"><h2>Apple Music on the web</h2><p id="appleMusicStatus" class="provider-status">Checking the private MusicKit connection…</p><p>Full-length playback requires an active Apple Music subscription and a one-time sign-in in this browser. You do not need an iPhone, iPad or Mac.</p><button type="button" data-apple-connect disabled>Connect Apple Music</button><p><a href="https://developer.apple.com/help/account/membership/program-enrollment/" target="_blank" rel="noopener">Enroll on the Apple Developer website ↗</a></p><p class="note">The shared Worker requires three private secrets: APPLE_MUSICKIT_KEY_ID, APPLE_MUSICKIT_TEAM_ID and APPLE_MUSICKIT_PRIVATE_KEY_P8.</p></section>
   <section class="settings-card"><h2>Native audio catalogues</h2><p><strong>Audius</strong> — direct artist-uploaded audio streams.</p><p><strong>Jamendo</strong> — full tracks under Creative Commons licences, through Rythm's shared private API connection.</p><p><strong>Internet Archive</strong> — public-domain and approved Creative Commons recordings with a known runtime.</p><p><strong>Openverse</strong> — openly licensed audio search.</p><p><strong>Wikimedia Commons</strong> — freely licensed audio with creator and licence details.</p><p><strong>Apple Music</strong> — catalogue search and subscriber playback through MusicKit in Rythm's player.</p></section>
   <section class="settings-card"><h2>SoundCloud custom-player access</h2><p id="soundcloudStatus" class="provider-status">Checking the SoundCloud approval gate…</p><p>Rythm's connector is prepared for SoundCloud AAC HLS streams, but remains locked until SoundCloud gives written permission for this multi-catalogue on-demand use.</p><p><a href="https://developers.soundcloud.com/docs/api/register-app" target="_blank" rel="noopener">SoundCloud API registration requirements ↗</a> · <a href="https://soundcloud.com/you/apps" target="_blank" rel="noopener">Manage SoundCloud apps ↗</a></p><button type="button" data-copy-soundcloud-request>Copy SoundCloud approval request</button><p class="note">After written approval, add SOUNDCLOUD_CLIENT_ID, SOUNDCLOUD_CLIENT_SECRET, SOUNDCLOUD_MULTI_CATALOGUE_APPROVED=true and SOUNDCLOUD_MULTI_CATALOGUE_LICENSE_REFERENCE to Cloudflare Worker secrets.</p></section>
   <section class="settings-card"><h2>Recording identity</h2><p><strong>MusicBrainz</strong> helps identify exact recordings and releases. <strong>ListenBrainz</strong> may contribute recording metadata. Neither service supplies audio streams.</p></section>
   <section class="settings-card"><h2>Shared provider connection</h2><p id="sharedMusicStatus" class="provider-status">${sharedProxy?'Checking Rythm shared services…':'The shared music service has not been connected yet. Direct catalogue searches remain available.'}</p><p><a href="https://github.com/shawnpita/rythm/blob/main/workers/README.md" target="_blank" rel="noopener">Open the one-time setup guide ↗</a></p></section>`;
  view.innerHTML=`<h1 class="page-title">Settings</h1><p class="note">Customize Rythm's appearance, audio controls, and music network connections.</p>
   <div class="settings-tabs" role="tablist" aria-label="Settings sections">
    <button type="button" role="tab" aria-selected="${settingsTab==='appearance'}" class="${settingsTab==='appearance'?'active':''}" data-settings-tab="appearance">Appearance</button>
    <button type="button" role="tab" aria-selected="${settingsTab==='playback'}" class="${settingsTab==='playback'?'active':''}" data-settings-tab="playback">Playback</button>
    <button type="button" role="tab" aria-selected="${settingsTab==='providers'}" class="${settingsTab==='providers'?'active':''}" data-settings-tab="providers">Providers</button>
   </div>
   ${settingsTab==='appearance'?appearanceHtml:settingsTab==='playback'?playbackHtml:providersHtml}`;
  if(settingsTab==='providers'&&sharedProxy){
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
  if(settingsTab==='playback')refreshStorageStatus();
 }
 else if(page==='library'){
  const focus=arg;
  const savedPlayable=mergeTrackPools(lib.local,lib.likes).filter(hasRythmPlayback);
  const likedSongsCard=`<a class="pl-card liked-songs-pl-card" href="#library/likes">${renderLikedSongsCdCover()}<strong>Liked songs</strong><span>${lib.likes.length} ${lib.likes.length===1?'track':'tracks'} · Fixed cover</span></a>`;
  const plGrid=`<div class="pl-grid">${likedSongsCard}${lib.playlists.map(p=>`<a class="pl-card" data-playlist-id="${esc(p.id)}" href="#pl/${esc(p.id)}">${renderCdCover(p)}<strong>${esc(p.name)}</strong><span>${p.tracks.length} ${p.tracks.length===1?'track':'tracks'}</span></a>`).join('')}</div>`;
  const stackMarkup=renderAlbumStack(mergeTrackPools(lib.recent||[],lib.likes||[]));
  view.innerHTML=`<h1 class="page-title">${focus==='likes'?'Liked songs':focus==='recent'?'Recently played':'Your library'}</h1>
   ${!focus?`<nav class="mobile-lib-pills" aria-label="Library sections"><a href="#library/likes">Liked Songs (${lib.likes.length})</a><a href="#library/recent">Recent (${lib.recent.length})</a></nav>`:`<nav class="mobile-lib-pills" aria-label="Library sections"><a href="#library">All Library</a><a href="#library/${focus==='likes'?'recent':'likes'}">${focus==='likes'?'Recent':'Liked Songs'}</a></nav>`}
   <div class="bar">${savedPlayable.length?'<button data-a="play-all-saved" class="primary-btn">▶ Play all saved ('+savedPlayable.length+')</button>':''}<button data-a="new">New playlist</button><button data-a="import">Add music files</button><button data-a="backup">Export backup</button><button data-a="restore">Restore backup</button></div>
   ${!focus?`<h2>Playlists</h2>${plGrid}${stackMarkup}`:''}
   ${focus==='recent'?'<h2>Recently played</h2>'+rows(lib.recent):focus==='likes'?'<h2>Liked songs and stations</h2>'+rows(lib.likes):`<h2>Liked songs and stations</h2>${rows(lib.likes)}<h2>Local music</h2>${rows(lib.local)}<h2>Recently played</h2>${rows(lib.recent)}`}`;
 }
 else if(page==='pl'){
  const p=lib.playlists.find(p=>p.id===arg);if(!p)return location.hash='library';
  view.innerHTML=`<section class="pl-page" data-playlist-page data-playlist-id="${esc(p.id)}">
   <section class="pl-hero">
    <div class="pl-hero-banner" aria-hidden="true"></div>
    ${renderCdCover(p)}
    <div class="pl-hero-info"><span class="section-kicker">Playlist</span><h1>${esc(p.name)}</h1><p class="note">${p.tracks.length} ${p.tracks.length===1?'track':'tracks'} · ${clock(p.tracks.reduce((n,t)=>n+(t.duration||0),0))}</p><div class="bar"><button data-a="all" class="primary-btn">▶ Play all</button><button data-a="mix">Shuffle</button><button data-a="flow-pl">Rythm Flow</button><button data-a="edit-pl">Edit playlist</button><button data-a="delete">Delete</button></div></div>
   </section>
   <div class="pl-track-section">${rows(p.tracks,p)}</div>
  </section>`;
  syncPlaylistAtmosphere(p,view.querySelector('[data-playlist-page]'));
 }
 else{
  const moodFoldersHtml=HOME_MOODS.map(m=>`<button type="button" class="mood-folder-card" data-mood="${esc(m.genre)}" style="--mood-a:${m.c1};--mood-b:${m.c2}"><span class="mood-folder-back" aria-hidden="true"><span class="mood-folder-sheet"></span></span><span class="mood-folder-face"><span class="mood-folder-kicker">${esc(m.genre)}</span><strong>${esc(m.name)}</strong><span class="mood-folder-description">${esc(m.tag)}</span><span class="mood-folder-footer"><span>Explore mood</span><b aria-hidden="true">↗</b></span></span></button>`).join("");
   const moodSectionHtml=`<section class="mood-row mood-folder-section"><div class="shelf-heading"><div><span class="section-kicker">Explore</span><h2>Pick a mood</h2></div></div><div class="mood-grid mood-folder-grid">${moodFoldersHtml}</div></section>`;
  view.innerHTML=`<section class="oji-hero-wrap">
    <div class="shelf-heading"><div><span class="section-kicker">Top</span><h2>Trending</h2></div><a href="#search">See all</a></div>
    <div class="oji-hero-card">
     <div class="oji-hero-art-stage" aria-hidden="true"><img id="heroArtImg" class="oji-hero-art" src="" alt="" hidden decoding="async" referrerpolicy="no-referrer"><img id="heroArtNext" class="oji-hero-art" src="" alt="" hidden decoding="async" referrerpolicy="no-referrer"></div>
     <div class="oji-hero-content">
      <span class="oji-hero-kicker">Playlist</span>
      <h1 id="heroTrackTitle">Top Song Of The Week</h1>
      <div class="oji-hero-actions">
       <button type="button" class="btn-hero-play" data-hero-play>▶ Play</button>
       <button type="button" class="btn-hero-ghost" data-nav="search">View Playlist</button>
      </div>
     </div>
    </div>
   </section>
   ${moodSectionHtml}
    <section class="home-shelf"><div class="shelf-heading"><div><span class="section-kicker">Global</span><h2>Top Trending</h2></div><a href="#search">See all</a></div><div id="audiusResults"></div></section>
   ${lib.recent.length?'<section class="home-shelf"><div class="shelf-heading"><div><span class="section-kicker">History</span><h2>Pick up where you left off</h2></div><a href="#library/recent">See all</a></div>'+rows(lib.recent.slice(0,6))+'</section>':''}
   ${sharedMusicApi?'<section class="home-shelf"><div class="shelf-heading"><div><span class="section-kicker">Catalogue</span><h2>Popular on Jamendo</h2></div><a href="#providers">Provider status</a></div><div id="jamendoResults"></div></section>':''}
   <section class="home-shelf"><div class="shelf-heading"><div><span class="section-kicker">Open archive</span><h2>Archive picks</h2></div><a href="#search">Search all</a></div><div id="archiveResults"></div></section>`;
  view.querySelectorAll('[data-mood]').forEach(b=>b.onclick=()=>{location.hash='search';setTimeout(()=>{const input=view.querySelector('input[name=q]');if(input){input.value=b.dataset.mood;view.querySelector('form')?.requestSubmit()}},0)});
  startHomeHeroArtworkRotation(lastTrendingTracks);
  fill('#audiusResults',()=>audius.trending(),trendingTableRows);
  if(sharedMusicApi)fill('#jamendoResults',()=>jamendo.popular());
  fill('#archiveResults',()=>archiveMusic.popular());
 }
 view.insertAdjacentHTML('beforeend','<div class="app-credit" role="contentinfo"><span>From <strong>SP-Flow</strong></span><span>Designed by <strong>shawnpita</strong></span></div>');
 paint()}
function askText(title,defaultValue='',placeholder='Playlist name'){
 return new Promise(resolve=>{
  const d=$('#pick');
  d.innerHTML=`<b>${esc(title)}</b><form method="dialog"><input name="val" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" autocomplete="off" required><div class="pick-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary-btn">Save</button></div></form>`;
  const form=d.querySelector('form'),input=d.querySelector('input');
  let done=false;
  const finish=val=>{if(done)return;done=true;d.onclick=null;if(d.open)d.close();resolve(val)};
  form.onsubmit=e=>{e.preventDefault();finish(input.value.trim()||null)};
  d.onclick=e=>{if(e.target.closest('[data-cancel]'))finish(null)};
  d.oncancel=()=>finish(null);
  d.showModal();
  setTimeout(()=>{input.focus();input.select()},20);
 });
}
function askConfirm(title,message,confirmLabel='Delete'){
 return new Promise(resolve=>{
  const d=$('#pick');
  d.innerHTML=`<b>${esc(title)}</b><p>${esc(message)}</p><div class="pick-actions"><button type="button" data-cancel>Cancel</button><button type="button" data-ok class="danger-btn">${esc(confirmLabel)}</button></div>`;
  let done=false;
  const finish=val=>{if(done)return;done=true;d.onclick=null;if(d.open)d.close();resolve(val)};
  d.onclick=e=>{if(e.target.closest('[data-ok]'))finish(true);else if(e.target.closest('[data-cancel]'))finish(false)};
  d.oncancel=()=>finish(false);
  d.showModal();
 });
}
async function newList(){const name=await askText('New playlist','','Give your playlist a name');if(!name)return null;const p={id:Date.now().toString(36),name,tracks:[]};lib.playlists.push(p);await save();renderSidebarPlaylists();return p}
function choose(t){if(isTransientTrack(t))return toast('Apple Music and SoundCloud catalogue items are session-only in Rythm.');const d=$('#pick');d.innerHTML='<b>Add to playlist</b>'+lib.playlists.map(p=>`<button value="${p.id}">${esc(p.name)}</button>`).join('')+'<button value="new" class="primary-btn">New playlist</button><button value="">Cancel</button>';
 d.onclick=async e=>{const v=e.target.closest('button')?.value;if(v===undefined)return;d.onclick=null;d.close();const p=v==='new'?await newList():lib.playlists.find(p=>p.id===v);if(!p)return;if(p.tracks.some(x=>x.id===t.id))return toast('Already in that playlist');p.tracks.push(t);save();renderSidebarPlaylists();if(location.hash.startsWith('#pl/')||location.hash==='#library')render();toast('Added to '+p.name)};d.showModal()}
function fileExtension(blob,fallback='bin'){const type=(blob.type||'').split(';')[0].toLowerCase();return ({'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/ogg':'ogg','audio/opus':'opus','audio/flac':'flac','audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','application/json':'json'})[type]||fallback}
async function saveFile(blob,name){if(window.showSaveFilePicker){try{const handle=await window.showSaveFilePicker({suggestedName:name});const writable=await handle.createWritable();await writable.write(blob);await writable.close();return true}catch(e){if(e.name==='AbortError')return false}}const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),9000);return true}
function pickFiles(accept,multiple,done){
 const i=document.createElement('input');
 i.type='file';
 i.accept=accept;
 i.multiple=multiple;
 i.style.cssText='position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
 const cleanup=()=>{try{i.remove()}catch{}};
 i.onchange=()=>{const list=[...(i.files||[])];cleanup();done(list)};
 i.addEventListener('cancel',cleanup,{once:true});
 document.body.appendChild(i);
 i.click();
}
function fileToCoverDataUrl(file,maxSize=480){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=()=>reject(new Error('Could not read image'));
  reader.onload=()=>{
   const img=new Image();
   img.onerror=()=>reject(new Error('Unsupported image format'));
   img.onload=()=>{
    const canvas=document.createElement('canvas');
    const size=Math.min(maxSize,Math.max(img.naturalWidth,img.naturalHeight)||maxSize);
    canvas.width=size;canvas.height=size;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#101218';ctx.fillRect(0,0,size,size);
    const scale=Math.max(size/img.naturalWidth,size/img.naturalHeight);
    const dw=img.naturalWidth*scale,dh=img.naturalHeight*scale;
    ctx.drawImage(img,(size-dw)/2,(size-dh)/2,dw,dh);
    resolve(canvas.toDataURL('image/jpeg',0.86));
   };
   img.src=reader.result;
  };
  reader.readAsDataURL(file);
 });
}
async function addLocal(files,{silent=false,refresh=true}={}){
 if(!files||!files.length)return 0;
 let n=0,skipped=0,dupes=0;
 for(const f of files){
  if(!isSupportedAudioFile(f)){skipped++;continue}
  const base=String(f.name||'Local audio').replace(/\.[^.]+$/,'');
  const [a,...b]=base.split(' - ');
  const id=`local:${f.name}:${f.size}:${f.lastModified}`;
  if(lib.local.some(t=>t.id===id)){dupes++;continue}
  try{
   const mime=inferAudioMimeType(f);
   const stored=f.type&&f.type.startsWith('audio/')?f:new Blob([f],{type:mime});
   await tx('files','readwrite',s=>s.put(stored,id));
  }catch{if(!silent)toast('Storage is full');break}
  lib.local.push({id,source:'local',title:b.join(' - ')||base,artist:b.length?a:'Local file',album:'',art:'',file:f.name});
  n++;
 }
 await save();
 if(!silent){
  if(n)toast(`Added ${n} audio file${n===1?'':'s'}${dupes?` (${dupes} duplicate${dupes===1?'':'s'} skipped)`:''}`);
  else if(dupes)toast('Selected audio file is already in your library.');
  else if(skipped)toast('No supported audio file found. Try MP3, M4A, AAC, WAV, or FLAC.');
 }
 if(refresh)render();
 return n;
}
async function scanDownloadsFolder({handle:providedHandle=null}={}){
 if(downloadsFolderBusy)return 0;
 downloadsFolderBusy=true;
 try{
  const handle=providedHandle||await tx('kv','readonly',s=>s.get('downloadsFolderHandle')).catch(()=>null);
  if(!handle||typeof handle.entries!=='function'||typeof handle.queryPermission!=='function')return 0;
  const permission=await handle.queryPermission({mode:'read'}).catch(()=> 'denied');
  if(permission!=='granted')return 0;
  const incoming=[];
  for await(const [name,entry] of handle.entries()){
   if(entry.kind!=='file')continue;
   try{
    const file=await entry.getFile();
    if(!file.size||!isSupportedAudioFile(file))continue;
    const id=`local:${file.name}:${file.size}:${file.lastModified}`;
    if(lib.local.some(track=>track.id===id))continue;
    incoming.push(file);
   }catch{}
  }
  if(!incoming.length)return 0;
  const added=await addLocal(incoming,{silent:true,refresh:false});
  if(added){
   renderTopArtists(lastTrendingTracks);
   toast(`Automatically added ${added} audio file${added===1?'':'s'} from the watched folder.`);
  }
  return added;
 }finally{
  downloadsFolderBusy=false;
 }
}
function startDownloadsFolderPolling(handle){
 if(downloadsFolderTimer)clearInterval(downloadsFolderTimer);
 downloadsFolderTimer=setInterval(()=>{
  if(!document.hidden)scanDownloadsFolder({handle}).catch(()=>{});
 },5000);
}
async function startSavedDownloadsFolderSync(){
 const handle=await tx('kv','readonly',s=>s.get('downloadsFolderHandle')).catch(()=>null);
 if(!handle||typeof handle.queryPermission!=='function')return;
 const permission=await handle.queryPermission({mode:'read'}).catch(()=> 'denied');
 if(permission!=='granted')return;
 await scanDownloadsFolder({handle});
 startDownloadsFolderPolling(handle);
}
async function enableDownloadsFolderSync(){
 if(typeof window.showDirectoryPicker!=='function'){
  toast('Automatic folder sync is not supported in this browser. Use Import Local Music instead.');
  return;
 }
 try{
  const handle=await window.showDirectoryPicker({mode:'read'});
  const permission=await handle.requestPermission({mode:'read'});
  if(permission!=='granted'){
   toast('Folder access was not granted. Rythm cannot watch it.');
   return;
  }
  await tx('kv','readwrite',s=>s.put(handle,'downloadsFolderHandle'));
  const added=await scanDownloadsFolder({handle});
  startDownloadsFolderPolling(handle);
  toast(added
   ? `Folder connected. Added ${added} existing audio file${added===1?'':'s'}; new files will sync while Rythm is open.`
   : 'Folder connected. New audio files will be added automatically while Rythm is open.');
 }catch(error){
  if(error?.name!=='AbortError')toast(error?.message||'Could not connect that folder.');
 }
}
async function downloadToLibrary(track,button){
 const permittedSources=new Set(['audius','jamendo','archive','openverse','wikimedia']);
 if(!track||!track.download||!permittedSources.has(String(track.source||''))||track.isPreview){
  toast('This result does not have an authorised full-file download.');
  return;
 }
 const sourceId=String(track.id||'');
 const existing=lib.local.find(item=>item.downloadSource===track.source&&item.downloadTrackId===sourceId);
 if(existing){toast('This track is already in your Library.');if(button){button.textContent='Saved';button.disabled=true}return}
 const oldLabel=button?.textContent||'↓ Save to Library';
 if(button){button.disabled=true;button.textContent='Saving…'}
 let saved=false;
 try{
  const downloadUrl=new URL(track.download);
  if(!['https:','http:'].includes(downloadUrl.protocol))throw new Error('The download link is not a valid HTTPS resource.');
  const proxyBase=String(window.RYTHM_CONFIG?.PROXY_BASE_URL||'').trim().replace(/\/$/,'');
  if(!proxyBase)throw new Error('Rythm’s download service is not configured.');
  const rawId=sourceId.startsWith(String(track.source)+':')?sourceId.slice(String(track.source).length+1):sourceId;
  const endpoint=new URL(proxyBase+'/download');
  endpoint.searchParams.set('source',String(track.source));
  let outputId=rawId;
  if(track.source==='archive'){
   const splitAt=rawId.indexOf(':');
   if(splitAt<1)throw new Error('This Internet Archive result has an invalid file reference.');
   outputId=rawId.slice(0,splitAt);
   endpoint.searchParams.set('file',rawId.slice(splitAt+1));
  }
  endpoint.searchParams.set('id',outputId);
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),90000);
  let response;
  try{
   response=await fetch(endpoint.href,{method:'GET',headers:{Accept:'audio/*, application/octet-stream'},mode:'cors',credentials:'omit',signal:controller.signal,cache:'no-store'});
  }finally{clearTimeout(timeout)}
  if(!response.ok){
   const payload=await response.json().catch(()=>({}));
   throw new Error(payload.error||('Rythm download service returned HTTP '+response.status+'.'));
  }
  const declaredSize=Number(response.headers.get('content-length'))||0;
  const maxBytes=150*1024*1024;
  if(declaredSize>maxBytes)throw new Error('This audio file is larger than the 150 MB in-app import limit.');
  const blob=await response.blob();
  if(!blob.size)throw new Error('The provider returned an empty audio file.');
  if(blob.size>maxBytes)throw new Error('This audio file is larger than the 150 MB in-app import limit.');
  const contentType=String(response.headers.get('content-type')||blob.type||'').split(';')[0].trim().toLowerCase();
  if(contentType&&!contentType.startsWith('audio/')&&!['application/octet-stream','binary/octet-stream','application/ogg'].includes(contentType)){
   throw new Error('The provider did not return an audio file.');
  }
  const pathMatch=downloadUrl.pathname.match(/\.([a-z0-9]{2,5})$/i);
  const disposition=response.headers.get('content-disposition')||'';
  const serverName=disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]||disposition.match(/filename="?([^";]+)"?/i)?.[1]||'';
  const extension=fileExtension(blob,serverName?serverName.split('.').pop().toLowerCase():(pathMatch?pathMatch[1].toLowerCase():'mp3'));
  const safeBase=[track.artist||'Unknown artist',track.title||'Downloaded track'].join(' - ')
   .replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/\s+/g,' ').trim();
  let fileName=safeBase+'.'+extension;
  if(serverName){
   try{const decoded=decodeURIComponent(serverName);if(decoded&&decoded.length<190)fileName=decoded.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')}
   catch{}
  }
  const mime=contentType.startsWith('audio/')?contentType:inferAudioMimeType({name:fileName,type:''});
  const file=new File([blob],fileName,{type:mime,lastModified:Date.now()});
  if(!isSupportedAudioFile(file))throw new Error('The downloaded file format is not supported by Rythm.');
  const id='local:download:'+String(track.source)+':'+sourceId.replace(/[^a-z0-9:_-]/gi,'_');
  const stored=new Blob([blob],{type:mime});
  await tx('files','readwrite',store=>store.put(stored,id));
  lib.local.unshift({
   id,source:'local',title:String(track.title||'Downloaded track'),artist:String(track.artist||'Unknown artist'),
   album:String(track.album||''),duration:Number(track.duration)||0,art:String(track.art||''),file:fileName,
   downloadSource:String(track.source),downloadTrackId:sourceId,downloadLicense:String(track.license||''),
   downloadLicenseUrl:String(track.licenseUrl||''),downloadAttribution:String(track.attribution||''),
   downloadPage:String(track.page||'')
  });
  await save();
  saved=true;
  if(button){button.textContent='Saved';button.classList.add('is-saved')}
  toast('Downloaded and saved to your Library.');
 }catch(error){
  const message=String(error?.message||'');
  if(/failed to fetch|network|cors|abort/i.test(message)){
   toast('This provider blocked the in-app transfer. Try its original source page.');
  }else{
   toast(message||'Could not save this download.');
  }
 }finally{
  if(button&&!saved){button.disabled=false;button.textContent=oldLabel}
 }
}
function editLocalTrack(t){
 const original=lib.local.find(x=>x.id===t.id);if(!original)return;
 const d=$('#pick');
 let draftArt=original.art||'';
 d.innerHTML=`<b>Edit song details</b>
  <form method="dialog" class="song-edit-form">
   <div class="song-edit-cover-row">
    <div id="editCoverPreview" class="song-edit-cover-preview" role="img" aria-label="Song cover preview">${draftArt?`<img src="${esc(draftArt)}" alt="">`:'<span>♫</span>'}</div>
    <div class="song-edit-cover-actions">
     <button type="button" data-pick-cover>Upload cover</button>
     <button type="button" data-clear-cover ${draftArt?'':'hidden'}>Remove cover</button>
     <small>Choose from Photos or Files, or paste an image URL below.</small>
    </div>
   </div>
   <label><span>Song title</span><input name="title" value="${esc(original.title||'')}" placeholder="Song title" required></label>
   <label><span>Artist</span><input name="artist" value="${esc(original.artist||'')}" placeholder="Artist name (collabs supported)"></label>
   <label><span>Album</span><input name="album" value="${esc(original.album||'')}" placeholder="Album name"></label>
   <label><span>Cover image URL</span><input name="artUrl" value="${esc(draftArt.startsWith('data:')?'':draftArt)}" placeholder="https://… (optional)"></label>
   <label class="song-edit-check"><input type="checkbox" name="fetchLyrics"><span>Search &amp; save synced lyrics after saving</span></label>
   <div class="pick-actions">
    <button type="button" data-cancel>Cancel</button>
    <button type="submit" class="primary-btn">Save changes</button>
   </div>
  </form>`;
 const preview=d.querySelector('#editCoverPreview');
 const clearBtn=d.querySelector('[data-clear-cover]');
 const artUrlInput=d.querySelector('[name="artUrl"]');
 const renderPreview=()=>{
  preview.innerHTML=draftArt?`<img src="${esc(draftArt)}" alt="" onerror="this.remove()">`:'<span>♫</span>';
  if(clearBtn)clearBtn.hidden=!draftArt;
 };
 artUrlInput.oninput=()=>{
  const val=artUrlInput.value.trim();
  draftArt=val;
  renderPreview();
 };
 d.onclick=e=>{
  if(e.target.closest('[data-cancel]')){d.onclick=null;d.close();return}
  if(e.target.closest('[data-clear-cover]')){draftArt='';artUrlInput.value='';renderPreview();return}
  if(e.target.closest('[data-pick-cover]')){
   pickFiles('image/*,.jpg,.jpeg,.png,.webp,.heic',false,async([imgFile])=>{
    if(!imgFile)return;
    try{
     draftArt=await fileToCoverDataUrl(imgFile,480);
     artUrlInput.value='';
     renderPreview();
     toast('Cover image ready — tap Save changes');
    }catch{toast('Could not read that image. Try a JPG, PNG, or WebP.')}
   });
  }
 };
 d.querySelector('form').onsubmit=async e=>{
  e.preventDefault();
  const fd=new FormData(e.target);
  const newTitle=String(fd.get('title')||'').trim()||original.title;
  const newArtist=String(fd.get('artist')||'').trim()||'Unknown artist';
  const newAlbum=String(fd.get('album')||'').trim();
  const typedUrl=String(fd.get('artUrl')||'').trim();
  const finalArt=typedUrl||draftArt||'';
  const wantLyrics=e.target.elements.fetchLyrics?.checked;
  Object.assign(original,{title:newTitle,artist:newArtist,album:newAlbum,art:finalArt});
  const sync=a=>(a||[]).forEach(x=>{if(x.id===t.id)Object.assign(x,{title:newTitle,artist:newArtist,album:newAlbum,art:finalArt})});
  sync(lib.likes);sync(lib.recent);sync(lib.queue);lib.playlists.forEach(p=>sync(p.tracks));
  if(cur()?.id===t.id){
   syncMediaSession({track:cur(),forceMetadata:true,forcePosition:true});
   if(wantLyrics)currentLyrics.trackId='';
  }
  d.onclick=null;d.close();
  await save();paint();render();
  toast('Song details updated');
  if(wantLyrics){
   const target=cur()?.id===t.id?cur():original;
   await searchAndSaveLyrics(target,{overrideArtist:newArtist,overrideTitle:newTitle,silent:false,openPanel:cur()?.id===t.id});
  }
 };
 d.oncancel=()=>{d.onclick=null};
 d.showModal();
}
function editPlaylist(p){
 if(!p)return;
 const d=$('#pick');
 let draftArt=p.customArt||'';
 d.innerHTML=`<b>Edit playlist</b>
  <form method="dialog" class="song-edit-form">
   <div class="song-edit-cover-row">
    <div id="plCoverPreview" class="song-edit-cover-preview" role="img" aria-label="Playlist cover preview">${draftArt?`<img src="${esc(draftArt)}" alt="">`:'<span>CD</span>'}</div>
    <div class="song-edit-cover-actions">
     <button type="button" data-pick-pl-cover>Upload cover</button>
     <button type="button" data-reset-pl-cover ${draftArt?'':'hidden'}>Use CD case (auto)</button>
     <small>Pick a custom cover image, paste a URL, or reset to the jewel case using song #1.</small>
    </div>
   </div>
   <label><span>Playlist name</span><input name="name" value="${esc(p.name||'')}" placeholder="Playlist name" required></label>
   <label><span>Custom cover URL</span><input name="artUrl" value="${esc(draftArt.startsWith('data:')?'':draftArt)}" placeholder="https://… (optional)"></label>
   <div class="pl-order-section">
    <span>Organise track order</span>
    <div class="pl-order-row">
     <button type="button" data-pl-sort="flow">Rythm Flow</button>
     <button type="button" data-pl-sort="artist">Artist A–Z</button>
     <button type="button" data-pl-sort="title">Title A–Z</button>
     <button type="button" data-pl-sort="reverse">Reverse</button>
    </div>
   </div>
   <div class="pick-actions">
    <button type="button" data-cancel>Cancel</button>
    <button type="submit" class="primary-btn">Save playlist</button>
   </div>
  </form>`;
 const preview=d.querySelector('#plCoverPreview');
 const resetBtn=d.querySelector('[data-reset-pl-cover]');
 const artUrlInput=d.querySelector('[name="artUrl"]');
 const renderPreview=()=>{
  preview.innerHTML=draftArt?`<img src="${esc(draftArt)}" alt="" onerror="this.remove()">`:'<span>CD</span>';
  if(resetBtn)resetBtn.hidden=!draftArt;
 };
 artUrlInput.oninput=()=>{draftArt=artUrlInput.value.trim();renderPreview()};
 d.onclick=e=>{
  if(e.target.closest('[data-cancel]')){d.onclick=null;d.close();return}
  if(e.target.closest('[data-reset-pl-cover]')){draftArt='';artUrlInput.value='';renderPreview();return}
  if(e.target.closest('[data-pick-pl-cover]')){
   pickFiles('image/*,.jpg,.jpeg,.png,.webp,.heic',false,async([imgFile])=>{
    if(!imgFile)return;
    try{draftArt=await fileToCoverDataUrl(imgFile,480);artUrlInput.value='';renderPreview();toast('Cover ready — tap Save playlist')}
    catch{toast('Could not read that image. Try a JPG, PNG, or WebP.')}
   });
   return;
  }
  const sortBtn=e.target.closest('[data-pl-sort]');
  if(sortBtn){
   const mode=sortBtn.dataset.plSort;
   if(p.tracks.length<2)return toast('Add at least 2 tracks to organise.');
   if(mode==='flow')p.tracks=synchronizeQueueOrder(p.tracks);
   else if(mode==='artist')p.tracks=[...p.tracks].sort((a,b)=>String(a.artist||'').localeCompare(String(b.artist||''))||String(a.title||'').localeCompare(String(b.title||'')));
   else if(mode==='title')p.tracks=[...p.tracks].sort((a,b)=>String(a.title||'').localeCompare(String(b.title||'')));
   else if(mode==='reverse')p.tracks=[...p.tracks].reverse();
   save();render();
   toast(mode==='flow'?'Playlist organised with Rythm Flow!':'Playlist order updated');
  }
 };
 d.querySelector('form').onsubmit=async e=>{
  e.preventDefault();
  const fd=new FormData(e.target);
  p.name=String(fd.get('name')||'').trim()||p.name;
  const typedUrl=String(fd.get('artUrl')||'').trim();
  p.customArt=typedUrl||draftArt||'';
  d.onclick=null;d.close();
  await save();renderSidebarPlaylists();render();
  toast('Playlist updated');
 };
 d.oncancel=()=>{d.onclick=null};
 d.showModal();
}
async function refreshStorageStatus(){
 if(!navigator.storage)return;
 try{
  const [persisted,est]=await Promise.all([
   navigator.storage.persisted?navigator.storage.persisted():Promise.resolve(false),
   navigator.storage.estimate?navigator.storage.estimate():Promise.resolve({})
  ]);
  storageStatus={
   supported:true,checked:true,persisted:!!persisted,
   usageMB:(est?.usage||0)/(1024*1024),
   quotaMB:(est?.quota||0)/(1024*1024)
  };
  const label=$('#storagePermLabel'),usage=$('#storageUsageLabel');
  if(label)label.textContent=storageStatus.persisted?'Persistent storage granted':'Standard browser storage';
  if(usage&&storageStatus.quotaMB>0)usage.textContent=`${storageStatus.usageMB.toFixed(1)} MB used of ${storageStatus.quotaMB>=1024?(storageStatus.quotaMB/1024).toFixed(1)+' GB':storageStatus.quotaMB.toFixed(0)+' MB'}`;
 }catch{}
}
function applyPendingUpdate(){
 const worker=swRegistration?.waiting||waitingSw;
 if(!worker){
  if(swRegistration?.installing){toast('A Rythm update is still downloading. The Update now button will appear when it is ready.');return}
  toast('No update is ready yet. Tap Check updates first.');
  return;
 }
 waitingSw=worker;
 try{
  worker.postMessage('skip');
  toast('Installing Rythm update…');
 }catch{
  toast('Could not start the Rythm update. Please check again.');
 }
}
async function checkForAppUpdates(){
 if(!('serviceWorker'in navigator)){toast('This browser does not support app updates.');return}
 toast('Checking for updates…');
 try{
  if(!swRegistration){
   const scope=new URL('./',import.meta.url).pathname;
   swRegistration=await navigator.serviceWorker.getRegistration(scope);
   if(!swRegistration){
    swRegistration=await navigator.serviceWorker.register(new URL('./sw.js',import.meta.url),{scope,updateViaCache:'none'});
   }
  }
  const registration=swRegistration;
  await registration.update();
  if(registration.waiting){
   waitingSw=registration.waiting;
   if(updateMode==='auto'){applyPendingUpdate();return}
   render();
   toast('New update ready — tap Update now!');
   return;
  }
  if(registration.installing){
   toast('Rythm found an update and is downloading it. Update now will appear when it is ready.');
   return;
  }
  toast('You are already on the latest version of Rythm.');
 }catch(error){
  console.error('Rythm update check failed',error);
  toast('Could not check for updates right now.');
 }
}
function openQueueSyncModal(){
 if(lib.queue.length<2)return toast('Add at least 2 tracks to your queue to use Rythm Flow.');
 const currentTrack=cur();
 if(isPlaylistQueue){
  lib.queue=synchronizeQueueOrder(lib.queue,{keepTrackId:currentTrack?.id||''});
  lib.index=0;
  save();paint();
  toast('Playlist queue organised with Rythm Flow!');
  return;
 }
 const genres=summarizeQueueGenres(lib.queue);
 const d=$('#pick');
 d.innerHTML=`<b>Rythm Flow · Synchronise Queue</b><p>Pick a preferred vibe from your queue so endings and beginnings match smoothly.</p><div class="genre-sync-list"><button type="button" class="primary-btn" data-flow-genre="">All vibes (Best blend · ${lib.queue.length})</button>${genres.map(g=>`<button type="button" data-flow-genre="${esc(g.genre)}">${esc(g.genre)} · ${g.count}</button>`).join('')}</div><button type="button" data-cancel>Cancel</button>`;
 d.onclick=e=>{
  if(e.target.closest('[data-cancel]')){d.onclick=null;d.close();return}
  const btn=e.target.closest('[data-flow-genre]');if(!btn)return;
  const preferredGenre=btn.dataset.flowGenre||'';
  d.onclick=null;d.close();
  lib.queue=synchronizeQueueOrder(lib.queue,{preferredGenre,keepTrackId:currentTrack?.id||''});
  lib.index=0;
  save();paint();
  toast(preferredGenre?`Queue synced for ${preferredGenre} flow`:'Queue synced for smooth Mix & Blend flow!');
 };
 d.oncancel=()=>{d.onclick=null};
 d.showModal();
}
async function importShared(){
 const pending=await tx('incomingShares','readonly',s=>s.getAll()).catch(()=>[]);
 if(!pending.length){toast('No shared audio files waiting');return}
 let count=0;
 for(const item of pending){
  for(const f of (item.files||[]).filter(x=>x.blob&&isSupportedAudioFile(x))){
   await addLocal([new File([f.blob],f.name||'Shared audio',{type:inferAudioMimeType(f),lastModified:Date.now()})]);count++;
  }
  await tx('incomingShares','readwrite',s=>s.delete(item.id));
 }
 toast(count?('Imported '+count+' shared audio file'+(count===1?'':'s')):'No audio file was included in that share');
 location.hash='library';
}

view.oninput=e=>{
 const windowSlider=e.target.closest('[data-app-window-scale]');
 if(windowSlider){applyAppWindowScale(windowSlider.value,true);return}
 const glassSlider=e.target.closest('[data-glass-intensity]');
 if(glassSlider){
  currentGlassIntensity=normalizeGlassIntensity(glassSlider.value);
  const valEl=$('#glassIntensityVal');if(valEl)valEl.textContent=`${currentGlassIntensity}%`;
  applyAppearanceTokens(resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),true);
  return;
 }
 const claritySlider=e.target.closest('[data-bg-clarity]');
 if(claritySlider){
  currentBgClarity=normalizeBgClarity(claritySlider.value);
  const valEl=$('#bgClarityVal');if(valEl)valEl.textContent=`${currentBgClarity}%`;
  applyAppearanceTokens(resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),true);
 }
};

view.onclick=async e=>{
 const activeTrackMenu=e.target.closest('.music-result-more');
 const windowSizeStep=e.target.closest('[data-app-window-size-step]');
 if(windowSizeStep){applyAppWindowScale(appWindowScale+Number(windowSizeStep.dataset.appWindowSizeStep||0),true);return}
 view.querySelectorAll('.music-result-more[open]').forEach(menu=>{if(menu!==activeTrackMenu)menu.open=false});
 if(activeTrackMenu&&e.target.closest('.music-result-more-menu'))activeTrackMenu.open=false;
 const themePick=e.target.closest('[data-theme-pick]');
 if(themePick){
  applyTheme(themePick.dataset.themePick,currentGlassMode,true);
  render();
  toast(`Theme set to ${formatThemeLabel(currentThemeMode)}`);
  return;
 }
 const glassPick=e.target.closest('[data-glass-pick]');
 if(glassPick){
  applyTheme(currentThemeMode,glassPick.dataset.glassPick,true);
  render();
  toast(currentGlassMode==='full'?'Full glass blur enabled':'Subtle glass surface enabled');
  return;
 }
 const bgPick=e.target.closest('[data-bg-pick]');
 if(bgPick){
  const [kind,choice]=bgPick.dataset.bgPick.split(':');
  if(kind==='light')lightWallpaperChoice=normalizeWallpaperChoice('light',choice);
  else darkWallpaperChoice=normalizeWallpaperChoice('dark',choice);
  applyAppearanceTokens(resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),true);
  render();
  toast(`${kind==='light'?'Light':'Dark'} mode background updated`);
  return;
 }
 const bgUpload=e.target.closest('[data-bg-upload]');
 if(bgUpload){
  const kind=bgUpload.dataset.bgUpload==='light'?'light':'dark';
  pickFiles('image/*,.jpg,.jpeg,.png,.webp,.heic',false,async([imgFile])=>{
   if(!imgFile)return;
   try{
    const dataUrl=await fileToCoverDataUrl(imgFile,1440);
    await tx('kv','readwrite',s=>s.put(dataUrl,`bg.custom.${kind}`));
    if(kind==='light'){lightCustomWallpaper=dataUrl;lightWallpaperChoice='custom'}
    else{darkCustomWallpaper=dataUrl;darkWallpaperChoice='custom'}
    applyAppearanceTokens(resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),true);
    render();
    toast(`Custom ${kind} background saved`);
   }catch{toast('Could not read that image. Try a JPG, PNG, or WebP.')}
  });
  return;
 }
 const bgReset=e.target.closest('[data-bg-reset]');
 if(bgReset){
  const kind=bgReset.dataset.bgReset==='light'?'light':'dark';
  await tx('kv','readwrite',s=>s.delete(`bg.custom.${kind}`)).catch(()=>{});
  if(kind==='light'){lightCustomWallpaper='';if(lightWallpaperChoice==='custom')lightWallpaperChoice='default'}
  else{darkCustomWallpaper='';if(darkWallpaperChoice==='custom')darkWallpaperChoice='default'}
  applyAppearanceTokens(resolveEffectiveTheme(currentThemeMode,themeMedia?themeMedia.matches:true),true);
  render();
  toast(`Reset custom ${kind} background`);
  return;
 }
 const tabBtn=e.target.closest('[data-settings-tab]');
 if(tabBtn){
  settingsTab=tabBtn.dataset.settingsTab;
  render();
  return;
 }
 const dq=e.target.closest('[data-discover-query]');
 if(dq&&activeDiscoverHandlers){activeDiscoverHandlers.run(dq.dataset.discoverQuery);return}
 if(e.target.closest('[data-discover-clear]')&&activeDiscoverHandlers){activeDiscoverHandlers.clear();return}
 if(e.target.closest('[data-toggle-mix-blend]')){
  mixBlendEnabled=!mixBlendEnabled;
  if(!mixBlendEnabled)cancelCrossfade();
  try{localStorage.setItem(MIX_BLEND_STORAGE_KEY,mixBlendEnabled?'1':'0')}catch{}
  render();paint();
  toast(mixBlendEnabled?`Mix & Blend on (${mixBlendSeconds}s crossfade) — Rythm Flow unlocked in Queue`:'Mix & Blend turned off');
  return;
 }
 const mixSec=e.target.closest('[data-mix-sec]');
 if(mixSec){
  mixBlendSeconds=normalizeCrossfadeSeconds(mixSec.dataset.mixSec);
  try{localStorage.setItem(MIX_DURATION_STORAGE_KEY,String(mixBlendSeconds))}catch{}
  render();paint();
  toast(`Crossfade set to ${mixBlendSeconds}s`);
  return;
 }
 const updModeBtn=e.target.closest('[data-update-mode]');
 if(updModeBtn){
  updateMode=normalizeUpdateMode(updModeBtn.dataset.updateMode);
  try{localStorage.setItem(UPDATE_MODE_STORAGE_KEY,updateMode)}catch{}
  if(updateMode==='auto'&&waitingSw)applyPendingUpdate();
  render();
  toast(updateMode==='auto'?'Auto update enabled':'Manual update enabled');
  return;
 }
 if(e.target.closest('[data-request-storage]')){
  if(!navigator.storage?.persist){toast('This browser manages storage automatically.');return}
  try{
   const granted=await navigator.storage.persist();
   await refreshStorageStatus();
   render();
   toast(granted?'Persistent device storage granted!':'Browser kept standard storage mode.');
  }catch{toast('Could not request storage permission.')}
  return;
 }
 if(e.target.closest('[data-check-update]')){
  await checkForAppUpdates();
  return;
 }
 if(e.target.closest('[data-apply-update]')){applyPendingUpdate();return}
 if(e.target.closest('[data-toggle-auto-lyrics]')){
  autoLyricsEnabled=!autoLyricsEnabled;
  try{localStorage.setItem(AUTO_LYRICS_STORAGE_KEY,autoLyricsEnabled?'1':'0')}catch{}
  render();
  toast(autoLyricsEnabled?'Auto-fetch lyrics enabled':'Auto-fetch lyrics turned off');
  return;
 }
 if(e.target.closest('[data-open-eq]')){P.equalizer();return}
 if(e.target.closest('[data-clear-recent]')){
  if(!lib.recent.length)return toast('Listening history is already empty.');
  lib.recent=[];save();render();toast('Recent listening history cleared.');return;
 }
 if(e.target.closest('[data-toggle-trending]')){
  showAllTrending=!showAllTrending;
  const target=$('#audiusResults');
  if(target&&lastTrendingTracks.length){target.innerHTML=trendingTableRows(lastTrendingTracks);paint()}
  return;
 }
 if(e.target.closest('[data-hero-play]')){
  if(lastTrendingTracks.length)return playList(lastTrendingTracks,0);
  if(lib.recent.length)return playList(lib.recent,0);
  toast('Loading trending tracks…');
  return;
 }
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
 const g=e.target.closest('[data-g]');if(g){if(!$('#audiusResults'))return;renderId++;return fill('#audiusResults',()=>audius.trending(g.dataset.g),trendingTableRows)}
 const stackCard=e.target.closest('.discover-stack-card');
 if(stackCard&&!e.target.closest('[data-a]')){
  const idx=Number(stackCard.dataset.stackIdx);
  if(Number.isFinite(idx)){
   if(idx===activeTop10Index){
    const entry=lists[stackCard.dataset.l];
    if(entry)return playList(entry.list,idx);
   }else{
    activeTop10Index=idx;
    view.querySelectorAll('.discover-stack-card').forEach((card,cIdx)=>card.classList.toggle('is-active',cIdx===idx));
    return;
   }
  }
 }
 const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a,row=b.closest('[data-i]'),p=lib.playlists.find(p=>location.hash==='#pl/'+p.id);
 if(row){const {list,pl}=lists[row.dataset.l],i=+row.dataset.i,t=list[i];if(a==='open'){toast('Track details are available under Track details.');return}if(a==='resolve'||a==='find-full'){const query=[t.title,t.artist].filter(Boolean).join(' ');location.hash='search';setTimeout(()=>{const form=view.querySelector('form');if(form?.elements?.q){form.elements.q.value=query;form.requestSubmit()}},80);return}if(a==='edit'){editLocalTrack(t);return}
  if(a==='play')return playList(list,i,{fromPlaylist:!!pl,playlistId:pl?.id||''});if(a==='like')return P.like(t);if(a==='add')return choose(t);
  if(a==='queue'){lib.queue.push(t);lib.original?.push(t);save();paint();return toast('Added to queue')}
  if(a==='dl')return downloadToLibrary(t,b);
  if(a==='export'){const f=await tx('files','readonly',s=>s.get(t.id));return f&&saveFile(f,t.file)}
  if(a==='forget'){if(!await askConfirm('Delete local file','Delete this file from Rythm?','Delete'))return;await tx('files','readwrite',s=>s.delete(t.id));lib.local=lib.local.filter(x=>x.id!==t.id)}
  if(a==='drop')pl.tracks.splice(i,1);
  if(a==='up'&&i)[pl.tracks[i-1],pl.tracks[i]]=[pl.tracks[i],pl.tracks[i-1]];
  if(a==='down'&&i<pl.tracks.length-1)[pl.tracks[i+1],pl.tracks[i]]=[pl.tracks[i],pl.tracks[i+1]]}
 else if(a==='play-all-saved'){
  const savedPlayable=mergeTrackPools(lib.local,lib.likes).filter(hasRythmPlayback);
  if(!savedPlayable.length)return toast('No saved songs available to play yet.');
  playList(savedPlayable,0,{fromPlaylist:false});
  toast(`Playing ${savedPlayable.length} saved track${savedPlayable.length===1?'':'s'}`);
  return;
 }
 else if(a==='new'){if(!await newList())return}
 else if(a==='import')return pickFiles(AUDIO_ACCEPT,true,addLocal);
 else if(a==='watch-downloads')return enableDownloadsFolderSync();
 else if(a==='show-mp3juice'){const panel=$('#mp3juicePanel');if(panel){panel.open=true;panel.scrollIntoView({behavior:'smooth',block:'start'})}return;}
 else if(a==='backup')return saveFile(new Blob([JSON.stringify({likes:lib.likes,playlists:lib.playlists})],{type:'application/json'}),'rythm-backup.json');
 else if(a==='restore')return pickFiles('.json',false,async([f])=>{try{const d=JSON.parse(await f.text());if(!Array.isArray(d.likes)||!Array.isArray(d.playlists))throw 0;lib.likes=d.likes;lib.playlists=d.playlists.map(p=>({id:String(p.id).replace(/\W/g,''),name:String(p.name),customArt:String(p.customArt||''),tracks:[...p.tracks]}));await save();render();toast('Backup restored')}catch{toast('That is not a Rythm backup')}});
 else if(a==='all'||a==='mix'){if(!p.tracks.length)return;lib.shuffle=a==='mix';return playList(p.tracks,a==='mix'?Math.random()*p.tracks.length|0:0,{fromPlaylist:true,playlistId:p.id})}
 else if(a==='flow-pl'){if(p.tracks.length<2)return toast('Add at least 2 tracks to use Rythm Flow.');p.tracks=synchronizeQueueOrder(p.tracks);save();render();toast('Playlist organised with Rythm Flow!');return}
 else if(a==='edit-pl'){editPlaylist(p);return}
 else if(a==='rename'){const n=await askText('Rename playlist',p.name,'New playlist name');if(n)p.name=n}
 else if(a==='delete'){if(!await askConfirm('Delete playlist',`Delete "${p.name}"?`,'Delete'))return;lib.playlists=lib.playlists.filter(x=>x!==p)}
 save();render()};
$('#sidebar')?.addEventListener('click',e=>{
 const libraryLink=e.target.closest('a[data-route="library"]');
 if(!libraryLink)return;
 e.preventDefault();
 let target=lastLibraryRoute||'#library';
 if(!/^#(?:library(?:\/(?:likes|recent))?|pl\/[a-z0-9_-]+)$/i.test(target))target='#library';
 if(target.startsWith('#pl/')&&!lib.playlists.some(playlist=>playlist.id===target.slice(4)))target='#library';
 const current=location.hash||'#home';
 if(current===target)target='#library';
 if(current!==target)location.hash=target;
});
$('#sideSearch')?.addEventListener('submit',e=>{
 e.preventDefault();
 const q=$('#sideSearchInput')?.value.trim();
 if(!q)return;
 location.hash='search';
 setTimeout(()=>{
  const form=view.querySelector('form');
  if(form?.elements?.q){form.elements.q.value=q;form.requestSubmit()}
 },60);
});
$('#sideNewPlaylist')?.addEventListener('click',async()=>{
 const p=await newList();
 if(p){location.hash='pl/'+p.id;toast('Playlist created')}
});
$('#sidePlaylists')?.addEventListener('click',async e=>{
 const del=e.target.closest('[data-side-del]');if(!del)return;
 const id=del.dataset.sideDel;
 const target=lib.playlists.find(p=>p.id===id);if(!target)return;
 if(!await askConfirm('Delete playlist',`Delete "${target.name}"?`,'Delete'))return;
 lib.playlists=lib.playlists.filter(p=>p.id!==id);
 save();renderSidebarPlaylists();
 if(location.hash==='#pl/'+id)location.hash='library';
 else if(location.hash==='#library')render();
 toast('Playlist deleted');
});
$('#histBack')?.addEventListener('click',()=>history.back());
$('#histForward')?.addEventListener('click',()=>history.forward());
const cycleTheme=()=>{
 const next=getNextThemeMode(currentThemeMode);
 applyTheme(next,currentGlassMode,true);
 if((location.hash.slice(1)||'home').split('/')[0]==='settings')render();
 toast(`Theme: ${formatThemeLabel(next)}`);
};
$('#quickTheme')?.addEventListener('click',cycleTheme);
$('#mobileThemeBtn')?.addEventListener('click',cycleTheme);
$('#quickQueue')?.addEventListener('click',()=>P.queue());
$('#topArtists')?.addEventListener('click',e=>{
 const btn=e.target.closest('[data-artist-search]');if(!btn)return;
 const q=btn.dataset.artistSearch;
 location.hash='search';
 setTimeout(()=>{
  const form=view.querySelector('form');
  if(form?.elements?.q){form.elements.q.value=q;form.requestSubmit()}
 },60);
});
const handlePlayerClick=e=>{
 const queueCd=e.target.closest('[data-np-queue-index]');
 if(queueCd){
  const nextIndex=Number(queueCd.dataset.npQueueIndex);
  if(Number.isInteger(nextIndex)&&nextIndex>lib.index&&nextIndex<lib.queue.length){lib.index=nextIndex;load(true,0)}
  return;
 }
 const moreBtn=$('#npMoreBtn'),moreMenu=$('#npMoreMenu');
 if(e.target.closest('[data-player-more]')){
  if(moreMenu&&moreBtn){
   moreMenu.hidden=!moreMenu.hidden;
   moreBtn.setAttribute('aria-expanded',String(!moreMenu.hidden));
  }
  return;
 }
 if(moreMenu&&!moreMenu.hidden&&e.target.closest('.np-more-menu button')){
  moreMenu.hidden=true;moreBtn?.setAttribute('aria-expanded','false');
 }else if(moreMenu&&!moreMenu.hidden&&!e.target.closest('#npMoreMenu')){
  moreMenu.hidden=true;moreBtn?.setAttribute('aria-expanded','false');
 }
 const p=e.target.closest('[data-p]');if(p&&P[p.dataset.p])P[p.dataset.p]();
 if(e.target.closest('[data-player-edit]')){
  const t=cur();
  if(!t)return toast('Play a song first.');
  if(t.source==='local')editLocalTrack(t);
  else toast('Song editing is for imported local files. Use Edit query in Lyrics to adjust lyric searches.');
  return;
 }

 if(e.target.closest('[data-player-add]')){const t=cur();if(t)choose(t);else toast('Choose a track first')}
 if(e.target.closest('[data-player-expand]')||e.target.id==='art')expandPlayer();
 if(e.target.closest('[data-player-minimise]')||e.target.closest('[data-player-close]')){
  if(moreMenu){moreMenu.hidden=true;moreBtn?.setAttribute('aria-expanded','false')}
  minimisePlayer();
 }
 if(e.target.closest('[data-lyrics-search]')){
  searchAndSaveLyrics(cur(),{openPanel:true});
  return;
 }
 if(e.target.closest('[data-lyrics-edit-query]')){
  const form=$('#lyricsQueryForm'),content=$('#lyricsContent');if(!form)return;
  form.hidden=!form.hidden;
  if(!form.hidden){
   if(content)content.hidden=false;
   const t=cur();
   form.elements.artist.value=t?.artist==='Local file'?'':(t?.artist||'');
   form.elements.title.value=t?.title||'';
   form.elements.artist.focus();
  }
  syncLyricsCardState();
  return;
 }
 if(e.target.closest('[data-lyrics-clear]')){clearSavedLyrics(cur());return}
 const lyricLine=e.target.closest('[data-lyric-time]');
 if(lyricLine){
  const sec=Number(lyricLine.dataset.lyricTime);
  if(isFinite(sec)){
   if(cur()?.source==='apple-musickit')seekAppleMusic(sec).catch(()=>{});
   else if(isFinite(audio.duration))audio.currentTime=Math.min(audio.duration,Math.max(0,sec));
   syncActiveLyric(sec,true);
  }
  return;
 }
 if(e.target.closest('[data-player-lyrics]')){
  const content=$('#lyricsContent');
  content.hidden=!content.hidden;
  document.querySelectorAll('[data-player-lyrics]').forEach(el=>el.setAttribute('aria-expanded',String(!content.hidden)));
  if(!content.hidden)renderLyricsPanel();
 }
};
$('#lyricsQuickSearch')?.addEventListener('submit',e=>{
 e.preventDefault();
 const raw=(e.target.elements.q?.value||'').trim();
 if(!raw){searchAndSaveLyrics(cur(),{openPanel:true});return}
 const split=raw.split(/\s+[-–—]\s+/);
 if(split.length>=2){
  searchAndSaveLyrics(cur(),{overrideArtist:split[0].trim(),overrideTitle:split.slice(1).join(' - ').trim(),openPanel:true});
 }else{
  searchAndSaveLyrics(cur(),{overrideArtist:'',overrideTitle:raw,openPanel:true});
 }
});
$('#lyricsQueryForm')?.addEventListener('submit',e=>{
 e.preventDefault();
 const artist=e.target.elements.artist.value.trim();
 const title=e.target.elements.title.value.trim();
 if(!title&&!artist)return;
 e.target.hidden=true;
 syncLyricsCardState();
 searchAndSaveLyrics(cur(),{overrideArtist:artist,overrideTitle:title,openPanel:true});
});
$('#lyricsContent')?.addEventListener('scroll',()=>{lyricsAutoScrollPausedUntil=Date.now()+4000},{passive:true});
$('#update')?.addEventListener('click',applyPendingUpdate);
$('#player').onclick=handlePlayerClick;
$('#nowPlaying').onclick=handlePlayerClick;
$('#queue').onclick=e=>{
 if(e.target.closest('[data-queue-close]')){const panel=$('#queue');panel.hidden=true;panel.setAttribute('aria-hidden','true');return}
 if(e.target.closest('[data-queue-sync]')){openQueueSyncModal();return}
 const q=e.target.closest('[data-q]')?.dataset.q,r=e.target.closest('[data-r]')?.dataset.r;
 if(q==='clear'){lib.queue=cur()?[cur()]:[];lib.index=0;lib.original=null}
 else if(q!==undefined){lib.index=+q;return load()}
 else if(r!==undefined){const i=+r,was=i===lib.index;lib.queue.splice(i,1);if(i<lib.index)lib.index--;lib.index=Math.min(lib.index,Math.max(0,lib.queue.length-1));if(was){cur()?load(!audio.paused):audio.removeAttribute('src')}}
 save();paint()
};
addEventListener('keydown',e=>{
 if(e.key==='Escape'){
  const rowMenu=view.querySelector('.music-result-more[open]');
  if(rowMenu){rowMenu.open=false;return}
  if(!$('#queue').hidden){$('#queue').hidden=true;$('#queue').setAttribute('aria-hidden','true')}
  else if($('#npMoreMenu')&&!$('#npMoreMenu').hidden){$('#npMoreMenu').hidden=true;$('#npMoreBtn')?.setAttribute('aria-expanded','false')}
 }
});
$('#seek').oninput=$('#npSeek').oninput=e=>{
 cancelCrossfade();
 const fraction=Number(e.target.value)/1000;
 const t=cur();
 if(!t||t.live)return;
 if(t.source==='apple-musickit'){
  const dur=Number(getAppleMusicSnapshot().duration)||0;
  if(dur>0)seekCurrentTrack(fraction*dur);
 }else if(isFinite(audio.duration)&&audio.duration>0){
  seekCurrentTrack(fraction*audio.duration);
 }
};
$('#vol').oninput=e=>{
 lib.volume=+e.target.value;
 if(cur()?.source==='apple-musickit')setAppleMusicVolume(appleMuted?0:lib.volume);
 else if(!crossfadeInProgress)audio.volume=lib.volume;
 save();
};
let saved=0;
const primaryAudioEventHandlers={
 loadedmetadata:()=>{
  if(cur()?.source==='apple-musickit')return;
  if(currentLyrics.record&&currentLyrics.isEstimated&&isFinite(audio.duration)&&audio.duration>0){
   const built=buildLyricsLines(currentLyrics.record,audio.duration);
   currentLyrics={...currentLyrics,...built,activeIndex:-1};
   renderLyricsPanel();
  }
  syncMediaSession({forcePosition:true});
 },
 durationchange:()=>{
  if(cur()?.source==='apple-musickit')return;
  syncMediaSession({forcePosition:true});
 },
 ratechange:()=>{
  if(cur()?.source==='apple-musickit')return;
  syncMediaSession({forcePosition:true});
 },
 timeupdate:()=>{
  if(cur()?.source==='apple-musickit')return;
  $('#now').textContent=$('#npNow').textContent=clock(audio.currentTime);
  $('#dur').textContent=$('#npDur').textContent=cur()?.live?'LIVE':clock(audio.duration);
  $('#seek').value=$('#npSeek').value=audio.currentTime/audio.duration*1000||0;
  lib.pos=audio.currentTime;
  syncActiveLyric(audio.currentTime);
  syncMediaSession({playbackState:!audio.paused?'playing':'paused'});
  if(mixBlendEnabled&&!crossfadeInProgress&&!audio.paused&&!cur()?.live&&isFinite(audio.duration)&&audio.duration>mixBlendSeconds+3){
   const remaining=audio.duration-audio.currentTime;
   if(remaining>0.4&&remaining<=mixBlendSeconds)startMixBlendCrossfade(remaining);
  }
  if(Date.now()-saved>5000){saved=Date.now();save()}
 },
 play:()=>{
  syncMediaSession({playbackState:'playing',forcePosition:true});
  paint();
 },
 playing:()=>{
  syncMediaSession({playbackState:'playing',forcePosition:true});
  paint();
 },
 pause:()=>{
  syncMediaSession({playbackState:'paused',forcePosition:true});
  paint();
 },
 ended:()=>{
  if(crossfadeInProgress)return;
  syncMediaSession({playbackState:'paused',forcePosition:true});
  P.next(true);
 },
 error:()=>{
  if(cur()?.source==='apple-musickit')return;
  const track=cur();
  const playableCandidates=(track?.streamCandidates||[]).filter(item=>item.streamUrl);
  if(track&&activeTrackId===track.id&&activeCandidateIndex<playableCandidates.length-1){
   const next=activeCandidateIndex+1;
   toast('This stream failed. Trying another available version…');
   load(true,0,next);return;
  }
  if(track?.source==='local')toast('This local file could not be played.');
  else if(track?.isPreview)toast('The preview could not be played. Try another matching result.');
  else toast(track?.live?'This station is not responding. Try another.':'This stream could not be played by the provider.');
 }
};
function bindPrimaryAudioEvents(el){
 Object.entries(primaryAudioEventHandlers).forEach(([name,handler])=>el.addEventListener(name,handler));
}
function unbindPrimaryAudioEvents(el){
 Object.entries(primaryAudioEventHandlers).forEach(([name,handler])=>el.removeEventListener(name,handler));
}
bindPrimaryAudioEvents(audio);
if('mediaSession'in navigator){
 registerMediaSessionHandlers(navigator.mediaSession,{
  play:()=>playCurrentTrack(),
  pause:()=>pauseCurrentTrack(),
  stop:()=>stopCurrentTrack(),
  previoustrack:()=>P.prev(),
  nexttrack:()=>P.next(),
  seekto:details=>{
   if(!Number.isFinite(details?.seekTime))return;
   if(details.fastSeek&&cur()?.source!=='apple-musickit'&&typeof audio.fastSeek==='function'){
    try{audio.fastSeek(details.seekTime)}catch{seekCurrentTrack(details.seekTime)}
    syncMediaSession({currentTime:details.seekTime,forcePosition:true});
    return;
   }
   seekCurrentTrack(details.seekTime);
  }
 },QUEUE_MEDIA_SESSION_ACTIONS);
 clearMediaSessionHandlers(navigator.mediaSession,['seekbackward','seekforward']);
}
document.addEventListener('visibilitychange',()=>{
 const t=cur();
 if(t)syncMediaSession({track:t,forceMetadata:document.hidden,forcePosition:true});
 if(!document.hidden&&t){
  const isApple=t.source==='apple-musickit';
  if(isApple&&isAppleMusicPlaying())syncAppleProgress();
 }
 if(!document.hidden)scanDownloadsFolder().catch(()=>{});
});
addEventListener('keydown',e=>{if(e.target.matches('input,select'))return;if(e.key==='Enter'&&e.target.matches('[role=button]'))e.target.click();else if(e.code==='Space'&&!e.target.matches('button')){e.preventDefault();P.toggle()}else if(e.shiftKey&&e.key==='ArrowRight')P.next();else if(e.shiftKey&&e.key==='ArrowLeft')P.prev()});
let deferredInstallPrompt=null;
const installButton=$('#install'),installDismiss=$('#installDismiss'),installDock=$('#installDock'),installHelpDialog=$('#installHelp');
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
 let stored=false,dismissed=false;try{stored=localStorage.getItem('rythm.installed.v1')==='1';dismissed=localStorage.getItem('rythm.installDismissed.v1')==='1'}catch{}
 if(standalone||stored){markInstalled();return}
 if(dismissed){installDock.hidden=true;return}
 installDock.hidden=false;installButton.disabled=false;installButton.textContent='Install app';
}
installDismiss?.addEventListener('click',()=>{
 try{localStorage.setItem('rythm.installDismissed.v1','1')}catch{}
 installDock.hidden=true;
});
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
 const handleWaitingWorker=worker=>{
  if(!worker)return;
  waitingSw=worker;
  const updBtn=$('#update');
  if(updateMode==='auto'){
   try{worker.postMessage('skip')}catch{}
  }else{
   if(updBtn){updBtn.hidden=false;updBtn.textContent='Update available'}
   if((location.hash.slice(1)||'home').split('/')[0]==='settings'&&settingsTab==='playback')render();
  }
 };
 navigator.serviceWorker.addEventListener('controllerchange',()=>{
  if(refreshing)return;
  refreshing=true;
  location.reload();
 });
 navigator.serviceWorker.register(new URL('./sw.js',import.meta.url),{
  scope:new URL('./',import.meta.url).pathname,
  updateViaCache:'none'
 }).then(reg=>{
  swRegistration=reg;
  if(reg.waiting&&navigator.serviceWorker.controller)handleWaitingWorker(reg.waiting);
  reg.addEventListener('updatefound',()=>{
   const installing=reg.installing;
   if(!installing)return;
   installing.addEventListener('statechange',()=>{
    if(installing.state==='installed'&&navigator.serviceWorker.controller)handleWaitingWorker(installing);
   });
  });
  reg.update().catch(()=>{});
 }).catch(error=>console.error('Rythm service worker registration failed',error));
}
addEventListener('hashchange',render);
addEventListener('resize',()=>{if(!$('#nowPlaying').hidden){ensureDesktopLyricsOpen()}});
const [savedLib,savedDarkBg,savedLightBg]=await Promise.all([
 tx('kv','readonly',s=>s.get('lib')).catch(()=>null),
 tx('kv','readonly',s=>s.get('bg.custom.dark')).catch(()=>''),
 tx('kv','readonly',s=>s.get('bg.custom.light')).catch(()=>'')
]);
if(typeof savedDarkBg==='string'&&savedDarkBg)darkCustomWallpaper=savedDarkBg;
if(typeof savedLightBg==='string'&&savedLightBg)lightCustomWallpaper=savedLightBg;
applyTheme(currentThemeMode,currentGlassMode,false);
lib={...lib,...savedLib};
if(!lib.stats||typeof lib.stats!=='object')lib.stats={};
for(const key of ['likes','recent','queue'])lib[key]=(Array.isArray(lib[key])?lib[key]:[]).filter(track=>!isTransientTrack(track)&&hasRythmPlayback(track));
lib.playlists=(Array.isArray(lib.playlists)?lib.playlists:[]).map(playlist=>({...playlist,tracks:(playlist.tracks||[]).filter(track=>!isTransientTrack(track)&&hasRythmPlayback(track))}));
audio.volume=$('#vol').value=lib.volume;refreshStorageStatus();render();load(false,lib.pos);startSavedDownloadsFolderSync().catch(()=>{});