const AUDIUS_ROOT = 'https://api.audius.co';
const AUDIUS_APP = 'app_name=' + encodeURIComponent(window.RYTHM_CONFIG?.AUDIUS_APP_NAME || 'Rythm');
let audiusHostPromise;
async function audiusHosts() {
  if (!audiusHostPromise) audiusHostPromise = (async () => {
    try {
      const directory = await getJSON(AUDIUS_ROOT);
      const discovered = (directory.data || []).map(item => typeof item === 'string' ? item : item.endpoint || item.api || item.url).filter(Boolean).map(host => String(host).replace(/\/$/, '').replace(/\/v1$/, ''));
      return [...new Set([...discovered, AUDIUS_ROOT])];
    } catch { return [AUDIUS_ROOT]; }
  })();
  return audiusHostPromise;
}
const IA_SEARCH = 'https://archive.org/advancedsearch.php';
const IA_META = 'https://archive.org/metadata/';

async function getJSON(url, timeout = 6000) {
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
    durationMs: Number(track.duration) ? Math.round(Number(track.duration) * 1000) : null,
    isrc: String(track.isrc || track.isrc_code || track.metadata?.isrc || '').toUpperCase(),
    quality: Number(track.bit_rate || track.bitrate) || 0,
    attribution: 'Audius · artist-uploaded stream',
    license: track.license || '',
    page: track.permalink ? `https://audius.co${track.permalink}` : '',
    url: '',
    download: track.is_downloadable && !track.is_download_gated && track.access?.download !== false
      ? `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/download?${AUDIUS_APP}` : '',
    audiusTrackId: String(track.id)
  };
}

