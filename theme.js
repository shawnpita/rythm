export const THEME_STORAGE_KEY = 'rythm.theme.v1';
export const GLASS_STORAGE_KEY = 'rythm.glass.v1';
export const GLASS_INTENSITY_STORAGE_KEY = 'rythm.glassIntensity.v1';
export const BG_CLARITY_STORAGE_KEY = 'rythm.bgClarity.v1';
export const BG_DARK_STORAGE_KEY = 'rythm.bg.dark.v1';
export const BG_LIGHT_STORAGE_KEY = 'rythm.bg.light.v1';
export const VALID_THEMES = ['dark', 'light', 'system'];
export const VALID_GLASS_MODES = ['full', 'subtle'];

export const WALLPAPER_PRESETS = {
  dark: [
    {
      id: 'default',
      label: 'Alpine Night',
      css: 'url("./images/dark-bg.jpg")',
      preview: 'url("./images/dark-bg.jpg") center/cover'
    },
    {
      id: 'obsidian',
      label: 'Obsidian Studio',
      css: 'radial-gradient(ellipse 75% 70% at 22% 24%, rgba(124, 58, 237, 0.44) 0%, transparent 62%), radial-gradient(ellipse 68% 76% at 84% 82%, rgba(14, 116, 144, 0.42) 0%, transparent 64%), linear-gradient(145deg, #070910 0%, #101526 56%, #070b14 100%)',
      preview: 'radial-gradient(ellipse 75% 70% at 22% 24%, #7c3aed 0%, transparent 62%), radial-gradient(ellipse 68% 76% at 84% 82%, #0e7490 0%, transparent 64%), #090d18'
    },
    {
      id: 'aurora',
      label: 'Midnight Aurora',
      css: 'radial-gradient(ellipse 70% 80% at 78% 18%, rgba(16, 185, 129, 0.36) 0%, transparent 60%), radial-gradient(ellipse 65% 72% at 18% 82%, rgba(79, 70, 229, 0.42) 0%, transparent 64%), linear-gradient(135deg, #050912 0%, #0d1629 100%)',
      preview: 'radial-gradient(ellipse 70% 80% at 78% 18%, #10b981 0%, transparent 60%), radial-gradient(ellipse 65% 72% at 18% 82%, #4f46e5 0%, transparent 64%), #070d1c'
    },
    {
      id: 'ember',
      label: 'Analog Ember',
      css: 'radial-gradient(ellipse 72% 70% at 76% 24%, rgba(234, 88, 12, 0.42) 0%, transparent 60%), radial-gradient(ellipse 60% 75% at 18% 82%, rgba(147, 51, 234, 0.36) 0%, transparent 65%), linear-gradient(145deg, #0e090c 0%, #1a1019 100%)',
      preview: 'radial-gradient(ellipse 72% 70% at 76% 24%, #ea580c 0%, transparent 60%), radial-gradient(ellipse 60% 75% at 18% 82%, #9333ea 0%, transparent 65%), #120b12'
    }
  ],
  light: [
    {
      id: 'default',
      label: 'Monarch Canvas',
      css: 'url("./images/light-bg.jpg")',
      preview: 'url("./images/light-bg.jpg") center/cover'
    },
    {
      id: 'mist',
      label: 'Morning Mist',
      css: 'radial-gradient(ellipse 75% 70% at 80% 18%, rgba(56, 189, 248, 0.42) 0%, transparent 62%), radial-gradient(ellipse 68% 72% at 15% 84%, rgba(236, 72, 153, 0.28) 0%, transparent 62%), linear-gradient(145deg, #eef6ff 0%, #e4eef7 100%)',
      preview: 'radial-gradient(ellipse 75% 70% at 80% 18%, #7dd3fc 0%, transparent 62%), radial-gradient(ellipse 68% 72% at 15% 84%, #f472b6 0%, transparent 62%), #e8f1fb'
    },
    {
      id: 'blossom',
      label: 'Silk Blossom',
      css: 'radial-gradient(ellipse 70% 72% at 22% 20%, rgba(244, 114, 182, 0.36) 0%, transparent 60%), radial-gradient(ellipse 70% 72% at 82% 84%, rgba(251, 191, 36, 0.28) 0%, transparent 62%), linear-gradient(145deg, #fff5f7 0%, #f4edf8 100%)',
      preview: 'radial-gradient(ellipse 70% 72% at 22% 20%, #f472b6 0%, transparent 60%), radial-gradient(ellipse 70% 72% at 82% 84%, #fbbf24 0%, transparent 62%), #fdf2f6'
    },
    {
      id: 'mineral',
      label: 'Mineral Glass',
      css: 'radial-gradient(ellipse 72% 72% at 78% 22%, rgba(20, 184, 166, 0.30) 0%, transparent 60%), radial-gradient(ellipse 68% 70% at 18% 80%, rgba(99, 102, 241, 0.24) 0%, transparent 62%), linear-gradient(145deg, #f3faf8 0%, #eaf0f6 100%)',
      preview: 'radial-gradient(ellipse 72% 72% at 78% 22%, #2dd4bf 0%, transparent 60%), radial-gradient(ellipse 68% 70% at 18% 80%, #818cf8 0%, transparent 62%), #eef5f6'
    }
  ]
};

