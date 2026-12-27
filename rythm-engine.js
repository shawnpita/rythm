export const MIX_BLEND_STORAGE_KEY = 'rythm.mixBlend.v1';
export const MIX_DURATION_STORAGE_KEY = 'rythm.mixBlendSec.v1';
export const UPDATE_MODE_STORAGE_KEY = 'rythm.updateMode.v1';

export function normalizeUpdateMode(value) {
  return String(value || '').trim().toLowerCase() === 'manual' ? 'manual' : 'auto';
}

export function normalizeCrossfadeSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 6;
  return Math.max(2, Math.min(15, Math.round(num)));
}

export function recordTrackPlay(stats = {}, trackId, now = Date.now()) {
  const id = String(trackId || '').trim();
  if (!id) return stats || {};
  const next = { ...(stats || {}) };
  const prev = next[id] || { count: 0, lastPlayedAt: 0 };
  next[id] = {
    count: (Number(prev.count) || 0) + 1,
    lastPlayedAt: now
  };
  return next;
}

export function getTrackPlayCount(stats = {}, trackId) {
  return Number(stats?.[trackId]?.count) || 0;
}

export function mergeTrackPools(...lists) {
  const seen = new Set();
  const merged = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const track of list) {
      if (!track || !track.id || seen.has(track.id)) continue;
      seen.add(track.id);
      merged.push(track);
    }
  }
  return merged;
}

/**
 * Calibrates Top 10 tracks using both live chart rank and device play counts,
 * so heavily played local songs (e.g., imported tracks) rise naturally alongside streams.
 */
export function computePersonalizedTopTen(liveTracks = [], localTracks = [], recentTracks = [], stats = {}, limit = 10) {
  const chartIndex = new Map();
  (liveTracks || []).forEach((t, idx) => {
    if (t?.id && !chartIndex.has(t.id)) chartIndex.set(t.id, idx);
  });

  const pool = mergeTrackPools(liveTracks, localTracks, recentTracks);
  const scored = pool.map((track, poolIdx) => {
    const plays = getTrackPlayCount(stats, track.id);
    const rank = chartIndex.has(track.id) ? chartIndex.get(track.id) : 40 + poolIdx;
    const baseChartScore = chartIndex.has(track.id) ? Math.max(0, 60 - rank * 3.5) : 0;
    const recencyMs = Number(stats?.[track.id]?.lastPlayedAt) || 0;
    const recencyBoost = recencyMs > 0 ? Math.max(0, 12 - (Date.now() - recencyMs) / (1000 * 60 * 60 * 24)) : 0;
    // Strong personal calibration: 3+ listens easily pushes a local favorite into the Top 10
    const personalScore = plays * 18 + recencyBoost;
    return {
      track,
      plays,
      isLocalBoosted: track.source === 'local' && plays > 0,
      score: baseChartScore + personalScore,
      fallbackOrder: rank
    };
  });

  scored.sort((a, b) => b.score - a.score || a.fallbackOrder - b.fallbackOrder);
  return scored.slice(0, Math.max(1, limit));
}

/**
 * Calibrates Top Artists combining track frequency and device listening intensity
 * so local imported artists rank right alongside streamed artists.
 */
export function computePersonalizedTopArtists(tracks = [], stats = {}, limit = 8) {
  const map = new Map();
  for (const track of tracks || []) {
    const artist = String(track?.artist || '').trim();
    if (!artist || /^(unknown artist|local file)$/i.test(artist)) continue;
    const key = artist.toLowerCase();
    const plays = getTrackPlayCount(stats, track.id);
    const weight = 1 + plays * 2.5;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      existing.plays += plays;
      existing.weight += weight;
      if (!existing.art && track.art) existing.art = track.art;
      if (track.source === 'local') existing.hasLocal = true;
    } else {
      map.set(key, {
        artist,
        count: 1,
        plays,
        weight,
        art: typeof track?.art === 'string' ? track.art.trim() : '',
        hasLocal: track?.source === 'local'
      });
    }
  }
  return [...map.values()]
    .sort((a, b) => b.weight - a.weight || b.plays - a.plays || a.artist.localeCompare(b.artist))
    .slice(0, Math.max(1, limit));
}

const GENRE_RULES = [
  { genre: 'Afrobeats', re: /\b(afro|afrobeat|amapiano|burna|wizkid|tems|davido|asake|rema|omah|lagos|kampala|uganda|ghetto)\b/i },
  { genre: 'Hip-Hop / Rap', re: /\b(hip[\s-]?hop|rap|trap|drill|freestyle|bars|cypher|phonk|boom\s*bap)\b/i },
  { genre: 'Electronic', re: /\b(electronic|edm|house|techno|trance|dubstep|synth|electro|club\s*sounds|bootleg|remix|mix|bass|dnb|drum\s*and\s*bass)\b/i },
  { genre: 'R&B / Soul', re: /\b(r&b|rnb|soul|neo[\s-]?soul|velvet|slow\s*jam|midnight|love|heart|touch)\b/i },
  { genre: 'Lo-Fi / Chill', re: /\b(lo[\s-]?fi|lofi|chill|ambient|calm|sleep|study|dream|soft|rain|gentle|neutral|flow)\b/i },
  { genre: 'Rock / Indie', re: /\b(rock|indie|alt|alternative|punk|guitar|metal|grunge|band|castlebeat|post[\s-]?punk|shoegaze|garage)\b/i },
  { genre: 'Pop', re: /\b(pop|dance|party|summer|girl|boy|golden|disco|shine|star)\b/i },
  { genre: 'Jazz / Acoustic', re: /\b(jazz|acoustic|piano|brass|sax|blues|bossa|folk|unplugged)\b/i },
  { genre: 'Reggae / Dub', re: /\b(reggae|dub|dancehall|ska|riddim|roots)\b/i }
];

