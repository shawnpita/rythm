const EXTENSION_MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

export function inferArtworkMimeType(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:')) {
    const match = /^data:([^;,]+)/i.exec(trimmed);
    return match ? match[1].toLowerCase() : '';
  }
  const cleanPath = trimmed.split(/[?#]/, 1)[0].toLowerCase();
  const dotIdx = cleanPath.lastIndexOf('.');
  if (dotIdx < 0) return '';
  const ext = cleanPath.slice(dotIdx);
  return EXTENSION_MIME_MAP[ext] || '';
}

export function normalizeArtworkUrl(rawUrl, baseHref = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^(data:|blob:|https?:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) {
    const protocol = baseHref && baseHref.startsWith('http:') ? 'http:' : 'https:';
    return `${protocol}${trimmed}`;
  }
  if (!baseHref) return trimmed;
  try {
    return new URL(trimmed, baseHref).href;
  } catch {
    return trimmed;
  }
}

export function buildMediaArtwork(artUrl, baseHref = '') {
  const src = normalizeArtworkUrl(artUrl, baseHref);
  if (!src) return [];
  const type = inferArtworkMimeType(src);
  if (type) return [{ src, type }];
  return [{ src }];
}

export function buildMediaMetadataInit(track, baseHref = '') {
  if (!track || typeof track !== 'object') return null;
  const title = String(track.title || '').trim() || 'Unknown title';
  const artist = String(track.artist || '').trim() || 'Unknown artist';
  const album = String(track.album || (track.live ? 'Live Radio' : '')).trim();
  const artwork = buildMediaArtwork(track.art || track.artwork || '', baseHref);
  return { title, artist, album, artwork };
}

export function computePositionState({ duration, currentTime, playbackRate = 1, live = false } = {}) {
  if (live) return null;
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) return null;
  const posRaw = Number(currentTime);
  const position = Number.isFinite(posRaw) ? Math.max(0, Math.min(dur, posRaw)) : 0;
  const rateRaw = Number(playbackRate);
  const rate = Number.isFinite(rateRaw) && rateRaw > 0 ? rateRaw : 1;
  return { duration: dur, position, playbackRate: rate };
}

export const QUEUE_MEDIA_SESSION_ACTIONS = [
  'play',
  'pause',
  'previoustrack',
  'nexttrack',
  'seekto',
  'stop'
];

export const MEDIA_SESSION_ACTIONS = [
  'play',
  'pause',
  'previoustrack',
  'nexttrack',
  'seekbackward',
  'seekforward',
  'seekto',
  'stop'
];

export function clearMediaSessionHandlers(mediaSession, actions = ['seekbackward', 'seekforward']) {
  const cleared = [];
  if (!mediaSession || typeof mediaSession.setActionHandler !== 'function') return cleared;
  for (const action of actions) {
    try {
      mediaSession.setActionHandler(action, null);
      cleared.push(action);
    } catch {
      // Unsupported or read-only action; ignore.
    }
  }
  return cleared;
}

export function registerMediaSessionHandlers(mediaSession, handlers = {}) {
  const registered = [];
  if (!mediaSession || typeof mediaSession.setActionHandler !== 'function') return registered;
  for (const action of MEDIA_SESSION_ACTIONS) {
    const fn = handlers[action];
    if (typeof fn !== 'function') continue;
    try {
      mediaSession.setActionHandler(action, fn);
      registered.push(action);
    } catch {
      // Unsupported action in this browser/platform; skip cleanly.
    }
  }
  return registered;
}

export function updateMediaSessionState(
  mediaSession,
  {
    track = null,
    baseHref = '',
    playbackState = '',
    duration,
    currentTime,
    playbackRate = 1,
    live = false,
    updateMetadata = true,
    updatePosition = true,
    MediaMetadataCtor = typeof MediaMetadata !== 'undefined' ? MediaMetadata : null
  } = {}
) {
  if (!mediaSession) return { metadataUpdated: false, playbackStateUpdated: false, positionUpdated: false };
  let metadataUpdated = false;
  let playbackStateUpdated = false;
  let positionUpdated = false;

  if (updateMetadata && track && typeof MediaMetadataCtor === 'function') {
    const init = buildMediaMetadataInit(track, baseHref);
    if (init) {
      try {
        mediaSession.metadata = new MediaMetadataCtor(init);
        metadataUpdated = true;
      } catch {
        // Ignore platform metadata rejection.
      }
    }
  } else if (updateMetadata && !track) {
    try {
      mediaSession.metadata = null;
      metadataUpdated = true;
    } catch {
      // Ignore clear failure.
    }
  }

  if (playbackState === 'playing' || playbackState === 'paused' || playbackState === 'none') {
    try {
      mediaSession.playbackState = playbackState;
      playbackStateUpdated = true;
    } catch {
      // Ignore playbackState errors.
    }
  }

  if (updatePosition && typeof mediaSession.setPositionState === 'function') {
    const posState = computePositionState({ duration, currentTime, playbackRate, live });
    try {
      if (posState) {
        mediaSession.setPositionState(posState);
        positionUpdated = true;
      } else if (track) {
        mediaSession.setPositionState();
        positionUpdated = true;
      }
    } catch {
      // Safari/WebKit may throw on transient position states.
    }
  }

  return { metadataUpdated, playbackStateUpdated, positionUpdated };
}
