import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeThemeMode,
  resolveEffectiveTheme,
  getNextThemeMode,
  getPlaylistCoverArt,
  formatRank,
  deriveTopArtists,
  safeCssUrl,
  formatThemeLabel,
  normalizeGlassIntensity,
  normalizeBgClarity,
  normalizeWallpaperChoice,
  resolveWallpaperCssValue,
  computeGlassTokens,
  computeWallpaperScrim
} from '../theme.js';

test('normalizes theme mode and falls back to system default', () => {
  assert.equal(normalizeThemeMode('dark'), 'dark');
  assert.equal(normalizeThemeMode('LIGHT'), 'light');
  assert.equal(normalizeThemeMode('system'), 'system');
  assert.equal(normalizeThemeMode('unknown'), 'system');
});

test('resolves effective theme for dark, light, and system default', () => {
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});

test('cycles theme modes dark -> light -> system -> dark', () => {
  assert.equal(getNextThemeMode('dark'), 'light');
  assert.equal(getNextThemeMode('light'), 'system');
  assert.equal(getNextThemeMode('system'), 'dark');
});

test('returns first track artwork for playlist CD cover', () => {
  assert.equal(getPlaylistCoverArt({ tracks: [] }), '');
  assert.equal(getPlaylistCoverArt({ tracks: [{ title: 'No art', art: '' }, { title: 'Has art', art: 'https://cdn.test/a.jpg' }, { title: 'Second', art: 'https://cdn.test/b.jpg' }] }), 'https://cdn.test/a.jpg');
});

test('formats zero-padded rank numbers', () => {
  assert.equal(formatRank(0), '01');
  assert.equal(formatRank(8), '09');
  assert.equal(formatRank(11), '12');
});

test('derives top artists from real track lists sorted by frequency', () => {
  const result = deriveTopArtists([
    { artist: 'Artist B', art: '' },
    { artist: 'Artist A', art: 'https://cdn.test/a.jpg' },
    { artist: 'Artist B', art: 'https://cdn.test/b.jpg' },
    { artist: 'Artist C', art: 'https://cdn.test/c.jpg' },
    { artist: 'Unknown artist', art: '' }
  ], 3);
  assert.equal(result.length, 3);
  assert.equal(result[0].artist, 'Artist B');
  assert.equal(result[0].count, 2);
  assert.equal(result[0].art, 'https://cdn.test/b.jpg');
  assert.equal(result[1].artist, 'Artist A');
});

test('sanitizes CSS URLs and rejects javascript scheme', () => {
  assert.equal(safeCssUrl('javascript:alert(1)'), '');
  assert.equal(safeCssUrl('https://img.test/cover.jpg'), 'https://img.test/cover.jpg');
  assert.equal(safeCssUrl('./images/playlist-cd-case.jpeg'), './images/playlist-cd-case.jpeg');
});

test('formats theme labels', () => {
  assert.equal(formatThemeLabel('dark'), 'Dark');
  assert.equal(formatThemeLabel('light'), 'Light');
  assert.equal(formatThemeLabel('system'), 'Default');
});

test('clamps glass intensity and computes increasing blur levels in full mode', () => {
  assert.equal(normalizeGlassIntensity(0), 10);
  assert.equal(normalizeGlassIntensity(150), 100);
  assert.equal(normalizeGlassIntensity('bad'), 75);

  const low = computeGlassTokens('full', 20, 'dark');
  const high = computeGlassTokens('full', 95, 'dark');
  assert.ok(high.blurPx > low.blurPx);
  const subtle = computeGlassTokens('subtle', 95, 'dark');
  assert.equal(subtle.blurPx, 8);
});

test('resolves wallpaper presets and clarity scrim independently for dark and light', () => {
  assert.equal(normalizeWallpaperChoice('dark', 'obsidian'), 'obsidian');
  assert.equal(normalizeWallpaperChoice('dark', 'unknown'), 'default');
  assert.equal(normalizeWallpaperChoice('light', 'custom'), 'custom');
  assert.match(resolveWallpaperCssValue('light', 'custom', 'https://cdn.test/wall.jpg'), /cdn\.test\/wall\.jpg/);
  assert.equal(resolveWallpaperCssValue('dark', 'custom', 'javascript:alert(1)'), 'url("./images/dark-bg.jpg")');
  assert.equal(normalizeBgClarity(120), 100);
  assert.equal(normalizeBgClarity(5), 25);
  assert.match(computeWallpaperScrim('dark', 90), /linear-gradient/);
});