export function inferTrackGenre(track = {}) {
  const explicit = String(track.genre || '').trim();
  if (explicit && !/^(all|all genres|other|unknown)$/i.test(explicit)) return explicit;
  const blob = [track.title, track.artist, track.album, track.file].filter(Boolean).join(' ');
  for (const rule of GENRE_RULES) {
    if (rule.re.test(blob)) return rule.genre;
  }
  if (track.source === 'local') return 'Personal Vault';
  if (track.source === 'radio') return 'Live Radio';
  const dur = Number(track.duration) || 0;
  if (dur >= 1200) return 'DJ / Long Mix';
  return 'Mixed Vibes';
}

export function summarizeQueueGenres(tracks = []) {
  const counts = new Map();
  for (const track of tracks || []) {
    if (!track) continue;
    const genre = inferTrackGenre(track);
    counts.set(genre, (counts.get(genre) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre));
}

/**
 * Estimates a normalized energy & vibe score (0..100) for smooth Mix & Blend sequencing.
 */
export function estimateTrackEnergy(track = {}) {
  const genre = inferTrackGenre(track).toLowerCase();
  let energy = 50;
  if (genre.includes('electronic') || genre.includes('hip-hop')) energy = 78;
  else if (genre.includes('afro') || genre.includes('pop')) energy = 68;
  else if (genre.includes('rock') || genre.includes('indie')) energy = 60;
  else if (genre.includes('reggae')) energy = 52;
  else if (genre.includes('r&b') || genre.includes('soul')) energy = 42;
  else if (genre.includes('jazz') || genre.includes('acoustic')) energy = 34;
  else if (genre.includes('lo-fi') || genre.includes('chill')) energy = 26;

  const text = `${track.title || ''} ${track.artist || ''}`.toLowerCase();
  if (/\b(bass|club|party|bootleg|trap|hard|fast|energy|hype|upbeat)\b/.test(text)) energy += 14;
  if (/\b(slow|sad|sleep|rain|gentle|soft|acoustic|calm|cry|lonely|neutral|night)\b/.test(text)) energy -= 14;
  const dur = Number(track.duration) || 0;
  if (dur > 0 && dur < 160) energy += 6;
  if (dur > 360) energy -= 4;
  return Math.max(5, Math.min(98, energy));
}

/**
 * Rythm Flow: reorders tracks so consecutive endings and beginnings share the closest
 * genre, energy, and vibe—keeping the current playing track pinned first if provided.
 */
export function synchronizeQueueOrder(tracks = [], { preferredGenre = '', keepTrackId = '' } = {}) {
  if (!Array.isArray(tracks) || tracks.length <= 1) return [...(tracks || [])];
  const decorated = tracks.map((track, idx) => ({
    track,
    idx,
    genre: inferTrackGenre(track),
    energy: estimateTrackEnergy(track),
    matchesPreferred: preferredGenre ? inferTrackGenre(track).toLowerCase() === preferredGenre.toLowerCase() : false
  }));

  let seed = null;
  if (keepTrackId) {
    const pos = decorated.findIndex(item => item.track.id === keepTrackId);
    if (pos >= 0) seed = decorated.splice(pos, 1)[0];
  }
  if (!seed) {
    // Prefer starting with a preferredGenre match (closest to median energy)
    const pool = preferredGenre && decorated.some(d => d.matchesPreferred)
      ? decorated.filter(d => d.matchesPreferred)
      : decorated;
    pool.sort((a, b) => a.energy - b.energy || a.idx - b.idx);
    const chosen = pool[0];
    seed = decorated.splice(decorated.indexOf(chosen), 1)[0];
  }

  const ordered = [seed];
  let current = seed;
  while (decorated.length) {
    let bestIdx = 0;
    let bestCost = Infinity;
    for (let i = 0; i < decorated.length; i++) {
      const cand = decorated[i];
      const energyGap = Math.abs(cand.energy - current.energy);
      const genreBonus = cand.genre === current.genre ? -18 : 0;
      const prefPenalty = preferredGenre && !cand.matchesPreferred && decorated.some(x => x.matchesPreferred) ? 65 : 0;
      const cost = energyGap + genreBonus + prefPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    current = decorated.splice(bestIdx, 1)[0];
    ordered.push(current);
  }
  return ordered.map(item => item.track);
}

/**
 * Extracts a resonant RGB accent color from an artwork image URL/data URL for
 * the 3D Cassette and ambient Now Playing backdrop.
 */
export function extractDominantColorFromImage(src) {
  return new Promise(resolve => {
    const fallback = { r: 249, g: 115, b: 22, hex: '#f97316' };
    if (!src || typeof Image === 'undefined' || typeof document === 'undefined') {
      return resolve(fallback);
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(fallback), 2800);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let rSum = 0, gSum = 0, bSum = 0, wSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a < 180) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const lum = (max + min) / 510;
          const sat = max === 0 ? 0 : (max - min) / max;
          // Ignore near-black and near-white pixels to capture the most resonant hue
          if (lum < 0.14 || lum > 0.88) continue;
          const weight = 0.25 + sat * 2.4;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          wSum += weight;
        }
        if (wSum <= 0) return resolve(fallback);
        const r = Math.max(24, Math.min(248, Math.round(rSum / wSum)));
        const g = Math.max(24, Math.min(248, Math.round(gSum / wSum)));
        const b = Math.max(24, Math.min(248, Math.round(bSum / wSum)));
        const hex = `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
        resolve({ r, g, b, hex });
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(fallback);
    };
    img.src = src;
  });
}
