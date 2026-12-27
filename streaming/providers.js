import {
  audius, jamendo, archiveMusic, openverseAudio, wikimediaAudio, appleSearch
} from '../providers.js';

function candidateFromTrack(track, providerId, providerPriority) {
  return {
    title: track.title || '',
    artist: track.artist || '',
    album: track.album || '',
    art: track.art || '',
    id: track.id || '',
    providerId,
    streamUrl: track.url || '',
    durationMs: Number(track.durationMs) || (Number(track.duration) ? Math.round(Number(track.duration) * 1000) : null),
    quality: Number(track.quality) || 0,
    isrc: String(track.isrc || '').toUpperCase(),
    isPreview: track.isPreview === true || track.source === 'apple-preview',
    license: track.license || '',
    licenseUrl: track.licenseUrl || '',
    attribution: track.attribution || '',
    pageUrl: track.page || '',
    downloadUrl: track.download || '',
    providerPriority,
    embedUrl: track.embedUrl || '',
    embedProvider: track.embedProvider || '',
    embedHeight: Number(track.embedHeight) || 0,
    embedNote: track.embedNote || '',
    track
  };
}

async function getJSON(url, timeout = 6500) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error('Request failed (' + response.status + ')');
  return response.json();
}

async function youtubeMusicSearch(query, identity = {}) {
  const proxyValue = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim();
  const proxy = proxyValue.endsWith('/') ? proxyValue.slice(0, -1) : proxyValue;
  if (!proxy) return [];
  const title = String(identity.title || '').trim();
  const artist = String(identity.artist || '').trim();
  const variants = [...new Set([
    [artist, title].filter(Boolean).join(' '),
    [title, artist].filter(Boolean).join(' '),
    String(query || '').trim()
  ].filter(Boolean))].slice(0, artist && title ? 2 : 1);
  const settled = await Promise.allSettled(variants.map(async q => {
    const params = new URLSearchParams({ q, limit: '14' });
    const data = await getJSON(proxy + '/youtube-music/search?' + params, 6500);
    return data.results || [];
  }));
  const failed = settled.filter(item => item.status === 'rejected').length;
  const results = settled.flatMap(item => item.status === 'fulfilled' ? item.value : []);
  if (!results.length && failed === settled.length) {
    throw settled.find(item => item.status === 'rejected')?.reason || new Error('YouTube Music catalogue unavailable');
  }
  const seen = new Set();
  return results.filter(item => {
    if (!item.videoId || item.isAvailable === false || seen.has(item.videoId)) return false;
    seen.add(item.videoId);
    return true;
  }).slice(0, 24).map(item => ({
    id: 'youtube:' + item.videoId,
    source: 'youtube',
    title: item.title || '',
    artist: item.artist || '',
    description: item.description || '',
    album: item.album || '',
    art: item.art || '',
    duration: Number(item.duration) || 0,
    durationMs: Number(item.durationMs) || (Number(item.duration) ? Number(item.duration) * 1000 : null),
    youtubeVideoId: item.videoId,
    page: 'https://www.youtube.com/watch?v=' + encodeURIComponent(item.videoId),
    attribution: 'Official embedded player',
    quality: 0,
    isPreview: false
  }));
}


async function youtubeDataSearch(query, identity = {}) {
  const proxyValue = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim();
  const proxy = proxyValue.endsWith('/') ? proxyValue.slice(0, -1) : proxyValue;
  if (!proxy) return [];

  const q = [identity.artist, identity.title].filter(Boolean).join(' ') || String(query || '').trim();
  if (!q) return [];
  const params = new URLSearchParams({ q, limit: '15' });
  const data = await getJSON(proxy + '/youtube/search?' + params, 7000);

  return (data.results || []).filter(item =>
    item.videoId &&
    item.isAvailable !== false &&
    Number(item.durationMs) > 0
  ).map(item => ({
    id: 'youtube-data:' + item.videoId,
    source: 'youtube',
    title: item.title || '',
    artist: item.artist || '',
    album: item.album || '',
    art: item.art || '',
    duration: Number(item.duration) || Math.round(Number(item.durationMs) / 1000),
    durationMs: Number(item.durationMs) || null,
    youtubeVideoId: item.videoId,
    page: 'https://www.youtube.com/watch?v=' + encodeURIComponent(item.videoId),
    attribution: 'YouTube · official embedded player',
    isPreview: false
  }));
}


