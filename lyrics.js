export const AUTO_LYRICS_STORAGE_KEY = 'rythm.autoLyrics.v1';

const AUDIO_EXT_RE = /\.(mp3|mpga|mpeg|m4a|m4b|m4p|m4r|aac|wav|wave|flac|ogg|oga|opus|webm|aiff|aif|aifc|caf|alac|amr|awb|wma|3gp|3ga|ac3|mp4|spx)$/i;
const AUDIO_MIME_BY_EXT = {
  mp3: 'audio/mpeg',
  mpga: 'audio/mpeg',
  mpeg: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  m4p: 'audio/mp4',
  m4r: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  wave: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  webm: 'audio/webm',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
  aifc: 'audio/aiff',
  caf: 'audio/x-caf',
  alac: 'audio/mp4',
  amr: 'audio/amr',
  awb: 'audio/amr-wb',
  wma: 'audio/x-ms-wma',
  '3gp': 'audio/3gpp',
  '3ga': 'audio/3gpp',
  ac3: 'audio/ac3',
  mp4: 'audio/mp4',
  spx: 'audio/ogg'
};

export function isSupportedAudioFile(file) {
  if (!file) return false;
  const type = String(file.type || '').split(';')[0].trim().toLowerCase();
  if (type.startsWith('audio/')) return true;
  const name = String(file.name || '').trim();
  if (AUDIO_EXT_RE.test(name)) return true;
  return false;
}

export function inferAudioMimeType(file) {
  const existing = String(file?.type || '').split(';')[0].trim().toLowerCase();
  if (existing.startsWith('audio/')) return existing;
  const name = String(file?.name || '').trim().toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return AUDIO_MIME_BY_EXT[ext] || 'audio/mpeg';
}

export function cleanTrackTitle(rawTitle = '') {
  let title = String(rawTitle || '').trim();
  // Remove trailing audio file extension (common on imported local files)
  title = title.replace(AUDIO_EXT_RE, '').trim();
  // Replace underscores with spaces
  title = title.replace(/_+/g, ' ');
  // Remove common bracketed noise like (feat. X), (Official Video), [Lyrics], (Audio)
  const noiseBracket = /[\[(]\s*(?:feat\.?|ft\.?|featuring|official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?(?:\s*video)?|visualizer)?|lyric(?:s)?|audio|visualizer|hd|hq|4k|explicit|clean|radio\s*edit|mastered|remaster(?:ed)?(?:\s*\d{4})?|prod\.?\s*by\s*[^)\]]+|slowed(?:\s*\+\s*reverb)?|sped\s*up|tiktok\s*version|clip\s*officiel|video\s*clip)\b[^)\]]*[\])]/gi;
  title = title.replace(noiseBracket, ' ');
  // Remove trailing "- Official Video" / "- Remastered 2021" / "feat. X"
  title = title.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+[^-]+$/i, ' ');
  title = title.replace(/\s*[-–—|]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyrics?|visualizer)|lyrics?|audio|remaster(?:ed)?(?:\s*\d{4})?|radio\s*edit|explicit|clean)\s*$/gi, ' ');
  // Collapse whitespace and trim stray punctuation
  return title.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—]+|[\s\-–—]+$/g, '').trim() || String(rawTitle || '').trim();
}