async function audiusTracks(path) {
  const hosts = await audiusHosts();
  let lastError;
  for (const host of hosts) {
    try {
      const response = await getJSON(`${host}/v1${path}${path.includes('?') ? '&' : '?'}${AUDIUS_APP}`, 4500);
      return (response.data || [])
        .filter(track => !track.is_stream_gated && track.is_streamable !== false)
        .map(track => ({ ...audiusTrack(track), url: `${host}/v1/tracks/${encodeURIComponent(track.id)}/stream?${AUDIUS_APP}` }));
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('Audius discovery hosts are unavailable');
}

export const audius = {
  trending: genre => audiusTracks(`/tracks/trending?time=week${genre ? `&genre=${encodeURIComponent(genre)}` : ''}`),
  search: query => audiusTracks(`/tracks/search?query=${encodeURIComponent(query)}`)
};

async function jamendoTracks(params = {}) {
  const proxy = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim().replace(/\/$/, '');
  if (!proxy) return [];
  const query = new URLSearchParams({
    format: 'json',
    limit: '30',
    audioformat: 'mp32',
    imagesize: '300',
    include: 'licenses musicinfo stats',
    ...params
  });
  // The shared proxy appends its private Jamendo Client ID server-side.
  const response = await getJSON(`${proxy}/jamendo?${query}`);
  if (response.headers?.status && !['success', 'succeed'].includes(String(response.headers.status).toLowerCase())) {
    throw new Error(response.headers.error_message || 'Jamendo did not return results.');
  }
  return (response.results || []).filter(track => track.audio).map(track => ({
    id: `jamendo:${track.id}`,
    source: 'jamendo',
    attribution: 'Jamendo · Creative Commons',
    licenseUrl: track.license_ccurl || '',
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


function parseArchiveDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value || '').trim();
  if (!text) return 0;
  if (/^\\d+(?:\\.\\d+)?$/.test(text)) return Number(text);
  const parts = text.split(':').map(Number);
  if (!parts.length || parts.some(part => !Number.isFinite(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

async function archiveSearch(query = '', limit = 5) {
  const clauses = [
    'mediatype:audio',
    '(licenseurl:http*creativecommons.org* OR licenseurl:*publicdomain*)',
    'NOT access-restricted-item:true'
  ];
  const clean = String(query).replace(/[\\"{}\[\]^~*?:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean) clauses.push(`(title:"${clean}" OR creator:"${clean}" OR subject:"${clean}")`);
  const params = new URLSearchParams({ q: clauses.join(' AND '), rows: String(limit), page: '1', output: 'json' });
  for (const field of ['identifier', 'title', 'creator', 'licenseurl', 'downloads']) params.append('fl[]', field);
  params.append('sort[]', 'downloads desc');
  const results = await getJSON(`${IA_SEARCH}?${params}`, 18000);
  const docs = results.response?.docs || [];
  const metadata = await Promise.allSettled(docs.map(doc => getJSON(`${IA_META}${encodeURIComponent(doc.identifier)}`, 6000)));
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
    const duration = parseArchiveDuration(info.runtime || info.duration || file.runtime || file.duration);
    // Do not confuse Archive's file.length (bytes) with playback duration.
    if (!duration || duration < 30) continue;
    const fileUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(file.name)}`;
    tracks.push({
      id: `archive:${identifier}:${file.name}`,
      source: 'archive',
      title: String(title),
      artist: Array.isArray(creator) ? creator.join(', ') : String(creator),
      art: '',
      duration,
      durationMs: Math.round(duration * 1000),
      quality: 0,
      attribution: `Internet Archive · ${Array.isArray(creator) ? creator.join(', ') : String(creator)}`,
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
  search: query => archiveSearch(query, 5),
  popular: () => archiveSearch('', 5)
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
 return (d.results||[]).map(t=>({id:'apple:'+t.trackId,source:t.previewUrl?'apple-preview':'metadata',title:t.trackName||'Unknown title',artist:t.artistName||'Unknown artist',album:t.collectionName||'',art:(t.artworkUrl100||'').replace('100x100','600x600'),duration:t.trackTimeMillis?Math.round(t.trackTimeMillis/1000):0,durationMs:Number(t.trackTimeMillis)||null,url:t.previewUrl||'',download:'',page:t.trackViewUrl||'',preview:!!t.previewUrl,isPreview:!!t.previewUrl,attribution:'Apple Music 30-second preview'}));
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


// Openverse indexes openly licensed audio. Anonymous access is supported with rate limits.
const OPENVERSE_API = 'https://api.openverse.org/v1/audio/';
function openverseLicenseAllowed(license) {
  return ['by', 'by-sa', 'cc0', 'pdm'].includes(String(license || '').toLowerCase());
}
export const openverseAudio = {
  async search(query) {
    const params = new URLSearchParams({
      q: query,
      category: 'music',
      license: 'by,by-sa,cc0,pdm',
      page_size: '20'
    });
    const data = await getJSON(OPENVERSE_API + '?' + params);
    return (data.results || []).filter(item =>
      item.url && openverseLicenseAllowed(item.license) &&
      Number(item.duration) >= 30 &&
      !item.mature
    ).map(item => ({
      id: 'openverse:' + item.id,
      source: 'openverse',
      title: item.title || 'Untitled recording',
      artist: item.creator || 'Unknown creator',
      album: '',
      art: item.thumbnail || '',
      duration: Number(item.duration) || 0,
      durationMs: Number(item.duration) ? Math.round(Number(item.duration) * 1000) : null,
      quality: Number(item.bit_rate) || 0,
      license: item.license + (item.license_version ? ' ' + item.license_version : ''),
      licenseUrl: item.license_url || '',
      attribution: item.attribution || [item.title, item.creator, item.license].filter(Boolean).join(' · '),
      page: item.foreign_landing_url || item.detail_url || '',
      url: item.url,
      // Openverse results are already filtered to CC BY, CC BY-SA, CC0 or public domain.
      download: item.url
    }));
  }
};

// Wikimedia Commons is a smaller but genuinely free-licensed audio catalogue.
function commonsLicenseAllowed(shortName = '') {
  const value = String(shortName).toLowerCase();
  if (/non.?commercial|\\bby[- ]?nc\\b|\\bno derivatives\\b|\\bby[- ]?nd\\b/.test(value)) return false;
  return /cc[- ]?by(?:[- ]?sa)?|cc0|public domain/.test(value);
}
function parseCommonsDuration(value) {
  const text = String(value || '').replace(/<[^>]*>/g, '').trim();
  if (!text) return 0;
  const match = text.match(/(?:(\\d+)\\s*h\\s*)?(?:(\\d+)\\s*min\\s*)?(?:(\\d+(?:\\.\\d+)?)\\s*s)?/i);
  if (match && (match[1] || match[2] || match[3])) return (Number(match[1] || 0) * 3600) + (Number(match[2] || 0) * 60) + Number(match[3] || 0);
  return parseArchiveDuration(text);
}
export const wikimediaAudio = {
  async search(query) {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      origin: '*',
      generator: 'search',
      gsrsearch: 'filemime:audio ' + query,
      gsrnamespace: '6',
      gsrlimit: '20',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|mime|size'
    });
    const data = await getJSON('https://commons.wikimedia.org/w/api.php?' + params);
    const pages = Object.values(data.query?.pages || {});
    return pages.map(page => {
      const info = page.imageinfo?.[0] || {};
      const meta = info.extmetadata || {};
      const licenseName = meta.LicenseShortName?.value || '';
      const duration = parseCommonsDuration(meta.Duration?.value);
      const audioUrl = info.url || '';
      if (!/^https?:/.test(audioUrl) || !String(info.mime || '').startsWith('audio/') ||
          !commonsLicenseAllowed(licenseName) || !duration || duration < 30) return null;
      const artist = meta.Artist?.value || meta.Credit?.value || page.title.replace(/^File:/, '');
      return {
        id: 'wikimedia:' + page.pageid,
        source: 'wikimedia',
        title: page.title.replace(/^File:/, '').replace(/\.(mp3|ogg|oga|flac|wav|mid|midi)$/i, ''),
        artist: String(artist).replace(/<[^>]*>/g, '').trim(),
        album: '',
        art: '',
        duration,
        durationMs: Math.round(duration * 1000),
        quality: 0,
        license: licenseName,
        licenseUrl: meta.LicenseUrl?.value || '',
        attribution: String(meta.Artist?.value || meta.Credit?.value || 'Wikimedia Commons contributor').replace(/<[^>]*>/g, '').trim(),
        page: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_')),
        url: audioUrl,
        // The Commons results above are filtered to permissive CC BY/CC BY-SA or public-domain items.
        download: audioUrl
      };
    }).filter(Boolean);
  }
};
