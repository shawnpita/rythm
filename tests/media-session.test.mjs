import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferArtworkMimeType,
  normalizeArtworkUrl,
  buildMediaArtwork,
  buildMediaMetadataInit,
  computePositionState,
  registerMediaSessionHandlers,
  clearMediaSessionHandlers,
  updateMediaSessionState
} from '../media-session.js';

test('inferArtworkMimeType detects data URLs and common extensions', () => {
  assert.equal(inferArtworkMimeType('data:image/jpeg;base64,abc'), 'image/jpeg');
  assert.equal(inferArtworkMimeType('https://cdn.example.com/cover.PNG?size=500'), 'image/png');
  assert.equal(inferArtworkMimeType('./images/art.webp#hash'), 'image/webp');
  assert.equal(inferArtworkMimeType('https://cdn.example.com/cover-no-ext'), '');
  assert.equal(inferArtworkMimeType(''), '');
});

test('normalizeArtworkUrl resolves relative, protocol-relative, and absolute URLs', () => {
  const base = 'https://rythm.example.com/app/index.html';
  assert.equal(normalizeArtworkUrl('./rythm-icon-192.png', base), 'https://rythm.example.com/app/rythm-icon-192.png');
  assert.equal(normalizeArtworkUrl('//img.example.com/a.jpg', base), 'https://img.example.com/a.jpg');
  assert.equal(normalizeArtworkUrl('blob:https://rythm.example.com/123', base), 'blob:https://rythm.example.com/123');
  assert.equal(normalizeArtworkUrl('data:image/png;base64,123', base), 'data:image/png;base64,123');
  assert.equal(normalizeArtworkUrl('', base), '');
});

test('buildMediaArtwork includes mime type when inferable and omits otherwise', () => {
  const base = 'https://rythm.example.com/';
  assert.deepEqual(buildMediaArtwork('./cover.jpg', base), [{ src: 'https://rythm.example.com/cover.jpg', type: 'image/jpeg' }]);
  assert.deepEqual(buildMediaArtwork('https://img.example.com/artwork', base), [{ src: 'https://img.example.com/artwork' }]);
  assert.deepEqual(buildMediaArtwork('', base), []);
});

test('buildMediaMetadataInit formats track metadata and live album fallback', () => {
  const init = buildMediaMetadataInit({ title: 'Midnight Tape', artist: 'DJ Nova', art: './tape.webp' }, 'https://rythm.app/');
  assert.deepEqual(init, {
    title: 'Midnight Tape',
    artist: 'DJ Nova',
    album: '',
    artwork: [{ src: 'https://rythm.app/tape.webp', type: 'image/webp' }]
  });
  const liveInit = buildMediaMetadataInit({ title: 'Capital FM', live: true }, 'https://rythm.app/');
  assert.equal(liveInit.album, 'Live Radio');
  assert.equal(liveInit.artist, 'Unknown artist');
  assert.equal(buildMediaMetadataInit(null), null);
});

test('computePositionState clamps position and excludes live or invalid durations', () => {
  assert.deepEqual(
    computePositionState({ duration: 180, currentTime: 42.5, playbackRate: 1.25 }),
    { duration: 180, position: 42.5, playbackRate: 1.25 }
  );
  assert.deepEqual(
    computePositionState({ duration: 100, currentTime: 140, playbackRate: 0 }),
    { duration: 100, position: 100, playbackRate: 1 }
  );
  assert.deepEqual(
    computePositionState({ duration: 100, currentTime: -5 }),
    { duration: 100, position: 0, playbackRate: 1 }
  );
  assert.equal(computePositionState({ duration: 180, currentTime: 10, live: true }), null);
  assert.equal(computePositionState({ duration: 0, currentTime: 10 }), null);
  assert.equal(computePositionState({ duration: Number.POSITIVE_INFINITY, currentTime: 10 }), null);
});

test('registerMediaSessionHandlers registers supported actions and skips throwing ones', () => {
  const calls = [];
  const ms = {
    setActionHandler(action) {
      if (action === 'stop') throw new TypeError('unsupported');
      calls.push(action);
    }
  };
  const noop = () => {};
  const registered = registerMediaSessionHandlers(ms, {
    play: noop,
    pause: noop,
    previoustrack: noop,
    nexttrack: noop,
    seekbackward: noop,
    seekforward: noop,
    seekto: noop,
    stop: noop
  });
  assert.ok(!registered.includes('stop'));
  assert.deepEqual(registered, ['play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto']);
  assert.equal(calls.length, 7);
});

test('updateMediaSessionState updates metadata, playbackState, and position state', () => {
  class FakeMeta {
    constructor(init) {
      Object.assign(this, init);
    }
  }
  let lastPos = null;
  let clearedPos = false;
  const ms = {
    metadata: null,
    playbackState: 'none',
    setPositionState(state) {
      if (state === undefined) clearedPos = true;
      else lastPos = state;
    }
  };

  const res = updateMediaSessionState(ms, {
    track: { title: 'Glow', artist: 'Kofi', album: 'Night', art: 'https://cdn.example.com/g.png' },
    baseHref: 'https://rythm.app/',
    playbackState: 'playing',
    duration: 210,
    currentTime: 30,
    playbackRate: 1,
    MediaMetadataCtor: FakeMeta
  });

  assert.deepEqual(res, { metadataUpdated: true, playbackStateUpdated: true, positionUpdated: true });
  assert.equal(ms.metadata.title, 'Glow');
  assert.equal(ms.playbackState, 'playing');
  assert.deepEqual(lastPos, { duration: 210, position: 30, playbackRate: 1 });

  updateMediaSessionState(ms, {
    track: { title: 'Radio', artist: 'Live', live: true },
    playbackState: 'playing',
    duration: Infinity,
    currentTime: 10,
    live: true,
    updateMetadata: false,
    MediaMetadataCtor: FakeMeta
  });
  assert.equal(clearedPos, true);
});

test('clearMediaSessionHandlers explicitly clears seekbackward and seekforward', () => {
  const calls = [];
  const ms = {
    setActionHandler(action, fn) {
      calls.push([action, fn]);
    }
  };
  const cleared = clearMediaSessionHandlers(ms);
  assert.deepEqual(cleared, ['seekbackward', 'seekforward']);
  assert.deepEqual(calls, [['seekbackward', null], ['seekforward', null]]);
});
