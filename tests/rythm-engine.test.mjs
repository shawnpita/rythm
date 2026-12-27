import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordTrackPlay,
  computePersonalizedTopTen,
  computePersonalizedTopArtists,
  inferTrackGenre,
  summarizeQueueGenres,
  synchronizeQueueOrder,
  normalizeCrossfadeSeconds,
  normalizeUpdateMode
} from '../rythm-engine.js';
import { getPlaylistCoverArt } from '../theme.js';

test('custom playlist cover overrides first track artwork when set', () => {
  assert.equal(
    getPlaylistCoverArt({ customArt: 'data:image/jpeg;base64,abc', tracks: [{ art: 'https://cdn.test/a.jpg' }] }),
    'data:image/jpeg;base64,abc'
  );
  assert.equal(
    getPlaylistCoverArt({ customArt: '', tracks: [{ art: 'https://cdn.test/a.jpg' }] }),
    'https://cdn.test/a.jpg'
  );
});

test('calibrates Top 10 and Top Artists including over-listened local songs', () => {
  let stats = {};
  for (let i = 0; i < 6; i++) stats = recordTrackPlay(stats, 'local:castlebeat', 1000 + i);
  const live = Array.from({ length: 10 }, (_, idx) => ({
    id: `audius:${idx}`,
    source: 'audius',
    title: `Chart ${idx}`,
    artist: `Stream Artist ${idx}`,
    art: ''
  }));
  const local = [{ id: 'local:castlebeat', source: 'local', title: 'I Follow', artist: 'Castlebeat', art: '' }];
  const top10 = computePersonalizedTopTen(live, local, [], stats, 10);
  assert.equal(top10[0].track.id, 'local:castlebeat');
  assert.equal(top10[0].plays, 6);
  const artists = computePersonalizedTopArtists([...live, ...local], stats, 5);
  assert.equal(artists[0].artist, 'Castlebeat');
  assert.equal(artists[0].hasLocal, true);
});

test('summarizes queue genres and orders tracks with Rythm Flow', () => {
  const tracks = [
    { id: '1', title: 'Midnight Slow Rain', artist: 'A', duration: 210 },
    { id: '2', title: 'Club Bass Remix', artist: 'B', duration: 190 },
    { id: '3', title: 'House Bootleg Party', artist: 'C', duration: 185 },
    { id: '4', title: 'Gentle Ambient Flow', artist: 'D', duration: 220 }
  ];
  assert.equal(inferTrackGenre(tracks[1]), 'Electronic');
  const summary = summarizeQueueGenres(tracks);
  assert.ok(summary.some(s => s.genre === 'Electronic' && s.count === 2));
  const ordered = synchronizeQueueOrder(tracks, { preferredGenre: 'Electronic', keepTrackId: '1' });
  assert.equal(ordered[0].id, '1');
  assert.equal(inferTrackGenre(ordered[1]), 'Electronic');
  assert.equal(inferTrackGenre(ordered[2]), 'Electronic');
});

test('normalizes mix & blend crossfade seconds and update mode', () => {
  assert.equal(normalizeCrossfadeSeconds(0), 2);
  assert.equal(normalizeCrossfadeSeconds(25), 15);
  assert.equal(normalizeCrossfadeSeconds('bad'), 6);
  assert.equal(normalizeUpdateMode('manual'), 'manual');
  assert.equal(normalizeUpdateMode('auto'), 'auto');
  assert.equal(normalizeUpdateMode('anything'), 'auto');
});
