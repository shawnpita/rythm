const F=[60,120,250,500,1000,2000,4000,8000,12000],L=['60','120','250','500','1k','2k','4k','8k','12k'];
const PRESETS={Flat:[0,0,0,0,0,0,0,0,0],Jazz:[3,2,1,-1,-1,1,3,4,3],Classical:[2,1,0,-1,-1,1,2,3,3],Pop:[-1,1,3,2,0,1,2,2,1],Trap:[5,4,1,-2,-1,2,3,1,0],'R&B':[4,3,1,0,2,3,2,1,0],Rock:[4,2,-1,-2,1,3,4,2,1],Acoustic:[2,1,0,2,2,1,2,2,1]};
export function createAudioEffects(audio,toast=()=>{}){
 let ctx=null,source=null,filters=[],low,high,compressor,out,pan,split,merge,ld,lc,rd,rc,enabled=false;
 let s={preset:'Flat',bands:[...PRESETS.Flat],bass:0,treble:0,width:1,balance:0};
 try{s={...s,...JSON.parse(localStorage.getItem('rythm.eq.v1')||'{}')}}catch{}
 function make(){
  if(source)return;
  const url=audio.currentSrc||audio.src;
  if(url&&!url.startsWith('blob:')&&new URL(url,location.href).origin!==location.origin)throw new Error('This stream does not allow Web Audio effects. Import the audio file to use the full equalizer.');
  const C=window.AudioContext||window.webkitAudioContext;if(!C)throw new Error('Web Audio is unavailable in this browser');
  ctx=new C();source=ctx.createMediaElementSource(audio);
  low=ctx.createBiquadFilter();low.type='lowshelf';low.frequency.value=60;
  filters=F.slice(1,-1).map(f=>{const n=ctx.createBiquadFilter();n.type='peaking';n.frequency.value=f;n.Q.value=1;return n});
  high=ctx.createBiquadFilter();high.type='highshelf';high.frequency.value=12000;
  compressor=ctx.createDynamicsCompressor();compressor.threshold.value=-8;compressor.knee.value=12;compressor.ratio.value=4;compressor.attack.value=.004;compressor.release.value=.18;
  out=ctx.createGain();pan=ctx.createStereoPanner?ctx.createStereoPanner():null;split=ctx.createChannelSplitter(2);merge=ctx.createChannelMerger(2);
  ld=ctx.createGain();lc=ctx.createGain();rd=ctx.createGain();rc=ctx.createGain();
  let n=low;for(const f of filters){n.connect(f);n=f}n.connect(high);high.connect(split);
  split.connect(ld,0);split.connect(lc,1);split.connect(rc,0);split.connect(rd,1);
  ld.connect(merge,0,0);rc.connect(merge,0,0);lc.connect(merge,0,1);rd.connect(merge,0,1);
  if(pan){merge.connect(pan);pan.connect(compressor)}else merge.connect(compressor);
  compressor.connect(out);out.connect(ctx.destination);source.connect(low);apply();
 }
 function apply(){
  if(!source)return;low.gain.value=Math.max(-12,Math.min(12,(s.bands[0]||0)+s.bass));
  filters.forEach((f,i)=>f.gain.value=s.bands[i+1]||0);high.gain.value=Math.max(-12,Math.min(12,(s.bands[8]||0)+s.treble));
  const w=Math.max(0,Math.min(1.5,+s.width||0)),d=.5+.5*w,c=.5-.5*w;ld.gain.value=rd.gain.value=d;lc.gain.value=rc.gain.value=c;
  if(pan)pan.pan.value=Math.max(-1,Math.min(1,+s.balance||0));out.gain.value=1;
 }
 function save(){try{localStorage.setItem('rythm.eq.v1',JSON.stringify(s))}catch{}}
 function preset(name){if(!PRESETS[name])return;s={...s,preset:name,bands:[...PRESETS[name]],bass:name==='Trap'?3:name==='R&B'?2:0,treble:0,width:name==='Classical'?1.1:1,balance:0};apply();save();refresh()}
 async function enable(){try{make();await ctx.resume();enabled=true;toast('Equalizer enabled');refresh()}catch(e){enabled=false;toast(e.message||'Could not start audio effects');refresh()}}
 function disable(){enabled=false;s={...s,bands:[...PRESETS.Flat],bass:0,treble:0,width:1,balance:0};apply();save();refresh();toast('Equalizer reset to flat')}
 function band(i,v){s.bands[i]=+v;s.preset='Custom';apply();save();refresh()}
 function control(k,v){s[k]=+v;s.preset='Custom';apply();save();refresh()}
 function refresh(){
  const root=document.querySelector('#eqMount');if(!root)return;
  root.innerHTML=`<div class="eq-presets">${Object.keys(PRESETS).map(n=>`<button type="button" data-preset="${n}" class="${s.preset===n?'active':''}">${n}</button>`).join('')}</div><div class="bar"><button type="button" data-eq-toggle>${enabled?'Effects enabled':'Enable effects'}</button><button type="button" data-eq-flat>Reset flat</button></div><div class="eq-bands">${F.map((f,i)=>`<div class="eq-band"><output>${s.bands[i]} dB</output><input aria-label="${f} Hz" type="range" min="-12" max="12" step=".5" value="${s.bands[i]}" data-band="${i}"><label>${L[i]} Hz</label></div>`).join('')}</div><div class="eq-extra"><label>Bass boost <output>${s.bass} dB</output><input type="range" min="-6" max="12" step=".5" value="${s.bass}" data-control="bass"></label><label>Treble <output>${s.treble} dB</output><input type="range" min="-6" max="12" step=".5" value="${s.treble}" data-control="treble"></label><label>Stereo width <output>${Math.round(s.width*100)}%</output><input type="range" min="0" max="1.5" step=".05" value="${s.width}" data-control="width"></label><label>Stereo balance <output>${s.balance.toFixed(2)}</output><input type="range" min="-1" max="1" step=".05" value="${s.balance}" data-control="balance"></label></div><p class="eq-note">The equalizer uses the Web Audio API. Imported local files are supported; cross-origin streams may block processing. In that case playback remains native and equalizer controls are unavailable for that stream.</p>`;
  root.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>preset(b.dataset.preset));
  root.querySelector('[data-eq-toggle]').onclick=()=>enabled?disable():enable();
  root.querySelector('[data-eq-flat]').onclick=()=>preset('Flat');
  root.querySelectorAll('[data-band]').forEach(i=>i.oninput=()=>band(+i.dataset.band,i.value));
  root.querySelectorAll('[data-control]').forEach(i=>i.oninput=()=>control(i.dataset.control,i.value));
 }
 const resumeIfNeeded=()=>{if(enabled&&ctx&&ctx.state==='suspended'&&!audio.paused)ctx.resume().catch(()=>{})};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)resumeIfNeeded()});
 audio.addEventListener('play',resumeIfNeeded);
 return {mount:refresh,refresh,preset,enable,disable,isEnabled:()=>enabled};
}