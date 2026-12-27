import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRichShellPalette
} from '../cassette-3d.js';

test('computeRichShellPalette preserves crisp warm-white front label paper and vibrant saturated shell', () => {
  const palette = computeRichShellPalette('#d946ef');
  assert.equal(palette.paper, '#f8f5ef');
  assert.equal(palette.ink, '#191b22');
  assert.match(palette.plastic, /^#[0-9a-f]{6}$/i);
  assert.match(palette.accent, /^#[0-9a-f]{6}$/i);
  assert.match(palette.accent2, /^#[0-9a-f]{6}$/i);

  const paleInput = computeRichShellPalette('#c7b8d8');
  assert.equal(paleInput.paper, '#f8f5ef');
  assert.notEqual(paleInput.accent, '#c7b8d8');
});
