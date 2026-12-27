const FREQUENCIES=[60,120,250,500,1000,2000,4000,8000,12000];
const LABELS=['60 Hz','120 Hz','250 Hz','500 Hz','1 kHz','2 kHz','4 kHz','8 kHz','12 kHz'];
const PRESETS={
 Flat:{bands:[0,0,0,0,0,0,0,0,0],bass:0,treble:0,width:1,balance:0,preamp:0},
 Pop:{bands:[-1,1,3,2,0,1,2,2,1],bass:0,treble:0,width:1,balance:0,preamp:-1},
 Rock:{bands:[4,2,-1,-2,1,3,4,2,1],bass:0,treble:0,width:1.05,balance:0,preamp:-2},
 Jazz:{bands:[3,2,1,-1,-1,1,3,4,3],bass:0,treble:0,width:1.05,balance:0,preamp:-2},
 Classical:{bands:[2,1,0,-1,-1,1,2,3,3],bass:0,treble:0,width:1.12,balance:0,preamp:-1},
 'R&B':{bands:[4,3,1,0,2,3,2,1,0],bass:1,treble:0,width:1.04,balance:0,preamp:-2},
 Acoustic:{bands:[2,1,0,2,2,1,2,2,1],bass:0,treble:0,width:1.02,balance:0,preamp:-1},
 Electronic:{bands:[4,3,1,-1,0,2,3,2,1],bass:1,treble:0,width:1.08,balance:0,preamp:-3},
 'Hip-Hop':{bands:[5,4,2,0,-1,1,2,1,0],bass:2,treble:0,width:1,balance:0,preamp:-3},
 Vocal:{bands:[-2,-1,0,2,4,3,1,0,-1],bass:0,treble:0,width:.92,balance:0,preamp:-1},
 'Bass Boost':{bands:[7,6,4,1,0,-1,-2,-2,-2],bass:2,treble:0,width:1,balance:0,preamp:-6}
};
const clamp=(value,min,max,fallback=0)=>{
 const n=Number(value);
 return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
};
function normalizeSavedState(raw){
 const saved=raw&&typeof raw==='object'?raw:{};
 const preset=saved.preset==='Custom'?'Custom':PRESETS[saved.preset]?saved.preset:'Flat';
 const base=PRESETS[preset]||PRESETS.Flat;
 const bands=Array.isArray(saved.bands)&&saved.bands.length===9
  ? saved.bands.map((value,i)=>clamp(value,-12,12,base.bands[i]))
  : [...base.bands];
 return {
  preset,bands,
  bass:clamp(saved.bass,-6,12,base.bass),
  treble:clamp(saved.treble,-6,12,base.treble),
  width:clamp(saved.width,0,1.5,base.width),
  balance:clamp(saved.balance,-1,1,base.balance),
  preamp:clamp(saved.preamp,-12,6,base.preamp)
 };
}
function sourceCanBeProcessed(src){
 if(!src)return true;
 try{
  const url=new URL(src,location.href);
  return url.protocol==='blob:'||url.origin===location.origin;
 }catch{return false}
}
export function createAudioEffects(initialAudio,toast=()=>{},getActiveAudio=()=>initialAudio){
 let ctx=null,sourceNode=null,activeElement=null,low=null,high=null,preamp=null,compressor=null,out=null,pan=null;
 let filters=[],split=null,merge=null,leftDirect=null,leftCross=null,rightDirect=null,rightCross=null,enabled=false;
 let s={...PRESETS.Flat,bands:[...PRESETS.Flat.bands],preset:'Flat'};
 try{s=normalizeSavedState(JSON.parse(localStorage.getItem('rythm.eq.v1')||'{}'))}catch{}
 const sourceNodes=new WeakMap();
 function getCurrentAudio(){try{return getActiveAudio?.()||initialAudio}catch{return initialAudio}}
 function sourceUrl(el,override=''){return override||el?.currentSrc||el?.src||''}
 function canProcessSource(src){return sourceCanBeProcessed(src)}
 function save(){try{localStorage.setItem('rythm.eq.v1',JSON.stringify(s))}catch{}}
 function buildGraph(){
  if(ctx)return;
  const el=getCurrentAudio();
  if(!el)throw new Error('The Rythm audio player is not ready yet.');
  const src=sourceUrl(el);
  if(!canProcessSource(src))throw new Error('This provider blocks browser audio processing. Playback is unchanged; import the track into your Library to use Rythm EQ.');
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass)throw new Error('This browser does not support the Web Audio equalizer.');
  ctx=new AudioContextClass();
  preamp=ctx.createGain();
  low=ctx.createBiquadFilter();low.type='lowshelf';low.frequency.value=60;
  filters=FREQUENCIES.slice(1,-1).map(f=>{
   const filter=ctx.createBiquadFilter();filter.type='peaking';filter.frequency.value=f;filter.Q.value=1.05;return filter;
  });
  high=ctx.createBiquadFilter();high.type='highshelf';high.frequency.value=12000;
  split=ctx.createChannelSplitter(2);merge=ctx.createChannelMerger(2);
  leftDirect=ctx.createGain();leftCross=ctx.createGain();rightDirect=ctx.createGain();rightCross=ctx.createGain();
  compressor=ctx.createDynamicsCompressor();
  compressor.threshold.value=-12;compressor.knee.value=18;compressor.ratio.value=4.5;
  compressor.attack.value=.004;compressor.release.value=.18;
  pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
  out=ctx.createGain();
  let node=preamp;node.connect(low);
  for(const filter of filters){node.connect(filter);node=filter}
  node.connect(high);high.connect(split);
  split.connect(leftDirect,0);split.connect(leftCross,0);
  split.connect(rightCross,1);split.connect(rightDirect,1);
  leftDirect.connect(merge,0,0);rightCross.connect(merge,0,0);
  leftCross.connect(merge,0,1);rightDirect.connect(merge,0,1);
  if(pan){merge.connect(pan);pan.connect(compressor)}else merge.connect(compressor);
  compressor.connect(out);out.connect(ctx.destination);
  attachElement(el,src);
  apply();
 }
 function attachElement(el,srcOverride=''){
  if(!ctx||!el)return false;
  const src=sourceUrl(el,srcOverride);
  if(!canProcessSource(src))return false;
  let node=sourceNodes.get(el);
  if(!node){
   try{node=ctx.createMediaElementSource(el);sourceNodes.set(el,node)}
   catch(error){throw new Error('The player audio source could not be attached to the equalizer. Reload Rythm and try again.')}
  }
  if(sourceNode&&sourceNode!==node){try{sourceNode.disconnect()}catch{}}
  try{node.disconnect();node.connect(preamp)}catch{throw new Error('The equalizer audio route could not be connected.')}
  sourceNode=node;activeElement=el;
  apply();
  el.addEventListener('play',resumeIfNeeded);
  return true;
 }
 function attachCurrentAudio(srcOverride=''){
  if(!ctx||!enabled)return false;
  const el=getCurrentAudio();
  if(activeElement===el)return true;
  return attachElement(el,srcOverride);
 }
 function apply(){
  if(!ctx)return;
  const bands=s.bands.map(value=>clamp(value,-12,12,0));
  preamp.gain.value=Math.pow(10,clamp(s.preamp,-12,6,0)/20);
  low.gain.value=clamp(bands[0]+s.bass,-18,18,0);
  filters.forEach((filter,index)=>{filter.gain.value=bands[index+1]});
  high.gain.value=clamp(bands[8]+s.treble,-18,18,0);
  const width=clamp(s.width,0,1.5,1),direct=.5+.5*width,cross=.5-.5*width;
  leftDirect.gain.value=rightDirect.gain.value=direct;
  leftCross.gain.value=rightCross.gain.value=cross;
  if(pan)pan.pan.value=clamp(s.balance,-1,1,0);
  out.gain.value=1;
 }
 function syncControls(){
  const root=document.querySelector('#eqMount');if(!root)return;
  root.querySelectorAll('[data-preset]').forEach(button=>{
   button.classList.toggle('active',button.dataset.preset===s.preset);
   button.setAttribute('aria-pressed',String(button.dataset.preset===s.preset));
  });
  const bassButton=root.querySelector('[data-bass-mode]');
  if(bassButton){
   const active=s.preset==='Bass Boost';
   bassButton.classList.toggle('active',active);
   bassButton.setAttribute('aria-pressed',String(active));
   bassButton.textContent=active?'Bass Boost On':'Bass Boost Mode';
  }
  root.querySelectorAll('[data-band]').forEach(input=>{
   const index=Number(input.dataset.band);
   input.value=String(s.bands[index]);
   const output=input.closest('.eq-band')?.querySelector('output');
   if(output)output.textContent=s.bands[index].toFixed(1)+' dB';
  });
  root.querySelectorAll('[data-control]').forEach(input=>{
   const key=input.dataset.control;
   input.value=String(s[key]);
   const output=input.closest('label')?.querySelector('output');
   if(output)output.textContent=key==='width'?Math.round(s.width*100)+'%':key==='balance'?s.balance.toFixed(2):s[key].toFixed(1)+' dB';
  });
  const toggle=root.querySelector('[data-eq-toggle]');
  if(toggle){toggle.textContent=enabled?'Equalizer enabled':'Enable equalizer';toggle.classList.toggle('active',enabled)}
  const status=root.querySelector('[data-eq-status]');
  if(status){
   const el=getCurrentAudio(),src=sourceUrl(el);
   status.textContent=!src?'Ready for local or same-origin audio.':canProcessSource(src)?'Current source can use the full equalizer.':'Current source is protected by cross-origin audio rules. Playback continues normally; use a local copy for EQ.';
   status.classList.toggle('is-limited',!!src&&!canProcessSource(src));
  }
 }
 function preset(name){
  const config=PRESETS[name];if(!config)return;
  s={preset:name,bands:[...config.bands],bass:config.bass,treble:config.treble,width:config.width,balance:config.balance,preamp:config.preamp};
  apply();save();syncControls();
 }
 async function enable(){
  try{
   const el=getCurrentAudio(),src=sourceUrl(el);
   if(!canProcessSource(src))throw new Error('This source is hosted off-site without same-origin audio access. Rythm has kept playback untouched; import the track into Library for EQ.');
   buildGraph();
   if(ctx.state==='suspended')await ctx.resume();
   enabled=true;attachCurrentAudio(src);apply();syncControls();toast('Rythm equalizer enabled');
  }catch(error){
   enabled=false;syncControls();toast(error?.message||'The equalizer could not be enabled. Playback has not been changed.');
  }
 }
 function disable(){
  enabled=false;preset('Flat');syncControls();toast('Equalizer reset to Flat');
 }
 function changeBand(index,value){
  s.bands[index]=clamp(value,-12,12,0);s.preset='Custom';apply();save();syncControls();
 }
 function changeControl(key,value){
  const limits={bass:[-6,12],treble:[-6,12],width:[0,1.5],balance:[-1,1]};
  const [min,max]=limits[key]||[-12,12];
  s[key]=clamp(value,min,max,0);s.preset='Custom';apply();save();syncControls();
 }
 function refresh(){
  const root=document.querySelector('#eqMount');if(!root)return;
  root.innerHTML=`<div class="eq-presets" role="group" aria-label="Equalizer presets">${Object.keys(PRESETS).map(name=>`<button type="button" data-preset="${name}" class="${s.preset===name?'active':''}" aria-pressed="${s.preset===name}">${name}</button>`).join('')}</div>
   <div class="eq-toolbar">
    <button type="button" data-eq-toggle>${enabled?'Equalizer enabled':'Enable equalizer'}</button>
    <button type="button" data-bass-mode class="${s.preset==='Bass Boost'?'active':''}" aria-pressed="${s.preset==='Bass Boost'}">${s.preset==='Bass Boost'?'Bass Boost On':'Bass Boost Mode'}</button>
    <button type="button" data-eq-flat>Reset flat</button>
   </div>
   <div class="eq-bands" role="group" aria-label="Nine band equalizer">${FREQUENCIES.map((frequency,index)=>`<div class="eq-band"><output>${s.bands[index].toFixed(1)} dB</output><input aria-label="${LABELS[index]}" type="range" min="-12" max="12" step=".5" value="${s.bands[index]}" data-band="${index}"><label>${LABELS[index]}</label></div>`).join('')}</div>
   <div class="eq-extra">
    <label>Bass shelf <output>${s.bass.toFixed(1)} dB</output><input type="range" min="-6" max="12" step=".5" value="${s.bass}" data-control="bass"></label>
    <label>Treble shelf <output>${s.treble.toFixed(1)} dB</output><input type="range" min="-6" max="12" step=".5" value="${s.treble}" data-control="treble"></label>
    <label>Stereo width <output>${Math.round(s.width*100)}%</output><input type="range" min="0" max="1.5" step=".05" value="${s.width}" data-control="width"></label>
    <label>Stereo balance <output>${s.balance.toFixed(2)}</output><input type="range" min="-1" max="1" step=".05" value="${s.balance}" data-control="balance"></label>
   </div>
   <p class="eq-note" data-eq-status role="status"></p>
   <p class="eq-note">Bass Boost adds a low-frequency shelf and a controlled 60–250 Hz lift, with preamp headroom and compression to reduce clipping. Presets and custom settings are saved on this device.</p>`;
  root.querySelectorAll('[data-preset]').forEach(button=>button.addEventListener('click',()=>preset(button.dataset.preset)));
  root.querySelector('[data-eq-toggle]')?.addEventListener('click',()=>enabled?disable():enable());
  root.querySelector('[data-bass-mode]')?.addEventListener('click',()=>preset(s.preset==='Bass Boost'?'Flat':'Bass Boost'));
  root.querySelector('[data-eq-flat]')?.addEventListener('click',()=>preset('Flat'));
  root.querySelectorAll('[data-band]').forEach(input=>input.addEventListener('input',()=>changeBand(Number(input.dataset.band),input.value)));
  root.querySelectorAll('[data-control]').forEach(input=>input.addEventListener('input',()=>changeControl(input.dataset.control,input.value)));
  syncControls();
 }
 function resumeIfNeeded(){
  if(enabled&&ctx&&ctx.state==='suspended'&&!getCurrentAudio()?.paused)ctx.resume().catch(()=>{});
 }
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)resumeIfNeeded()});
 initialAudio?.addEventListener('play',resumeIfNeeded);
 return {
  mount:refresh,refresh,preset,enable,disable,isEnabled:()=>enabled,
  canProcessSource,isAttached:element=>!!element&&sourceNodes.has(element),
  attachElement,attachCurrentAudio
 };
}