export function extractArtistCandidates(rawArtist = '', rawTitle = '') {
  const candidates = [];
  const add = value => {
    const clean = String(value || '')
      .replace(/[\[\]()]/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s,&×x/+\-–—]+|[\s,&×x/+\-–—]+$/gi, '')
      .trim();
    if (!clean) return;
    if (/^(local file|unknown artist|various artists|artist)$/i.test(clean)) return;
    if (!candidates.some(item => item.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  };

  const fullArtist = String(rawArtist || '').trim();
  if (fullArtist && !/^(local file|unknown artist)$/i.test(fullArtist)) {
    // Try original full artist string first
    add(fullArtist);
    // Split collab artists ("A feat. B & C", "A, B", "A x B", "A × B", "A / B", "A with B")
    const parts = fullArtist
      .split(/\s*(?:,\s*|\s+&\s+|\s+and\s+|\s+(?:feat\.?|ft\.?|featuring|with|vs\.?|×)\s+|\s+x\s+|\s*\/\s*|\s*\+\s*)\s*/i)
      .map(s => s.trim())
      .filter(Boolean);
    for (const part of parts) add(part);
  }

  // Pull featured artists embedded inside track title (e.g. "Song (feat. Drake)")
  const featMatches = String(rawTitle || '').matchAll(/(?:feat\.?|ft\.?|featuring)\s+([^()\[\]\-–—]+)/gi);
  for (const match of featMatches) {
    const subParts = match[1].split(/\s*(?:,\s*|\s+&\s+|\s+and\s+|\s+x\s+)\s*/i);
    for (const part of subParts) add(part);
  }

  return candidates;
}

export function parseArtistTitleFromCombined(rawTitle = '') {
  const clean = String(rawTitle || '').replace(AUDIO_EXT_RE, '').replace(/_+/g, ' ').trim();
  const dashMatch = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    return { artist: dashMatch[1].trim(), title: dashMatch[2].trim() };
  }
  return { artist: '', title: clean };
}

export function buildLyricsSearchQueries({ title = '', artist = '', duration = 0 } = {}) {
  let baseTitle = String(title || '').trim();
  let baseArtist = String(artist || '').trim();
  // If local track still says "Local file" and filename had "Artist - Song", split automatically
  if ((!baseArtist || /^(local file|unknown artist)$/i.test(baseArtist)) && /\s[-–—]\s/.test(baseTitle)) {
    const parsed = parseArtistTitleFromCombined(baseTitle);
    if (parsed.artist && parsed.title) {
      baseArtist = parsed.artist;
      baseTitle = parsed.title;
    }
  }
  const cleanedTitle = cleanTrackTitle(baseTitle);
  const artists = extractArtistCandidates(baseArtist, baseTitle);
  const queries = [];
  const seen = new Set();
  const push = item => {
    const key = `${(item.q || '').toLowerCase()}|${(item.artistName || '').toLowerCase()}|${(item.trackName || '').toLowerCase()}`;
    if (!seen.has(key) && (item.q || item.trackName)) {
      seen.add(key);
      queries.push(item);
    }
  };

  const primaryArtist = artists[0] || '';
  if (primaryArtist && cleanedTitle) {
    push({ kind: 'exact', artistName: primaryArtist, trackName: cleanedTitle, duration: Number(duration) || 0 });
  }
  if (baseArtist && !/^(local file|unknown artist)$/i.test(baseArtist) && baseTitle && baseTitle !== cleanedTitle) {
    push({ kind: 'exact', artistName: baseArtist, trackName: baseTitle, duration: Number(duration) || 0 });
  }
  for (const a of artists.slice(0, 3)) {
    push({ kind: 'search', q: `${a} ${cleanedTitle}` });
  }
  if (cleanedTitle) {
    push({ kind: 'search', q: cleanedTitle });
  }
  if (baseTitle && baseTitle !== cleanedTitle) {
    push({ kind: 'search', q: baseTitle });
  }
  return { queries, cleanedTitle, artists, primaryArtist };
}

