import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamResolver } from '../streaming/stream-resolver.js';

test('resolves a verified full-track candidate and includes previews alongside full results', async () => {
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
  assert.equal(result.previews.length, 1);
  assert.equal(result.previews[0].isPreview, true);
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


test('keeps playable remixes and covers in a separate alternate-version collection', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Moonlight', artist: 'Castlebeat', durationMs: 210000, isrcs: [] }),
    providers: [{
      id: 'audius',
      priority: 1,
      search: async () => [
        {
          providerId: 'audius',
          streamUrl: 'https://audio.test/moonlight.mp3',
          title: 'Moonlight',
          artist: 'Castlebeat',
          durationMs: 210000,
          track: { id: 'original', title: 'Moonlight', artist: 'Castlebeat', url: 'https://audio.test/moonlight.mp3' }
        },
        {
          providerId: 'audius',
          streamUrl: 'https://audio.test/moonlight-slowed.mp3',
          title: 'Moonlight (Slowed + Reverb)',
          artist: 'Castlebeat',
          durationMs: 235000,
          track: { id: 'slowed', title: 'Moonlight (Slowed + Reverb)', artist: 'Castlebeat', url: 'https://audio.test/moonlight-slowed.mp3' }
        }
      ]
    }]
  });
  const result = await resolver.search({ rawQuery: 'Moonlight by Castlebeat', title: 'Moonlight', artist: 'Castlebeat' });
  assert.equal(result.tracks.length, 1);
  assert.equal(result.variants.length, 1);
  assert.equal(result.variants[0].versionType, 'Slowed / reverb');
  assert.equal(result.variants[0].url, 'https://audio.test/moonlight-slowed.mp3');
});

test('does not wait for a slow identity lookup before searching providers', async () => {
  let providerStarted = false;
  const resolver = new StreamResolver({
    identityTimeoutMs: 10,
    providerTimeoutMs: 200,
    identityLookup: () => new Promise(() => {}),
    providers: [{
      id: 'fast',
      priority: 1,
      search: async () => {
        providerStarted = true;
        return [{
          providerId: 'fast',
          streamUrl: 'https://audio.test/song.mp3',
          title: 'Song',
          artist: 'Artist',
          durationMs: 180000
        }];
      }
    }]
  });
  const startedAt = Date.now();
  const result = await resolver.search('Song by Artist');
  assert.equal(providerStarted, true);
  assert.equal(result.tracks.length, 1);
  assert.ok(Date.now() - startedAt < 150);
});

test('caches repeated searches and avoids duplicate provider requests', async () => {
  let calls = 0;
  const resolver = new StreamResolver({
    providers: [{
      id: 'fast',
      priority: 1,
      search: async () => {
        calls++;
        return [{
          providerId: 'fast',
          streamUrl: 'https://audio.test/song.mp3',
          title: 'Song',
          artist: 'Artist',
          durationMs: 180000
        }];
      }
    }]
  });
  await resolver.search('Song by Artist');
  await resolver.search('Song by Artist');
  assert.equal(calls, 1);
});


test('requests previews even when a playable alternate version exists', async () => {
  let previewCalls = 0;
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Song', artist: 'Artist', durationMs: 180000, isrcs: [] }),
    providers: [{
      id: 'audius',
      priority: 1,
      search: async () => [{
        providerId: 'audius',
        streamUrl: 'https://audio.test/song-slowed.mp3',
        title: 'Song (Slowed)',
        artist: 'Artist',
        durationMs: 200000,
        track: { id: 'slowed', title: 'Song (Slowed)', artist: 'Artist', durationMs: 200000, url: 'https://audio.test/song-slowed.mp3' }
      }]
    }],
    previewProvider: {
      search: async () => {
        previewCalls++;
        return [];
      }
    }
  });
  const result = await resolver.search('Song by Artist');
  assert.equal(result.variants.length, 1);
  assert.equal(result.variants[0].url, 'https://audio.test/song-slowed.mp3');
  assert.equal(previewCalls, 1);
});

