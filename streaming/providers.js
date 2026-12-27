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
    isHls: track.isHls === true,
    isEphemeral: track.isEphemeral === true,
    providerLogo: track.providerLogo || '',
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

async function soundcloudSearch(query) {
  const proxyValue = String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim();
  const proxy = proxyValue.replace(/\/$/, '');
  if (!proxy || !String(query || '').trim()) return [];
  try {
    const params = new URLSearchParams({ q: String(query).trim(), limit: '10' });
    const response = await fetch(proxy + '/soundcloud/search?' + params, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(7000)
    });
    if (response.status === 403 || response.status === 503) return [];
    if (!response.ok) throw new Error('SoundCloud search failed (' + response.status + ')');
    const data = await response.json();
    return (data.results || []).filter(item =>
      item.streamUrl && /^https:\/\//i.test(item.streamUrl) && item.isHls === true
    ).map(item => ({
      id: 'soundcloud:' + String(item.id),
      source: 'soundcloud',
      title: String(item.title || ''),
      artist: String(item.artist || 'SoundCloud uploader'),
      uploader: String(item.uploader || item.artistName || item.artist || 'SoundCloud creator'),
      album: String(item.album || ''),
      art: String(item.artwork || ''),
      durationMs: Number(item.durationMs) || 0,
      url: item.streamUrl,
      page: String(item.permalink || ''),
      isHls: true,
      isEphemeral: true,
      attribution: String(item.attribution || ('SoundCloud · uploaded by ' + (item.uploader || item.artist || 'SoundCloud creator'))),
      providerLogo: 'https://developers.soundcloud.com/assets/logo_big_white-a38cb93cd8fa05a93183280f295e13aff1a4ae0945ca2fb0efbe85b82588431e.png'
    }));
  } catch (error) {
    console.debug('[Rythm SoundCloud]', error?.message || 'temporarily unavailable');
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
    { id: 'soundcloud', priority: 5, timeoutMs: 6500, search: async query => (await soundcloudSearch(query)).map(t => candidateFromTrack(t, 'soundcloud', 5)) }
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
