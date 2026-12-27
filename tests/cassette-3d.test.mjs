import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReelRadii,
  formatCassetteDuration,
  computeCassetteTilt,
  computeCassetteFraming
} from '../cassette-3d.js';

test('computeReelRadii transfers tape area from left supply spool to right take-up spool', () => {
  const start = computeReelRadii(0);
  const mid = computeReelRadii(0.5);
  const end = computeReelRadii(1);

  assert.ok(start.left > start.right);
  assert.ok(Math.abs(mid.left - mid.right) < 1e-6);
  assert.ok(end.right > end.left);
  assert.equal(computeReelRadii(-2).left, start.left);
  assert.equal(computeReelRadii(5).right, end.right);
});

test('formatCassetteDuration formats live, valid durations, and fallback label', () => {
  assert.equal(formatCassetteDuration(120, true), 'LIVE');
  assert.equal(formatCassetteDuration(195, false), '3:15');
  assert.equal(formatCassetteDuration(62, false), '1:02');
  assert.equal(formatCassetteDuration(0, false), 'C-90');
  assert.equal(formatCassetteDuration(NaN, false), 'C-90');
});

test('computeCassetteTilt clamps pointer offsets and respects reducedMotion', () => {
  const normal = computeCassetteTilt({ pointerX: 2, pointerY: -2, time: 1.5, playing: true, reducedMotion: false });
  assert.ok(Number.isFinite(normal.rotX) && Number.isFinite(normal.rotY));
  assert.ok(normal.rotY > 0.1);
  assert.ok(normal.rotX < 0.05);

  const reduced = computeCassetteTilt({ pointerX: 0, pointerY: 0, time: 3, playing: true, reducedMotion: true });
  assert.equal(reduced.posY, 0);
  assert.equal(reduced.rotY, -0.16);
  assert.equal(reduced.rotX, 0.15);
});

test('computeCassetteFraming keeps cassette bounding box inside narrow desktop and mobile viewports', () => {
  const desktopNarrowCol = computeCassetteFraming(420, 740, 1440);
  assert.equal(desktopNarrowCol.desktopView, true);
  assert.ok(desktopNarrowCol.distance >= 25.5);
  const visW = 2 * desktopNarrowCol.distance * Math.tan((desktopNarrowCol.fov * Math.PI) / 360) * desktopNarrowCol.aspect;
  assert.ok(visW >= 13.5, `expected visible width >= 13.5, got ${visW}`);

  const mobilePortrait = computeCassetteFraming(358, 340, 390);
  assert.equal(mobilePortrait.desktopView, false);
  const visH = 2 * mobilePortrait.distance * Math.tan((mobilePortrait.fov * Math.PI) / 360);
  assert.ok(visH >= 18.5, `expected visible height >= 18.5, got ${visH}`);
});
