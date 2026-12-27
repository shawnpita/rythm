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
    track
  };
}

async function getJSON(url, timeout = 18000) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error('Request failed (' + response.status + ')');
  return response.json();
}

async function youtubeMusicSearch(query) {
  const proxyValue = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim();
  const proxy = proxyValue.endsWith('/') ? proxyValue.slice(0, -1) : proxyValue;
  if (!proxy) return [];
  const params = new URLSearchParams({ q: query, limit: '18' });
  const data = await getJSON(proxy + '/youtube-music/search?' + params, 18000);
  return (data.results || []).filter(item => item.videoId && item.isAvailable !== false).map(item => ({
    id: 'youtube:' + item.videoId,
    source: 'youtube',
    title: item.title || '',
    artist: item.artist || '',
    album: item.album || '',
    art: item.art || '',
    duration: Number(item.duration) || 0,
    durationMs: Number(item.durationMs) || (Number(item.duration) ? Number(item.duration) * 1000 : null),
    youtubeVideoId: item.videoId,
    page: 'https://www.youtube.com/watch?v=' + encodeURIComponent(item.videoId),
    attribution: 'Official YouTube embedded playback',
    quality: 0,
    isPreview: false
  }));
}

export function createStreamProviders() {
  return [
    { id: 'audius', priority: 0, search: async query => (await audius.search(query)).map(t => candidateFromTrack(t, 'audius', 0)) },
    { id: 'jamendo', priority: 1, search: async query => (await jamendo.search(query)).map(t => candidateFromTrack(t, 'jamendo', 1)) },
    { id: 'archive', priority: 2, search: async query => (await archiveMusic.search(query)).map(t => candidateFromTrack(t, 'archive', 2)) },
    { id: 'openverse', priority: 3, search: async query => (await openverseAudio.search(query)).map(t => candidateFromTrack(t, 'openverse', 3)) },
    { id: 'wikimedia', priority: 4, search: async query => (await wikimediaAudio.search(query)).map(t => candidateFromTrack(t, 'wikimedia', 4)) },
    { id: 'youtube', priority: 5, search: async query => (await youtubeMusicSearch(query)).map(track => ({
      ...candidateFromTrack(track, 'youtube', 5),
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
