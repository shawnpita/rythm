import { normalizeMusicText, scoreCandidate, tokenSimilarity } from '../streaming/matching.js';

const MUSICBRAINZ_ROOT = 'https://musicbrainz.org/ws/2/';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let lastMusicBrainzRequest = 0;
let requestChain = Promise.resolve();

function queueMusicBrainzRequest(task) {
  const run = requestChain.then(async () => {
    const wait = Math.max(0, 1100 - (Date.now() - lastMusicBrainzRequest));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    lastMusicBrainzRequest = Date.now();
    return task();
  });
  requestChain = run.catch(() => {});
  return run;
}

function getProxyBase() {
  try {
    return String(window.RYTHM_CONFIG?.PROXY_BASE_URL || '').trim().replace(/\/$/, '');
  } catch { return ''; }
}

async function musicBrainzJson(path, signal) {
  const proxy = getProxyBase();
  const cleanPath = String(path || '').startsWith('/') ? String(path).slice(1) : String(path || '');
  const url = proxy
    ? proxy + '/musicbrainz?path=' + encodeURIComponent('/ws/2/' + cleanPath)
    : MUSICBRAINZ_ROOT + cleanPath;
  return queueMusicBrainzRequest(async () => {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: signal || AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error('MusicBrainz request failed (' + response.status + ')');
    return response.json();
  });
}

function creditsToArtist(credits = []) {
  return credits.map(item => (item.name || item.artist?.name || '') + (item.joinphrase || '')).join('').trim();
}

function durationFromMs(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
}

export async function lookupRecording(query, { getCache = async () => null, setCache = async () => {}, mbid = '', signal } = {}) {
  const input = typeof query === 'string' ? { rawQuery: query, title: query } : (query || {});
  const title = String(input.title || '').trim();
  const artist = String(input.artist || '').trim();
  const album = String(input.album || '').trim();
  const lookupMbid = String(mbid || input.mbid || '').trim();
  const cacheKey = 'recording-v2:' + normalizeMusicText([lookupMbid, title, artist, album].join('|'));
  const cached = await getCache(cacheKey).catch(() => null);
  if (cached?.expiresAt > Date.now() && cached.value) return cached.value;

  let recording = null;
  let resolvedMbid = lookupMbid;
  // Rythm's shared Worker may use one private ListenBrainz token for metadata lookup.
  // No listener username or token is requested from individual users.
  if (!resolvedMbid && title) {
    const proxy = getProxyBase();
    if (proxy) {
      try {
        const lookupParams = new URLSearchParams({ recording_name: title });
        if (artist) lookupParams.set('artist_name', artist);
        if (album) lookupParams.set('release_name', album);
        const lookupResponse = await fetch(proxy + '/listenbrainz/lookup?' + lookupParams, { signal: signal || AbortSignal.timeout(2500) });
        if (lookupResponse.ok) {
          const lookup = await lookupResponse.json();
          resolvedMbid = lookup.recording_mbid || '';
        }
      } catch (error) {
        console.debug('[Rythm identity] shared ListenBrainz lookup unavailable; falling back to MusicBrainz', error);
      }
    }
  }
  if (resolvedMbid) {
    const params = new URLSearchParams({ inc: 'url-rels+artist-credits+isrcs+releases', fmt: 'json' });
    const details = await musicBrainzJson('recording/' + encodeURIComponent(resolvedMbid) + '?' + params, signal);
    recording = details;
  } else if (title) {
    const queryParts = artist
      ? ['recording:"' + title.replace(/"/g, '') + '"', 'artist:"' + artist.replace(/"/g, '') + '"']
      : [String(input.rawQuery || title).replace(/[\\"]/g, ' ').trim()];
    if (album) queryParts.push('release:"' + album.replace(/"/g, '') + '"');
    const params = new URLSearchParams({ query: queryParts.join(' AND '), fmt: 'json', limit: '10' });
    const results = await musicBrainzJson('recording/?' + params, signal);
    const candidates = (results.recordings || []).map(item => ({
      title: item.title || '',
      artist: creditsToArtist(item['artist-credit'] || []),
      album: item.releases?.[0]?.title || '',
      durationMs: durationFromMs(item.length),
      isrcs: item.isrcs || []
    }));
    candidates.sort((a, b) => {
      const am = scoreCandidate({ title, artist, album, durationMs: Number(input.durationMs) || 0 }, { ...a, streamUrl: 'identity' });
      const bm = scoreCandidate({ title, artist, album, durationMs: Number(input.durationMs) || 0 }, { ...b, streamUrl: 'identity' });
      return Number(bm.accepted) - Number(am.accepted) || bm.score - am.score;
    });
    const chosen = (results.recordings || [])[0];
    const best = candidates[0];
    // A free-text search may return a different song by the same artist.
    // Never promote that result to the canonical identity without matching the query.
    if (!artist && best) {
      const raw = String(input.rawQuery || title);
      const similarity = Math.max(
        tokenSimilarity(raw, best.title),
        tokenSimilarity(raw, [best.title, best.artist].filter(Boolean).join(' ')),
        tokenSimilarity(raw, [best.artist, best.title].filter(Boolean).join(' '))
      );
      if (similarity < 0.90) return null;
    }
    if (chosen && best && best.title) {
      const chosenByTitle = (results.recordings || []).find(item => item.title === best.title && creditsToArtist(item['artist-credit'] || []) === best.artist) || chosen;
      const id = chosenByTitle.id;
      const detailParams = new URLSearchParams({ inc: 'url-rels+artist-credits+isrcs+releases', fmt: 'json' });
      // The recording search response already contains title, artist, release and duration.
      // Keep that verified identity if the optional detail/relations request is temporarily unavailable.
      try {
        recording = await musicBrainzJson('recording/' + encodeURIComponent(id) + '?' + detailParams, signal);
      } catch (error) {
        recording = chosenByTitle;
        console.debug('[Rythm identity] MusicBrainz detail lookup unavailable; using matched search result', error);
      }
    }
  }

  if (!recording?.id) return null;
  const release = recording.releases?.[0] || null;
  const releaseId = release?.id || '';
  const urls = (recording.relations || []).map(relation => ({
    type: relation.type || '',
    url: relation.url?.resource || ''
  })).filter(item => item.url);
  const value = {
    mbid: recording.id,
    title: recording.title || title,
    artist: creditsToArtist(recording['artist-credit'] || []) || artist,
    album: release?.title || album,
    durationMs: durationFromMs(recording.length) || Number(input.durationMs) || 0,
    isrcs: (recording.isrcs || []).map(value => String(value).toUpperCase()),
    coverArtUrl: releaseId ? 'https://coverartarchive.org/release/' + releaseId + '/front-250' : '',
    urls,
    identitySource: 'musicbrainz'
  };
  await setCache(cacheKey, { value, expiresAt: Date.now() + CACHE_TTL_MS }).catch(() => {});
  return value;
}
