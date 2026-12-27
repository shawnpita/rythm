export const THEME_STORAGE_KEY = 'rythm.theme.v1';
export const GLASS_STORAGE_KEY = 'rythm.glass.v1';
export const VALID_THEMES = ['dark', 'light', 'system'];
export const VALID_GLASS_MODES = ['full', 'subtle'];

export function normalizeThemeMode(value) {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_THEMES.includes(clean) ? clean : 'system';
}

export function normalizeGlassMode(value) {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_GLASS_MODES.includes(clean) ? clean : 'full';
}

export function resolveEffectiveTheme(mode, prefersDark = true) {
  const normalized = normalizeThemeMode(mode);
  if (normalized === 'system') return prefersDark ? 'dark' : 'light';
  return normalized;
}

export function getNextThemeMode(currentMode) {
  const normalized = normalizeThemeMode(currentMode);
  if (normalized === 'dark') return 'light';
  if (normalized === 'light') return 'system';
  return 'dark';
}

export function getPlaylistCoverArt(playlist) {
  if (!playlist) return '';
  if (typeof playlist.customArt === 'string' && playlist.customArt.trim()) {
    return playlist.customArt.trim();
  }
  if (!Array.isArray(playlist.tracks)) return '';
  for (const track of playlist.tracks) {
    if (track && typeof track.art === 'string' && track.art.trim()) {
      return track.art.trim();
    }
  }
  return '';
}

export function formatRank(index) {
  const num = Math.max(1, Number(index) + 1);
  return String(num).padStart(2, '0');
}

export function deriveTopArtists(tracks, limit = 4) {
  if (!Array.isArray(tracks) || !tracks.length) return [];
  const counts = new Map();
  for (const track of tracks) {
    const artist = String(track?.artist || '').trim();
    if (!artist || artist.toLowerCase() === 'unknown artist') continue;
    const key = artist.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
      if (!existing.art && track.art) existing.art = track.art;
    } else {
      counts.set(key, {
        artist,
        count: 1,
        art: typeof track?.art === 'string' ? track.art.trim() : '',
        source: track?.source || ''
      });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.artist.localeCompare(b.artist))
    .slice(0, Math.max(1, limit));
}

export function safeCssUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw, 'https://rythm.local');
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'data:') {
      return '';
    }
    return raw.replace(/["'()\\]/g, ch => '\\' + ch);
  } catch {
    return '';
  }
}

export function formatThemeLabel(mode) {
  const normalized = normalizeThemeMode(mode);
  if (normalized === 'dark') return 'Dark';
  if (normalized === 'light') return 'Light';
  return 'Default';
}