async function soundcloudOEmbed(url) {
  const proxyValue = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim();
  const proxy = proxyValue.endsWith('/') ? proxyValue.slice(0, -1) : proxyValue;
  if (!proxy) return null;
  const params = new URLSearchParams({ url });
  const data = await getJSON(proxy + '/soundcloud/oembed?' + params, 4500);
  if (data.provider !== 'SoundCloud' || !data.embedUrl) return null;
  return data;
}

function soundcloudSlug(value = '') {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100);
}

async function soundcloudTrackSearch(query, identity = {}) {
  const title = String(identity.title || '').trim();
  const artist = String(identity.artist || '').trim();
  if (!title || !artist) return [];

  const artistSlug = soundcloudSlug(artist);
  const titleSlug = soundcloudSlug(title.replace(/\\s*\\((?:19|20)\\d{2}[^)]*\\)\\s*$/i, ''));
  if (!artistSlug || !titleSlug) return [];

  const page = 'https://soundcloud.com/' + artistSlug + '/' + titleSlug;
  try {
    const data = await soundcloudOEmbed(page);
    if (!data) return [];
    const rawTitle = String(data.title || '');
    const suffix = ' by ' + artist;
    const cleanTitle = rawTitle.toLowerCase().endsWith(suffix.toLowerCase())
      ? rawTitle.slice(0, -suffix.length).trim()
      : rawTitle;
    return [{
      id: 'soundcloud:' + page,
      source: 'soundcloud',
      title: cleanTitle || title,
      artist: data.author || artist,
      art: data.thumbnail || '',
      duration: 0,
      durationMs: null,
      embedUrl: data.embedUrl,
      embedProvider: 'SoundCloud',
      embedHeight: data.height || 450,
      embedNote: 'Official SoundCloud player. Playback is controlled by SoundCloud and depends on the uploader’s embed permissions and regional availability.',
      page,
      attribution: 'SoundCloud · official embedded player',
      isPreview: false
    }];
  } catch {
    return [];
  }
}

export function createStreamProviders() {
  return [
    { id: 'audius', priority: 0, search: async query => (await audius.search(query)).map(t => candidateFromTrack(t, 'audius', 0)) },
    { id: 'jamendo', priority: 1, search: async query => (await jamendo.search(query)).map(t => candidateFromTrack(t, 'jamendo', 1)) },
    { id: 'archive', priority: 2, search: async query => (await archiveMusic.search(query)).map(t => candidateFromTrack(t, 'archive', 2)) },
    { id: 'openverse', priority: 3, search: async query => (await openverseAudio.search(query)).map(t => candidateFromTrack(t, 'openverse', 3)) },
    { id: 'wikimedia', priority: 4, search: async query => (await wikimediaAudio.search(query)).map(t => candidateFromTrack(t, 'wikimedia', 4)) },
    { id: 'soundcloud', priority: 5, timeoutMs: 4500, search: async (query, identity) => (await soundcloudTrackSearch(query, identity)).map(track => ({
      ...candidateFromTrack(track, 'soundcloud', 5),
      embedUrl: track.embedUrl,
      embedProvider: track.embedProvider,
      embedHeight: track.embedHeight,
      embedNote: track.embedNote,
      track
    })) },
    { id: 'youtube-data', priority: 6, timeoutMs: 7000, search: async (query, identity) => (await youtubeDataSearch(query, identity)).map(track => ({
      ...candidateFromTrack(track, 'youtube-data', 5),
      youtubeVideoId: track.youtubeVideoId,
      track
    })) },
    { id: 'youtube', priority: 7, timeoutMs: 7000, search: async (query, identity) => (await youtubeMusicSearch(query, identity)).map(track => ({
      ...candidateFromTrack(track, 'youtube', 6),
      youtubeVideoId: track.youtubeVideoId,
      track
    })) }
  ];
}

export const previewProvider = {
  id: 'itunes-preview',
  async search(query) {
    const tracks = await appleSearch(query);
    return tracks.filter(t => t.source === 'apple-preview' && t.url).map(t =>
      candidateFromTrack({ ...t, isPreview: true }, 'itunes-preview', 99)
    );
  }
};