test('rejects embed-only and video-only candidates from native playback results', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Moonlight', artist: 'Castlebeat', durationMs: 239000, isrcs: [] }),
    providers: [{
      id: 'legacy-platform',
      priority: 1,
      search: async () => [
        {
          providerId: 'legacy-platform',
          title: 'Moonlight',
          artist: 'Castlebeat',
          embedUrl: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F123',
          track: { title: 'Moonlight', artist: 'Castlebeat' }
        },
        {
          providerId: 'legacy-platform',
          title: 'Moonlight',
          artist: 'Castlebeat',
          youtubeVideoId: 'abcdefghijk',
          track: { title: 'Moonlight', artist: 'Castlebeat', youtubeVideoId: 'abcdefghijk' }
        }
      ]
    }]
  });
  const result = await resolver.search({ rawQuery: 'Moonlight by Castlebeat', title: 'Moonlight', artist: 'Castlebeat' });
  assert.equal(result.tracks.length, 0);
  assert.equal(result.variants.length, 0);
  assert.equal(result.previews.length, 0);
});

test('retries direct-stream providers with canonical metadata after a plain-text search', async () => {
  let calls = 0;
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Moonlight', artist: 'Castlebeat', durationMs: 239000, isrcs: [] }),
    providers: [{
      id: 'audius',
      priority: 0,
      search: async (query, identity) => {
        calls++;
        if (!identity.artist) return [];
        return [{
          providerId: 'audius',
          title: 'Moonlight',
          artist: 'Castlebeat',
          streamUrl: 'https://audio.test/moonlight.mp3',
          durationMs: 239000,
          track: { title: 'Moonlight', artist: 'Castlebeat', url: 'https://audio.test/moonlight.mp3' }
        }];
      }
    }]
  });
  const result = await resolver.search('Moonlight Castlebeat');
  assert.equal(calls, 2);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].source, 'audius');
  assert.equal(result.tracks[0].url, 'https://audio.test/moonlight.mp3');
});


test('preserves SoundCloud AAC HLS playback metadata and session-only attribution', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({
      title: 'Moonlight',
      artist: 'Castlebeat',
      durationMs: 239000,
      isrcs: []
    }),
    providers: [{
      id: 'soundcloud',
      priority: 5,
      search: async () => [{
        providerId: 'soundcloud',
        title: 'Moonlight',
        artist: 'Castlebeat',
        streamUrl: 'https://playback.media-streaming.soundcloud.cloud/track/aac_160k/playlist.m3u8',
        durationMs: 239000,
        isHls: true,
        isEphemeral: true,
        providerLogo: 'https://developers.soundcloud.com/assets/logo_big_white.png',
        attribution: 'Creator: CASTLEBEAT · Source: SoundCloud',
        pageUrl: 'https://soundcloud.com/castlebeat/moonlight',
        track: {
          id: 'soundcloud:tracks:123',
          title: 'Moonlight',
          artist: 'Castlebeat',
          url: 'https://playback.media-streaming.soundcloud.cloud/track/aac_160k/playlist.m3u8',
          durationMs: 239000,
          isHls: true,
          isEphemeral: true,
          uploader: 'CASTLEBEAT',
          providerLogo: 'https://developers.soundcloud.com/assets/logo_big_white.png',
          attribution: 'Creator: CASTLEBEAT · Source: SoundCloud',
          page: 'https://soundcloud.com/castlebeat/moonlight'
        }
      }]
    }]
  });
  const result = await resolver.search({
    rawQuery: 'Moonlight by Castlebeat',
    title: 'Moonlight',
    artist: 'Castlebeat'
  });
  assert.equal(result.tracks.length, 1);
  const track = result.tracks[0];
  assert.equal(track.source, 'soundcloud');
  assert.equal(track.isHls, true);
  assert.equal(track.isEphemeral, true);
  assert.equal(track.uploader, 'CASTLEBEAT');
  assert.match(track.url, /playlist\.m3u8/);
  assert.equal(track.streamCandidates[0].isHls, true);
  assert.equal(track.streamCandidates[0].isEphemeral, true);
});
