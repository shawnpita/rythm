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


test('keeps remixes and covers in a separate alternate-version collection', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Moonlight', artist: 'Castlebeat', durationMs: 210000, isrcs: [] }),
    providers: [{
      id: 'youtube',
      priority: 1,
      search: async () => [
        {
          providerId: 'youtube',
          youtubeVideoId: 'abcdefghijk',
          title: 'Moonlight',
          artist: 'Castlebeat',
          durationMs: 210000,
          track: { youtubeVideoId: 'abcdefghijk', title: 'Moonlight', artist: 'Castlebeat', durationMs: 210000 }
        },
        {
          providerId: 'youtube',
          youtubeVideoId: 'lmnopqrstuv',
          title: 'Moonlight (Slowed + Reverb)',
          artist: 'Castlebeat',
          durationMs: 235000,
          track: { youtubeVideoId: 'lmnopqrstuv', title: 'Moonlight (Slowed + Reverb)', artist: 'Castlebeat', durationMs: 235000 }
        }
      ]
    }]
  });
  const result = await resolver.search({ rawQuery: 'Moonlight by Castlebeat', title: 'Moonlight', artist: 'Castlebeat' });
  assert.equal(result.tracks.length, 1);
  assert.equal(result.variants.length, 1);
  assert.equal(result.variants[0].versionType, 'Slowed / reverb');
  assert.equal(result.variants[0].youtubeVideoId, 'lmnopqrstuv');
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


test('does not make an unnecessary preview request when alternate full versions exist', async () => {
  let previewCalls = 0;
  const resolver = new StreamResolver({
    identityLookup: async () => ({ title: 'Song', artist: 'Artist', durationMs: 180000, isrcs: [] }),
    providers: [{
      id: 'youtube',
      priority: 1,
      search: async () => [{
        providerId: 'youtube',
        youtubeVideoId: 'abcdefghijk',
        title: 'Song (Slowed)',
        artist: 'Artist',
        durationMs: 200000,
        track: { youtubeVideoId: 'abcdefghijk', title: 'Song (Slowed)', artist: 'Artist', durationMs: 200000 }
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
  assert.equal(previewCalls, 0);
});


test('accepts a SoundCloud oEmbed candidate as a full in-app result', async () => {
  const resolver = new StreamResolver({
    identityLookup: async () => ({
      title: 'Moonlight',
      artist: 'Castlebeat',
      durationMs: 239000,
      isrcs: []
    }),
    providers: [{
      id: 'soundcloud',
      priority: 1,
      search: async () => [{
        providerId: 'soundcloud',
        title: 'Moonlight',
        artist: 'CASTLEBEAT',
        embedUrl: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F123',
        embedProvider: 'SoundCloud',
        embedHeight: 450,
        track: {
          id: 'soundcloud:https://soundcloud.com/castlebeat/moonlight',
          title: 'Moonlight',
          artist: 'CASTLEBEAT',
          embedUrl: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F123',
          embedProvider: 'SoundCloud',
          embedHeight: 450,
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
  assert.equal(result.tracks[0].source, 'soundcloud');
  assert.equal(result.tracks[0].embedProvider, 'SoundCloud');
  assert.equal(result.tracks[0].embedHeight, 450);
  assert.match(result.tracks[0].embedUrl, /w\.soundcloud\.com\/player/);
});

test('accepts a strongly matched official YouTube result with a different video runtime as an alternate', async () => {
  const { scorePlatformAlternative } = await import('../streaming/matching.js');
  const match = scorePlatformAlternative(
    { title: 'Moonlight', artist: 'Castlebeat' },
    {
      title: 'CASTLEBEAT - Moonlight (Official Video)',
      artist: 'Spirit Goth',
      youtubeVideoId: 'abcdefghijk'
    }
  );
  assert.equal(match.accepted, true);
  assert.equal(match.version.label, 'YouTube version');
});

test('rejects a YouTube video with the same title but unrelated artist', async () => {
  const { scorePlatformAlternative } = await import('../streaming/matching.js');
  const match = scorePlatformAlternative(
    { title: 'Moonlight', artist: 'Castlebeat' },
    { title: 'Moonlight', artist: 'Unrelated Channel', youtubeVideoId: 'abcdefghijk' }
  );
  assert.equal(match.accepted, false);
});


test('retries SoundCloud with the canonical artist when the user typed plain text', async () => {
  let calls = 0;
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
      search: async (query, identity) => {
        calls++;
        if (!identity.artist) return [];
        return [{
          providerId: 'soundcloud',
          title: 'Moonlight',
          artist: 'CASTLEBEAT',
          embedUrl: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F123',
          embedProvider: 'SoundCloud',
          track: {
            title: 'Moonlight',
            artist: 'CASTLEBEAT',
            embedUrl: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F123',
            embedProvider: 'SoundCloud'
          }
        }];
      }
    }]
  });
  const result = await resolver.search('Moonlight Castlebeat');
  assert.equal(calls, 2);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].source, 'soundcloud');
});
