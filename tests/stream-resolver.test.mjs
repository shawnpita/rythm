import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamResolver } from '../streaming/stream-resolver.js';

test('resolves a verified full-track candidate and keeps preview fallback separate', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({ mbid: 'mbid-1', title: 'Song', artist: 'Artist', durationMs: 180000, isrcs: [] }),
    providers: [
      { id: 'audius', priority: 0, search: async () => [{ providerId: 'audius', streamUrl: 'https://audio.test/song.mp3', durationMs: 181000, track: { id: 'a1', title: 'Song', artist: 'Artist', url: 'https://audio.test/song.mp3' } }] }
    ],
    previewProvider: { search: async () => [{ providerId: 'itunes-preview', streamUrl: 'https://audio.test/preview.m4a', durationMs: 30000, isPreview: true, track: { title: 'Song', artist: 'Artist' } }] }
  });
  const result = await resolver.search('Song Artist');
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].isPreview, false);
  assert.equal(result.tracks[0].streamCandidates[0].streamUrl, 'https://audio.test/song.mp3');
  assert.equal(result.previews.length, 0);
});

test('uses explicit preview only when no full source passes', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Song', artist: 'Artist', durationMs: 180000, isrcs: [] }),
    providers: [],
    previewProvider: { search: async () => [{ providerId: 'itunes-preview', streamUrl: 'https://audio.test/preview.m4a', durationMs: 30000, isPreview: true, track: { title: 'Song', artist: 'Artist' } }] }
  });
  const result = await resolver.search('Song Artist');
  assert.equal(result.tracks.length, 0);
  assert.equal(result.previews.length, 1);
  assert.equal(result.previews[0].isPreview, true);
});
