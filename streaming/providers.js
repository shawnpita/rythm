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

async function getJSON(url, timeout = 6500) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error('Request failed (' + response.status + ')');
  return response.json();
}

export function createStreamProviders() {
  return [
    { id: 'audius', priority: 0, search: async query => (await audius.search(query)).map(t => candidateFromTrack(t, 'audius', 0)) },
    { id: 'jamendo', priority: 1, search: async query => (await jamendo.search(query)).map(t => candidateFromTrack(t, 'jamendo', 1)) },
    { id: 'archive', priority: 2, search: async query => (await archiveMusic.search(query)).map(t => candidateFromTrack(t, 'archive', 2)) },
    { id: 'openverse', priority: 3, search: async query => (await openverseAudio.search(query)).map(t => candidateFromTrack(t, 'openverse', 3)) },
    { id: 'wikimedia', priority: 4, search: async query => (await wikimediaAudio.search(query)).map(t => candidateFromTrack(t, 'wikimedia', 4)) }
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