export function normalizeThemeMode(value) {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_THEMES.includes(clean) ? clean : 'system';
}

export function normalizeGlassMode(value) {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_GLASS_MODES.includes(clean) ? clean : 'full';
}

export function normalizeGlassIntensity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 75;
  return Math.round(Math.min(100, Math.max(10, num)));
}

export function normalizeBgClarity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 85;
  return Math.round(Math.min(100, Math.max(25, num)));
}

export function normalizeWallpaperChoice(themeKind, value) {
  const presets = WALLPAPER_PRESETS[themeKind === 'light' ? 'light' : 'dark'];
  const clean = String(value || '').trim();
  if (clean === 'custom') return 'custom';
  if (presets.some(item => item.id === clean)) return clean;
  return 'default';
}

export function resolveWallpaperCssValue(themeKind, choice, customUrl = '') {
  const kind = themeKind === 'light' ? 'light' : 'dark';
  const normalized = normalizeWallpaperChoice(kind, choice);
  if (normalized === 'custom') {
    const safe = safeCssUrl(customUrl);
    if (safe) return `url("${safe}")`;
  }
  const presets = WALLPAPER_PRESETS[kind];
  const found = presets.find(item => item.id === normalized) || presets[0];
  return found.css;
}

export function computeGlassTokens(glassMode = 'full', intensity = 75, effectiveTheme = 'dark') {
  const mode = normalizeGlassMode(glassMode);
  const light = effectiveTheme === 'light';
  if (mode === 'subtle') {
    return {
      blurPx: 8,
      cardBlurPx: 8,
      shellBg: light ? 'rgba(248, 250, 253, 0.95)' : 'rgba(17, 15, 22, 0.94)',
      cardGlassBg: light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(22, 20, 28, 0.92)',
      glassBg: light ? 'rgba(255, 255, 255, 0.88)' : 'rgba(255, 255, 255, 0.06)',
      glassBgHover: light ? 'rgba(255, 255, 255, 0.96)' : 'rgba(255, 255, 255, 0.11)',
      glassBgElevated: light ? 'rgba(255, 255, 255, 0.96)' : 'rgba(22, 20, 28, 0.94)',
      shellBlurCss: 'blur(8px)',
      cardBlurCss: 'blur(8px)',
      glassBlurCss: 'blur(8px)',
      glassBlurSubtleCss: 'blur(6px)'
    };
  }
  const t = (normalizeGlassIntensity(intensity) - 10) / 90;
  const blurPx = Math.round(9 + t * 25);
  const cardBlurPx = Math.round(8 + t * 20);
  const subtleBlurPx = Math.round(6 + t * 10);
  const shellAlpha = light ? (0.91 - t * 0.28) : (0.90 - t * 0.34);
  const cardAlpha = light ? (0.90 - t * 0.26) : (0.88 - t * 0.32);
  const surfaceAlpha = light ? (0.72 - t * 0.28) : (0.045 + t * 0.065);
  const hoverAlpha = light ? Math.min(0.92, surfaceAlpha + 0.18) : (surfaceAlpha + 0.055);
  return {
    blurPx,
    cardBlurPx,
    shellBg: light
      ? `rgba(248, 250, 253, ${shellAlpha.toFixed(2)})`
      : `rgba(17, 15, 22, ${shellAlpha.toFixed(2)})`,
    cardGlassBg: light
      ? `rgba(255, 255, 255, ${cardAlpha.toFixed(2)})`
      : `rgba(20, 19, 28, ${cardAlpha.toFixed(2)})`,
    glassBg: light
      ? `rgba(255, 255, 255, ${surfaceAlpha.toFixed(2)})`
      : `rgba(255, 255, 255, ${surfaceAlpha.toFixed(3)})`,
    glassBgHover: light
      ? `rgba(255, 255, 255, ${hoverAlpha.toFixed(2)})`
      : `rgba(255, 255, 255, ${hoverAlpha.toFixed(3)})`,
    glassBgElevated: light
      ? `rgba(255, 255, 255, ${cardAlpha.toFixed(2)})`
      : `rgba(20, 19, 28, ${cardAlpha.toFixed(2)})`,
    shellBlurCss: `blur(${blurPx}px) saturate(145%)`,
    cardBlurCss: `blur(${cardBlurPx}px) saturate(145%)`,
    glassBlurCss: `blur(${cardBlurPx}px) saturate(145%)`,
    glassBlurSubtleCss: `blur(${subtleBlurPx}px) saturate(135%)`
  };
}

export function computeWallpaperScrim(effectiveTheme = 'dark', clarity = 85) {
  const c = (normalizeBgClarity(clarity) - 25) / 75;
  if (effectiveTheme === 'light') {
    const topA = (0.22 - c * 0.20).toFixed(2);
    const botA = (0.38 - c * 0.28).toFixed(2);
    return `linear-gradient(180deg, rgba(255, 255, 255, ${topA}) 0%, rgba(241, 245, 249, ${botA}) 100%)`;
  }
  const topA = (0.34 - c * 0.28).toFixed(2);
  const botA = (0.48 - c * 0.34).toFixed(2);
  return `linear-gradient(180deg, rgba(6, 12, 18, ${topA}) 0%, rgba(5, 8, 14, ${botA}) 100%)`;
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
