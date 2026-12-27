import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSupportedAudioFile,
  inferAudioMimeType,
  cleanTrackTitle,
  extractArtistCandidates,
  buildLyricsSearchQueries,
  scoreLyricsCandidate,
  parseLrc,
  estimateLineTimings,
  findActiveLyricIndex,
  buildLyricsLines
} from '../lyrics.js';

test('supports iPhone audio files even when MIME type is empty or octet-stream', () => {
  assert.equal(isSupportedAudioFile({ name: 'song.m4a', type: '' }), true);
  assert.equal(isSupportedAudioFile({ name: 'track.FLAC', type: 'application/octet-stream' }), true);
  assert.equal(isSupportedAudioFile({ name: 'voice.caf', type: '' }), true);
  assert.equal(isSupportedAudioFile({ name: 'clip.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isSupportedAudioFile({ name: 'notes.pdf', type: 'application/pdf' }), false);
  assert.equal(inferAudioMimeType({ name: 'song.m4a', type: '' }), 'audio/mp4');
  assert.equal(inferAudioMimeType({ name: 'song.flac', type: 'application/octet-stream' }), 'audio/flac');
});

test('cleans track titles and extracts collab artist candidates', () => {
  assert.equal(cleanTrackTitle('Starboy (feat. Daft Punk) [Official Video].mp3'), 'Starboy');
  assert.equal(cleanTrackTitle('Midnight_City - Remastered 2021'), 'Midnight City');
  const artists = extractArtistCandidates('The Weeknd feat. Daft Punk & Future', 'Song (ft. Kendrick Lamar)');
  assert.ok(artists.includes('The Weeknd'));
  assert.ok(artists.includes('Daft Punk'));
  assert.ok(artists.includes('Future'));
  assert.ok(artists.includes('Kendrick Lamar'));
});

test('builds lyrics queries for local files with Artist - Title filenames', () => {
  const result = buildLyricsSearchQueries({
    title: 'Burna Boy - Last Last (Official Audio).mp3',
    artist: 'Local file',
    duration: 172
  });
  assert.equal(result.primaryArtist, 'Burna Boy');
  assert.equal(result.cleanedTitle, 'Last Last');
  assert.ok(result.queries.some(q => q.kind === 'exact' && q.artistName === 'Burna Boy' && q.trackName === 'Last Last'));
});

test('prefers synced LRC candidate matching artist, title, and duration', () => {
  const synced = {
    trackName: 'Blinding Lights',
    artistName: 'The Weeknd',
    duration: 200,
    syncedLyrics: '[00:10.00]I been tryna call\n[00:14.50]I been on my own',
    plainLyrics: 'I been tryna call'
  };
  const plainWrong = {
    trackName: 'Blinding Lights (Cover)',
    artistName: 'Random Singer',
    duration: 140,
    syncedLyrics: '',
    plainLyrics: 'I been tryna call'
  };
  const query = { title: 'Blinding Lights', artist: 'The Weeknd', duration: 201 };
  assert.ok(scoreLyricsCandidate(synced, query) > scoreLyricsCandidate(plainWrong, query));
});

test('parses LRC timestamps including offset and multi-tag lines', () => {
  const lines = parseLrc('[offset:500]\n[00:05.00]First line\n[00:10.25][00:40.00]Chorus line\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0].text, 'First line');
  assert.equal(lines[0].time, 4.5);
  assert.equal(lines[1].text, 'Chorus line');
  assert.equal(lines[2].time, 39.5);
});

test('estimates timings for plain lyrics and finds active line accurately', () => {
  const plain = 'Line one\nLine two longer text\n\nChorus line one\nChorus line two';
  const timed = estimateLineTimings(plain, 120);
  assert.equal(timed.length, 4);
  assert.ok(timed[0].time > 0);
  assert.ok(timed[3].time > timed[0].time);
  assert.ok(timed[3].time < 120);
  assert.equal(findActiveLyricIndex(timed, 0), -1);
  assert.equal(findActiveLyricIndex(timed, timed[2].time + 0.1), 2);
  const built = buildLyricsLines({ plainLyrics: plain }, 120);
  assert.equal(built.isSynced, false);
  assert.equal(built.isEstimated, true);
});