function normalizeTokenText(text = '') {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(target, candidate) {
  const tTokens = new Set(normalizeTokenText(target).split(' ').filter(Boolean));
  const cTokens = new Set(normalizeTokenText(candidate).split(' ').filter(Boolean));
  if (!tTokens.size || !cTokens.size) return 0;
  let shared = 0;
  for (const tok of tTokens) if (cTokens.has(tok)) shared++;
  return shared / Math.max(tTokens.size, cTokens.size);
}

export function scoreLyricsCandidate(candidate, query = {}) {
  if (!candidate || (!candidate.syncedLyrics && !candidate.plainLyrics)) return -1;
  const candTitle = normalizeTokenText(candidate.trackName || candidate.name || '');
  const candArtist = normalizeTokenText(candidate.artistName || '');
  const cleanTitle = normalizeTokenText(cleanTrackTitle(query.title || ''));
  const artistCandidates = extractArtistCandidates(query.artist || '', query.title || '');

  let score = 0;
  if (cleanTitle) {
    if (candTitle === cleanTitle) score += 60;
    else {
      const ov = tokenOverlapScore(cleanTitle, candTitle);
      if (ov >= 0.8) score += 45;
      else if (ov >= 0.5) score += 28;
      else if (candTitle.includes(cleanTitle) || cleanTitle.includes(candTitle)) score += 24;
      else score -= 18;
    }
  }

  if (artistCandidates.length) {
    let bestArtist = 0;
    for (const a of artistCandidates) {
      const normA = normalizeTokenText(a);
      if (candArtist === normA) { bestArtist = Math.max(bestArtist, 45); continue; }
      if (candArtist.includes(normA) || normA.includes(candArtist)) { bestArtist = Math.max(bestArtist, 32); continue; }
      bestArtist = Math.max(bestArtist, tokenOverlapScore(normA, candArtist) * 35);
    }
    score += bestArtist;
    if (bestArtist < 8) score -= 15;
  }

  const targetDur = Number(query.duration) || 0;
  const candDur = Number(candidate.duration) || 0;
  if (targetDur > 0 && candDur > 0) {
    const diff = Math.abs(targetDur - candDur);
    if (diff <= 3) score += 22;
    else if (diff <= 8) score += 14;
    else if (diff <= 20) score += 5;
    else if (diff > 45) score -= 18;
  }

  // Prefer millisecond-synced LRC lyrics when available
  if (candidate.syncedLyrics && parseLrc(candidate.syncedLyrics).length > 0) score += 18;
  if (candidate.instrumental) score -= 25;
  return score;
}

export function parseLrc(lrcText = '') {
  const lines = [];
  let offsetMs = 0;
  const rawLines = String(lrcText || '').split(/\r?\n/);
  for (const raw of rawLines) {
    const offsetMatch = raw.match(/^\s*\[offset:([+-]?\d+)\]\s*$/i);
    if (offsetMatch) {
      offsetMs = Number(offsetMatch[1]) || 0;
      continue;
    }
    const timestamps = [...raw.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!timestamps.length) continue;
    const text = raw.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim();
    if (!text) continue;
    for (const m of timestamps) {
      const min = Number(m[1]) || 0;
      const sec = Number(m[2]) || 0;
      const fracRaw = m[3] || '0';
      const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
      const time = Math.max(0, min * 60 + sec + frac - offsetMs / 1000);
      lines.push({ time, text });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

export function estimateLineTimings(plainLyrics = '', durationSeconds = 0) {
  const rawBlocks = String(plainLyrics || '').split(/\r?\n/);
  const items = [];
  let pendingGap = 0;
  for (const line of rawBlocks) {
    const trimmed = line.trim();
    if (!trimmed) {
      pendingGap += 1;
      continue;
    }
    items.push({ text: trimmed, weight: Math.max(12, Math.min(84, trimmed.length)), gapBefore: pendingGap });
    pendingGap = 0;
  }
  if (!items.length) return [];

  const totalDur = Number(durationSeconds) > 15 ? Number(durationSeconds) : Math.max(90, items.length * 3.8);
  const intro = Math.min(8, totalDur * 0.045);
  const outro = Math.min(10, totalDur * 0.06);
  const usable = Math.max(20, totalDur - intro - outro);

  // Add subtle pause weight for empty stanza breaks so verses & choruses pace naturally
  const totalWeight = items.reduce((sum, item) => sum + item.weight + Math.min(item.gapBefore, 2) * 14, 0) || 1;
  let cursor = intro;
  return items.map(item => {
    cursor += (Math.min(item.gapBefore, 2) * 14 / totalWeight) * usable;
    const time = Math.min(totalDur - 1, Math.max(0, cursor));
    cursor += (item.weight / totalWeight) * usable;
    return { time, text: item.text };
  });
}

export function findActiveLyricIndex(lines = [], currentTime = 0) {
  if (!Array.isArray(lines) || !lines.length) return -1;
  const t = Number(currentTime) || 0;
  if (t < lines[0].time) return -1;
  let low = 0;
  let high = lines.length - 1;
  let best = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= t + 0.08) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

export function buildLyricsLines(record, durationSeconds = 0) {
  if (!record) return { lines: [], isSynced: false, isEstimated: false };
  if (record.syncedLyrics) {
    const parsed = parseLrc(record.syncedLyrics);
    if (parsed.length) return { lines: parsed, isSynced: true, isEstimated: false };
  }
  if (record.plainLyrics) {
    const estimated = estimateLineTimings(record.plainLyrics, durationSeconds || record.duration || 0);
    return { lines: estimated, isSynced: false, isEstimated: true };
  }
  return { lines: [], isSynced: false, isEstimated: false };
}

async function fetchJsonWithTimeout(url, timeoutMs = 6500, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLyricsForTrack(track, { fetchImpl = fetch, overrideArtist = '', overrideTitle = '' } = {}) {
  const rawTitle = overrideTitle || track?.title || '';
  const rawArtist = overrideArtist || track?.artist || '';
  const duration = Number(track?.duration) || 0;
  const { queries, cleanedTitle, artists, primaryArtist } = buildLyricsSearchQueries({
    title: rawTitle,
    artist: rawArtist,
    duration
  });

  if (!cleanedTitle) return null;
  const candidates = [];

  // 1. LRCLIB exact match endpoint (fastest + synced LRC timestamps)
  for (const q of queries.filter(x => x.kind === 'exact').slice(0, 2)) {
    const params = new URLSearchParams({
      artist_name: q.artistName,
      track_name: q.trackName
    });
    if (q.duration > 0) params.set('duration', String(Math.round(q.duration)));
    const exact = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${params.toString()}`, 5500, fetchImpl);
    if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
      candidates.push({ ...exact, source: 'LRCLIB' });
      if (exact.syncedLyrics) {
        return {
          trackName: exact.trackName || rawTitle,
          artistName: exact.artistName || rawArtist,
          duration: Number(exact.duration) || duration,
          syncedLyrics: exact.syncedLyrics || '',
          plainLyrics: exact.plainLyrics || '',
          source: 'LRCLIB',
          savedAt: Date.now()
        };
      }
    }
  }

  // 2. LRCLIB search endpoint across cleaned & collab artist queries
  for (const q of queries.filter(x => x.kind === 'search').slice(0, 4)) {
    const params = new URLSearchParams({ q: q.q });
    const list = await fetchJsonWithTimeout(`https://lrclib.net/api/search?${params.toString()}`, 6500, fetchImpl);
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && (item.syncedLyrics || item.plainLyrics)) {
          candidates.push({ ...item, source: 'LRCLIB' });
        }
      }
    }
    const rankedSoFar = candidates
      .map(item => ({ item, score: scoreLyricsCandidate(item, { title: rawTitle, artist: rawArtist, duration }) }))
      .sort((a, b) => b.score - a.score);
    if (rankedSoFar[0]?.score >= 95 && rankedSoFar[0].item.syncedLyrics) break;
  }

  if (candidates.length) {
    const ranked = candidates
      .map(item => ({ item, score: scoreLyricsCandidate(item, { title: rawTitle, artist: rawArtist, duration }) }))
      .sort((a, b) => b.score - a.score);
    if (ranked[0] && ranked[0].score >= 25) {
      const best = ranked[0].item;
      return {
        trackName: best.trackName || rawTitle,
        artistName: best.artistName || rawArtist,
        duration: Number(best.duration) || duration,
        syncedLyrics: best.syncedLyrics || '',
        plainLyrics: best.plainLyrics || '',
        source: best.source || 'LRCLIB',
        savedAt: Date.now()
      };
    }
  }

  // 3. Fallback: lyrics.ovh free plain-lyrics API (try collab artist candidates)
  for (const artistTry of artists.slice(0, 2)) {
    const ovhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(artistTry)}/${encodeURIComponent(cleanedTitle)}`;
    const ovh = await fetchJsonWithTimeout(ovhUrl, 5500, fetchImpl);
    if (ovh?.lyrics && String(ovh.lyrics).trim()) {
      return {
        trackName: cleanedTitle,
        artistName: artistTry || primaryArtist || rawArtist,
        duration,
        syncedLyrics: '',
        plainLyrics: String(ovh.lyrics).trim(),
        source: 'lyrics.ovh',
        savedAt: Date.now()
      };
    }
  }

  return null;
}
