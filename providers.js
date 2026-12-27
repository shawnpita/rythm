const AUDIUS_API = 'https://api.audius.co/v1';
const AUDIUS_APP = 'app_name=Rythm';
const JAMENDO_API = 'https://api.jamendo.com/v3.0';
const JAMENDO_KEY = 'rythm.jamendoClientId';
const IA_SEARCH = 'https://archive.org/advancedsearch.php';
const IA_META = 'https://archive.org/metadata/';

async function getJSON(url, timeout = 15000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

function audiusTrack(track) {
  return {
    id: `audius:${track.id}`,
    source: 'audius',
    title: track.title || 'Untitled track',
    artist: track.user?.name || 'Unknown artist',
    art: track.artwork?.['480x480'] || track.artwork?.['150x150'] || '',
    duration: Number(track.duration) || 0,
    license: track.license || '',
    page: track.permalink ? `https://audius.co${track.permalink}` : '',
    url: `${AUDIUS_API}/tracks/${encodeURIComponent(track.id)}/stream?${AUDIUS_APP}`,
    download: track.is_downloadable && !track.is_download_gated && track.access?.download !== false
      ? `${AUDIUS_API}/tracks/${encodeURIComponent(track.id)}/download?${AUDIUS_APP}` : ''
  };
}

async function audiusTracks(path) {
  const response = await getJSON(`${AUDIUS_API}${path}${path.includes('?') ? '&' : '?'}${AUDIUS_APP}`);
  return (response.data || [])
    .filter(track => !track.is_stream_gated && track.is_streamable !== false)
    .map(audiusTrack);
}

export const audius = {
  trending: genre => audiusTracks(`/tracks/trending?time=week${genre ? `&genre=${encodeURIComponent(genre)}` : ''}`),
  search: query => audiusTracks(`/tracks/search?query=${encodeURIComponent(query)}`)
};

function jamendoClientId() {
  return (localStorage.getItem(JAMENDO_KEY) || '').trim();
}

async function jamendoTracks(params = {}) {
  const clientId = jamendoClientId();
  if (!clientId) throw new Error('Add your free Jamendo Client ID in Settings to enable this catalogue.');
  const query = new URLSearchParams({
    client_id: clientId,
    format: 'json',
    limit: '30',
    audioformat: 'mp32',
    imagesize: '300',
    include: 'licenses stats',
    ...params
  });
  const response = await getJSON(`${JAMENDO_API}/tracks/?${query}`);
  if (response.headers?.status && response.headers.status !== 'success') {
    throw new Error(response.headers.error_message || 'Jamendo did not return results.');
  }
  return (response.results || []).filter(track => track.audio).map(track => ({
    id: `jamendo:${track.id}`,
    source: 'jamendo',
    title: track.name || 'Untitled track',
    artist: track.artist_name || 'Unknown artist',
    art: track.album_image || track.image || '',
    duration: Number(track.duration) || 0,
    license: track.license_ccurl || track.license || 'Jamendo licence — open source page for details',
    page: track.shareurl || `https://www.jamendo.com/track/${track.id}`,
    url: track.audio,
    // Jamendo explicitly supplies this per-track permission flag. Never infer download rights from streamability.
    download: track.audiodownload_allowed === true && track.audiodownload ? track.audiodownload : ''
  }));
}

export const jamendo = {
  search: query => jamendoTracks({ search: query, order: 'relevance' }),
  popular: () => jamendoTracks({ order: 'popularity_week_desc', groupby: 'artist_id' }),
  chart: genre => jamendoTracks({ tags: genre, featured: '1', order: 'popularity_week_desc', groupby: 'artist_id' })
};

function allowedArchiveLicense(value = '') {
  const license = String(value).toLowerCase();
  if (license.includes('publicdomain/zero/') || license.includes('publicdomain/mark/')) return true;
  // Restrict Archive playback/downloads to attribution and attribution-sharealike CC licences.
  // Exclude NC/ND variants and items with missing or ambiguous licence metadata.
  return /creativecommons\.org\/licenses\/by(-sa)?\/[0-9]/.test(license);
}

function archiveAudioFile(files = []) {
  const candidates = files.filter(file => {
    const name = String(file.name || '');
    return /\.(mp3|ogg|oga|flac|wav|m4a|aac)$/i.test(name) && file.source !== 'metadata';
  });
  const rank = file => /\.mp3$/i.test(file.name) ? 0 : /\.(ogg|oga)$/i.test(file.name) ? 1 : /\.m4a$/i.test(file.name) ? 2 : /\.flac$/i.test(file.name) ? 3 : 4;
  candidates.sort((a, b) => rank(a) - rank(b));
  return candidates[0] || null;
}

async function archiveSearch(query = '', limit = 8) {
  const clauses = [
    'mediatype:audio',
    'licenseurl:http*creativecommons.org*',
    'NOT access-restricted-item:true'
  ];
  const clean = String(query).replace(/[\\"{}\[\]^~*?:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean) clauses.push(`(title:"${clean}" OR creator:"${clean}" OR subject:"${clean}")`);
  const params = new URLSearchParams({ q: clauses.join(' AND '), rows: String(limit), page: '1', output: 'json' });
  for (const field of ['identifier', 'title', 'creator', 'licenseurl', 'downloads']) params.append('fl[]', field);
  params.append('sort[]', 'downloads desc');
  const results = await getJSON(`${IA_SEARCH}?${params}`, 18000);
  const docs = results.response?.docs || [];
  const metadata = await Promise.allSettled(docs.map(doc => getJSON(`${IA_META}${encodeURIComponent(doc.identifier)}`, 18000)));
  const tracks = [];
  for (let i = 0; i < metadata.length; i++) {
    if (metadata[i].status !== 'fulfilled') continue;
    const item = metadata[i].value;
    const info = item.metadata || {};
    const license = info.licenseurl || docs[i].licenseurl || '';
    if (!allowedArchiveLicense(license)) continue;
    const file = archiveAudioFile(item.files || []);
    if (!file) continue;
    const identifier = docs[i].identifier;
    const title = info.title || docs[i].title || 'Archive recording';
    const creator = info.creator || docs[i].creator || 'Internet Archive contributor';
    const fileUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(file.name)}`;
    tracks.push({
      id: `archive:${identifier}:${file.name}`,
      source: 'archive',
      title: String(title),
      artist: Array.isArray(creator) ? creator.join(', ') : String(creator),
      art: '',
      duration: Number(file.length) || Number(info.runtime) || 0,
      license,
      page: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      url: fileUrl,
      // Only items whose item-level metadata passed the explicit licence allowlist receive a download link.
      download: fileUrl
    });
  }
  return tracks;
}

export const archiveMusic = {
  search: query => archiveSearch(query, 8),
  popular: () => archiveSearch('', 8)
};

export async function stations({ name = '', country = '', tag = '' } = {}) {
  const query = new URLSearchParams({ name, countrycode: country, tag, is_https: 'true', hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '40' });
  for (const host of ['de1', 'de2', 'fi1']) {
    try {
      const list = await getJSON(`https://${host}.api.radio-browser.info/json/stations/search?${query}`);
      return list.filter(station => !station.hls && station.url_resolved?.startsWith('https:')).map(station => ({
        id: `radio:${station.stationuuid}`,
        source: 'radio',
        live: true,
        title: station.name,
        artist: [station.country, station.tags?.split(',')[0]].filter(Boolean).join(', '),
        art: station.favicon?.startsWith('https:') ? station.favicon : '',
        url: station.url_resolved,
        page: station.homepage
      }));
    } catch { /* Try another Radio Browser mirror. */ }
  }
  throw new Error('The radio directory is unreachable');
}
export async function appleSearch(query){
 const u='https://itunes.apple.com/search?'+new URLSearchParams({term:query,entity:'song',limit:'20',country:'US'});
 const d=await getJSON(u);
 return (d.results||[]).map(t=>({id:'apple:'+t.trackId,source:t.previewUrl?'apple-preview':'metadata',title:t.trackName||'Unknown title',artist:t.artistName||'Unknown artist',album:t.collectionName||'',art:(t.artworkUrl100||'').replace('100x100','600x600'),duration:t.trackTimeMillis?Math.round(t.trackTimeMillis/1000):0,url:t.previewUrl||'',download:'',page:t.trackViewUrl||'',preview:!!t.previewUrl}));
}
export async function musicBrainzSearch(query){
 const d=await getJSON('https://musicbrainz.org/ws/2/recording/?'+new URLSearchParams({query,fmt:'json',limit:'15'}));
 return (d.recordings||[]).map(t=>({id:'mb:'+t.id,source:'metadata',title:t.title||'Unknown title',artist:(t['artist-credit']||[]).map(a=>a.name||a.artist?.name).filter(Boolean).join(', ')||'Unknown artist',album:(t.releases||[])[0]?.title||'',duration:t.length?Math.round(t.length/1000):0,art:'',url:'',download:'',page:'https://musicbrainz.org/recording/'+t.id}));
}


// ListenBrainz supplies public listening-history metadata, not audio streams.
export async function listenBrainzRecent(username, limit = 12) {
  const user = String(username || '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(user)) throw new Error('Enter a valid ListenBrainz username.');
  const count = Math.max(1, Math.min(25, Number(limit) || 12));
  const data = await getJSON('https://api.listenbrainz.org/1/user/' + encodeURIComponent(user) + '/listens?count=' + count);
  return (data.payload?.listens || []).map((listen, index) => {
    const meta = listen.track_metadata || {};
    if (!meta.track_name || !meta.artist_name) return null;
    return {id:'listenbrainz:'+user+':'+(listen.listened_at||index)+':'+index,source:'listenbrainz',
      title:String(meta.track_name),artist:String(meta.artist_name),album:String(meta.release_name||''),
      duration:Number(meta.additional_info?.duration)||0,art:'',url:'',
      page:'https://listenbrainz.org/user/'+encodeURIComponent(user)+'/',
      recordingMbid:meta.mbid_mapping?.recording_mbid||''};
  }).filter(Boolean);
}
