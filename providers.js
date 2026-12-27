const A='https://api.audius.co/v1', APP='app_name=Rythm';
async function getJSON(u){const r=await fetch(u,{signal:AbortSignal.timeout(12000)});if(!r.ok)throw new Error('Request failed ('+r.status+')');return r.json()}
const track=t=>({id:'audius:'+t.id,source:'audius',title:t.title,artist:t.user?.name||'Unknown artist',art:t.artwork?.['480x480']||'',duration:t.duration,license:t.license||'',
 page:t.permalink?'https://audius.co'+t.permalink:'',url:`${A}/tracks/${t.id}/stream?${APP}`,
 download:t.is_downloadable&&!t.is_download_gated&&t.access?.download!==false?`${A}/tracks/${t.id}/download?${APP}`:''});
const tracks=async path=>(await getJSON(A+path+'&'+APP)).data.filter(t=>!t.is_stream_gated&&t.is_streamable!==false).map(track);
export const audius={trending:g=>tracks('/tracks/trending?time=week'+(g?'&genre='+encodeURIComponent(g):'')),search:q=>tracks('/tracks/search?query='+encodeURIComponent(q))};
export async function stations({name='',country='',tag=''}={}){
 const q=new URLSearchParams({name,countrycode:country,tag,is_https:true,hidebroken:true,order:'clickcount',reverse:true,limit:40});
 for(const h of ['de1','de2','fi1'])try{const list=await getJSON(`https://${h}.api.radio-browser.info/json/stations/search?${q}`);
  return list.filter(s=>!s.hls&&s.url_resolved?.startsWith('https:')).map(s=>({id:'radio:'+s.stationuuid,source:'radio',live:true,title:s.name,artist:[s.country,s.tags?.split(',')[0]].filter(Boolean).join(', '),art:s.favicon?.startsWith('https:')?s.favicon:'',url:s.url_resolved,page:s.homepage}))}catch{}
 throw new Error('The radio directory is unreachable')}