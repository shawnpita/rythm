import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMusicText, scoreCandidate, compareCandidates } from '../streaming/matching.js';

test('normalizes diacritics, punctuation and remaster labels', () => {
  assert.equal(normalizeMusicText('Beyoncé — Halo (2019 Remastered)'), 'beyonce halo');
});
test('normalizes featured artist markers', () => {
  assert.equal(normalizeMusicText('Song feat. Guest Artist'), 'song guest artist');
});
test('accepts a full track within three seconds', () => {
  const match = scoreCandidate(
    { title: 'Dreams', artist: 'Fleetwood Mac', durationMs: 257000 },
    { title: 'Dreams', artist: 'Fleetwood Mac', durationMs: 259900, streamUrl: 'https://audio.test/full.mp3' }
  );
  assert.equal(match.accepted, true);
  assert.equal(match.durationMatch, true);
});
test('rejects a duration mismatch just outside tolerance', () => {
  const match = scoreCandidate(
    { title: 'Dreams', artist: 'Fleetwood Mac', durationMs: 257000 },
    { title: 'Dreams', artist: 'Fleetwood Mac', durationMs: 260100, streamUrl: 'https://audio.test/full.mp3' }
  );
  assert.equal(match.accepted, false);
  assert.equal(match.rejectionReason, 'duration-outside-tolerance');
});
test('rejects wrong artist even when title is exact', () => {
  const match = scoreCandidate(
    { title: 'Creep', artist: 'Radiohead', durationMs: 238000 },
    { title: 'Creep', artist: 'Scala & Kolacny Brothers', durationMs: 238000, streamUrl: 'https://audio.test/full.mp3' }
  );
  assert.equal(match.accepted, false);
  assert.equal(match.rejectionReason, 'artist-mismatch');
});
test('rejects a short full-track candidate', () => {
  const match = scoreCandidate(
    { title: 'A Song', artist: 'An Artist', durationMs: 180000 },
    { title: 'A Song', artist: 'An Artist', durationMs: 29999, streamUrl: 'https://audio.test/clip.mp3' }
  );
  assert.equal(match.accepted, false);
  assert.equal(match.rejectionReason, 'full-track-too-short');
});
test('allows explicit preview fallback only as a preview', () => {
  const match = scoreCandidate(
    { title: 'Hello', artist: 'Adele', durationMs: 295000 },
    { title: 'Hello', artist: 'Adele', durationMs: 30000, streamUrl: 'https://audio.test/preview.m4a', isPreview: true }
  );
  assert.equal(match.accepted, true);
  assert.equal(match.isPreview, true);
});
test('prefers ISRC identity before source priority', () => {
  const best = [
    { providerId: 'jamendo', providerPriority: 1, quality: 320, match: { accepted: true, isrcMatch: false, durationMatch: true, score: .9 } },
    { providerId: 'audius', providerPriority: 0, quality: 128, match: { accepted: true, isrcMatch: true, durationMatch: false, score: 1 } }
  ].sort(compareCandidates);
  assert.equal(best[0].providerId, 'audius');
});

test('accepts exact title searches when the user did not provide an artist', () => {
  const match = scoreCandidate(
    { title: 'Dreams', artist: '', durationMs: 0 },
    { title: 'Dreams', artist: 'Fleetwood Mac', durationMs: 257000, streamUrl: 'https://audio.test/dreams.mp3' }
  );
  assert.equal(match.accepted, true);
  assert.equal(match.titleScore, 1);
});
