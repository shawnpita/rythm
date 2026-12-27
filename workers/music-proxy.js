import { DurableObject } from "cloudflare:workers";

let lastMusicBrainzRequest = 0;
let musicBrainzQueue = Promise.resolve();

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let youtubeClientConfigPromise;

async function getYoutubeClientConfig() {
  if (!youtubeClientConfigPromise) youtubeClientConfigPromise = (async () => {
    try {
      const response = await fetch('https://music.youtube.com/', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return { visitorId: '', clientVersion: '' };
      const html = await response.text();
      const blocks = html.matchAll(/ytcfg\.set\s*\(\s*(\{[\s\S]*?\})\s*\)\s*;/g);
      for (const match of blocks) {
        try {
          const config = JSON.parse(match[1]);
          const visitorId = String(config.VISITOR_DATA || '');
          const clientVersion = String(config.INNERTUBE_CLIENT_VERSION || '');
          if (visitorId || clientVersion) return { visitorId, clientVersion };
        } catch {}
      }
      return { visitorId: '', clientVersion: '' };
    } catch {
      return { visitorId: '', clientVersion: '' };
    }
  })();
  return youtubeClientConfigPromise;
}

export class MusicBrainzRateLimiter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = Promise.resolve();
    this.lastRequestAt = 0;
    this.soundCloudTokenPromise = null;
  }

  async getSoundCloudAccessToken() {
    if (this.soundCloudTokenPromise) return this.soundCloudTokenPromise;
    this.soundCloudTokenPromise = (async () => {
      const now = Date.now();
      let cached = {};
      try { cached = await this.ctx.storage.get('soundcloudToken') || {}; } catch {}
      if (cached.token && Number(cached.expiresAt) > now + 60_000) return cached.token;

      const clientId = String(this.env.SOUNDCLOUD_CLIENT_ID || '').trim();
      const clientSecret = String(this.env.SOUNDCLOUD_CLIENT_SECRET || '').trim();
      if (!clientId || !clientSecret) throw new Error('SoundCloud API credentials are not configured.');

      let response = null;
      let body = {};
      if (cached.refreshToken) {
        response = await fetch('https://secure.soundcloud.com/oauth/token', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: cached.refreshToken
          }),
          signal: AbortSignal.timeout(5000)
        });
        body = await response.json().catch(() => ({}));
      }
      if (!response?.ok || !body.access_token) {
        const basic = btoa(clientId + ':' + clientSecret);
        response = await fetch('https://secure.soundcloud.com/oauth/token', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: 'Basic ' + basic
          },
          body: new URLSearchParams({ grant_type: 'client_credentials' }),
          signal: AbortSignal.timeout(5000)
        });
        body = await response.json().catch(() => ({}));
      }
      if (!response?.ok || !body.access_token) {
        throw new Error('SoundCloud application authentication failed (' + (response?.status || 'unknown') + ').');
      }
      const expiresIn = Math.max(300, Number(body.expires_in) || 3600);
      const next = {
        token: String(body.access_token),
        refreshToken: String(body.refresh_token || cached.refreshToken || ''),
        expiresAt: now + Math.max(60, expiresIn - 90) * 1000
      };
      await this.ctx.storage.put('soundcloudToken', next);
      return next.token;
    })().finally(() => {
      this.soundCloudTokenPromise = null;
    });
    return this.soundCloudTokenPromise;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== 'musicbrainz.org') {
      return json({ error: 'Unsupported internal Durable Object request.' }, 400, {});
    }
    if (url.pathname === '/__internal/soundcloud-token') {
      if (request.method === 'POST') {
        try {
          const token = await this.getSoundCloudAccessToken();
          return new Response(JSON.stringify({ token }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
          });
        } catch (error) {
          return json({ error: error?.message || 'SoundCloud token generation failed.' }, 503, {});
        }
      }
      if (request.method === 'GET') {
        const value = await this.ctx.storage.get('soundcloudToken');
        return new Response(JSON.stringify(value || {}), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      if (request.method === 'PUT') {
        const value = await request.json().catch(() => null);
        if (!value || typeof value.token !== 'string' || typeof value.refreshToken !== 'string' ||
            !Number.isFinite(Number(value.expiresAt))) {
          return json({ error: 'Invalid SoundCloud token state.' }, 400, {});
        }
        await this.ctx.storage.put('soundcloudToken', value);
        return new Response(null, { status: 204 });
      }
      return json({ error: 'Method not allowed.' }, 405, {});
    }
    if (request.method !== 'GET' || !url.pathname.startsWith('/ws/2/recording/')) {
      return json({ error: 'Only MusicBrainz recording lookups are allowed.' }, 400, {});
    }

    const run = async () => {
      let last = this.lastRequestAt;
      try {
        const stored = Number(await this.ctx.storage.get('lastRequestAt')) || 0;
        last = Math.max(last, stored);
      } catch {}

      // MusicBrainz requires no more than one request per second per application.
      const wait = Math.max(0, 1200 - (Date.now() - last));
      if (wait) await pause(wait);

      const startedAt = Date.now();
      this.lastRequestAt = startedAt;
      try { await this.ctx.storage.put('lastRequestAt', startedAt); } catch {}

      const headers = {
        Accept: 'application/json',
        'User-Agent': this.env.MUSICBRAINZ_USER_AGENT || 'Rythm/1.0 (https://shawnpita.github.io/rythm/)'
      };

      // MusicBrainz can return 503 while its web service is busy or while
      // shared egress IPs are being throttled. Retry gently inside the
      // globally serialized Durable Object queue, never in parallel.
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await fetch(url, { headers });
        if (response.status !== 503 && response.status !== 429) return response;
        if (attempt === 2) return response;

        const retryAfter = response.headers.get('Retry-After');
        const retrySeconds = retryAfter
          ? (Number.isFinite(Number(retryAfter))
              ? Number(retryAfter) * 1000
              : Math.max(0, Date.parse(retryAfter) - Date.now()))
          : 0;
        const backoff = [1800, 3600][attempt];
        await pause(Math.min(10000, Math.max(backoff, retrySeconds)));
      }
      return new Response('MusicBrainz temporarily unavailable.', { status: 503 });
    };

    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }
}

const DEFAULT_ORIGIN = 'https://shawnpita.github.io';

function makeCors(origin, env) {
  const allowed = new Set([
    env.ALLOWED_ORIGIN || DEFAULT_ORIGIN,
    'http://localhost:4173',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
  ]);
  const permitted = allowed.has(origin);
  return {
    'Access-Control-Allow-Origin': permitted ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'Content-Type, Content-Length, Content-Disposition, X-Rythm-Download-Source',
    'Vary': 'Origin'
  };
}
function json(data, status, cors, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra }
  });
}
function copyCors(response, cors, cacheControl) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  headers.set('Cache-Control', cacheControl || 'public, max-age=300');
  return new Response(response.body, { status: response.status, headers });
}
function appendAllowed(source, target, keys) {
  for (const key of keys) {
    const value = source.searchParams.get(key);
    if (value !== null) target.searchParams.set(key, value);
  }
}

async function cachedUpstream(url, maxAgeSeconds, fetcher) {
  let cache = null;
  try { cache = caches.default; } catch {}
  const key = new Request(url.toString(), { method: 'GET' });
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return hit;
    } catch {}
  }
  const response = await fetcher();
  if (cache && response.ok) {
    try {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'public, max-age=' + maxAgeSeconds);
      const stored = new Response(response.clone().body, {
        status: response.status,
        statusText: response.statusText,
        headers
      });
      await cache.put(key, stored);
    } catch {}
  }
  return response;
}


function base64UrlBytes(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlJson(value) {
  return base64UrlBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function decodePkcs8Pem(value) {
  const pem = String(value || '').replace(/\\n/g, '\n');
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!body) throw new Error('Apple MusicKit private key is empty.');
  const raw = atob(body);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

const appleTokenCache = new Map();

async function createAppleMusicDeveloperToken(env, origin) {
  const keyId = String(env.APPLE_MUSICKIT_KEY_ID || '').trim();
  const teamId = String(env.APPLE_MUSICKIT_TEAM_ID || '').trim();
  const privateKeyPem = String(env.APPLE_MUSICKIT_PRIVATE_KEY_P8 || '');
  if (!keyId || !teamId || !privateKeyPem) {
    throw new Error('Apple MusicKit is not configured on the shared Rythm service.');
  }

  const now = Math.floor(Date.now() / 1000);
  const cached = appleTokenCache.get(origin);
  if (cached && cached.expiresAt > now + 60) return cached;

  const expiresAt = now + 12 * 60 * 60;
  const header = base64UrlJson({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const payload = base64UrlJson({
    iss: teamId,
    iat: now,
    exp: expiresAt,
    origin: [origin]
  });
  const signingInput = header + '.' + payload;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    decodePkcs8Pem(privateKeyPem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput)
  );
  const token = signingInput + '.' + base64UrlBytes(signature);
  const result = { token, expiresAt };
  appleTokenCache.set(origin, result);
  return result;
}

let soundCloudTokenCache = { token: '', refreshToken: '', expiresAt: 0 };
let soundCloudTokenPromise = null;
const soundCloudTokenCacheKey = new Request('https://rythm-auth-cache.invalid/soundcloud/client-credentials');

function soundCloudIsApproved(env) {
  return env.SOUNDCLOUD_MULTI_CATALOGUE_APPROVED === 'true' &&
    Boolean(String(env.SOUNDCLOUD_MULTI_CATALOGUE_LICENSE_REFERENCE || '').trim());
}

async function readSoundCloudTokenCache(env) {
  if (env.MUSICBRAINZ_RATE_LIMITER) {
    try {
      const store = env.MUSICBRAINZ_RATE_LIMITER.getByName('global-musicbrainz');
      const response = await store.fetch('https://musicbrainz.org/__internal/soundcloud-token');
      if (response.ok) {
        const stored = await response.json();
        if (stored?.token) {
          soundCloudTokenCache = stored;
          return stored;
        }
      }
    } catch { /* Fall back to the regional cache if the Durable Object is temporarily unavailable. */ }
  }
  if (soundCloudTokenCache.token) return soundCloudTokenCache;
  try {
    const response = await caches.default.match(soundCloudTokenCacheKey);
    if (response) {
      const stored = await response.json();
      if (stored?.token) {
        soundCloudTokenCache = stored;
        return stored;
      }
    }
  } catch { /* Cache API may be unavailable on some local runtimes. */ }
  return soundCloudTokenCache;
}

async function writeSoundCloudTokenCache(value, env) {
  soundCloudTokenCache = value;
  if (env.MUSICBRAINZ_RATE_LIMITER) {
    try {
      const store = env.MUSICBRAINZ_RATE_LIMITER.getByName('global-musicbrainz');
      const response = await store.fetch('https://musicbrainz.org/__internal/soundcloud-token', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value)
      });
      if (response.ok) return;
    } catch { /* Fall back to the regional cache if the Durable Object is temporarily unavailable. */ }
  }
  try {
    await caches.default.put(soundCloudTokenCacheKey, new Response(JSON.stringify(value), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=43200' }
    }));
  } catch { /* The in-isolate cache remains a fallback. */ }
}

async function getSoundCloudAccessToken(env) {
  if (env.MUSICBRAINZ_RATE_LIMITER) {
    const store = env.MUSICBRAINZ_RATE_LIMITER.getByName('global-musicbrainz');
    const response = await store.fetch('https://musicbrainz.org/__internal/soundcloud-token', { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.token) throw new Error(data.error || 'Shared SoundCloud authentication failed.');
    return String(data.token);
  }
  if (soundCloudTokenPromise) return soundCloudTokenPromise;
  soundCloudTokenPromise = (async () => {
    const now = Date.now();
    const cached = await readSoundCloudTokenCache(env);
    if (cached.token && cached.expiresAt > now + 60_000) return cached.token;

    const clientId = String(env.SOUNDCLOUD_CLIENT_ID || '').trim();
    const clientSecret = String(env.SOUNDCLOUD_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) throw new Error('SoundCloud API credentials are not configured.');

    let response = null;
    let body = {};
    if (cached.refreshToken) {
      response = await fetch('https://secure.soundcloud.com/oauth/token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: cached.refreshToken
        }),
        signal: AbortSignal.timeout(5000)
      });
      body = await response.json().catch(() => ({}));
    }

    // First-time registration or a stale/revoked refresh token falls back to a new app token.
    if (!response?.ok || !body.access_token) {
      const basic = btoa(clientId + ':' + clientSecret);
      response = await fetch('https://secure.soundcloud.com/oauth/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + basic
        },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
        signal: AbortSignal.timeout(5000)
      });
      body = await response.json().catch(() => ({}));
    }
    if (!response?.ok || !body.access_token) {
      throw new Error('SoundCloud application authentication failed (' + (response?.status || 'unknown') + ').');
    }

    const expiresIn = Math.max(300, Number(body.expires_in) || 3600);
    const token = {
      token: String(body.access_token),
      refreshToken: String(body.refresh_token || cached.refreshToken || ''),
      expiresAt: now + Math.max(60, expiresIn - 90) * 1000
    };
    await writeSoundCloudTokenCache(token, env);
    return token.token;
  })().finally(() => {
    soundCloudTokenPromise = null;
  });
  return soundCloudTokenPromise;
}

async function soundCloudHlsForTrack(track, token) {
  const trackId = track.urn || track.id;
  if (!trackId || track.access !== 'playable') return '';
  const response = await fetch(
    'https://api.soundcloud.com/tracks/' + encodeURIComponent(String(trackId)) + '/streams',
    {
      headers: { Accept: 'application/json', Authorization: 'OAuth ' + token },
      signal: AbortSignal.timeout(3500),
      cache: 'no-store'
    }
  );
  if (!response.ok) return '';
  const data = await response.json().catch(() => ({}));
  const direct = data.hls_aac_160_url || data.hls_aac_96_url ||
    data.hls_aac_160?.url || data.hls_aac_96?.url ||
    data.transcodings?.find(item => /aac_160/.test(String(item.preset || '')))?.url ||
    data.transcodings?.find(item => /aac_96/.test(String(item.preset || '')))?.url || '';
  if (/^https:\/\/[^/]+\/.*(?:m3u8|manifest)/i.test(direct)) return direct;

  const transcodings = Array.isArray(data) ? data : (data.transcodings || data.data || []);
  const ordered = [...transcodings].sort((a, b) => {
    const rank = item => /aac_160|aac-160|aac.*160/i.test(String(item.preset || item.quality || '')) ? 0
      : /aac_96|aac-96|aac.*96/i.test(String(item.preset || item.quality || '')) ? 1 : 2;
    return rank(a) - rank(b);
  });
  const found = ordered.find(item => {
    const protocol = String(item.format?.protocol || item.protocol || '').toLowerCase();
    const mime = String(item.format?.mime_type || item.mime_type || '').toLowerCase();
    const preset = String(item.preset || '').toLowerCase();
    return (protocol === 'hls' || /mpegurl|m3u8/.test(mime) || /hls/.test(preset)) &&
      (mime.includes('aac') || preset.includes('aac') || /aac/i.test(item.quality || ''));
  });
  const url = found?.url || '';
  return /^https:\/\//i.test(url) ? url : '';
}

async function fetchMusicBrainz(url, env) {
  const headers = {
    Accept: 'application/json',
    'User-Agent': env.MUSICBRAINZ_USER_AGENT || 'Rythm/1.0 (https://shawnpita.github.io/rythm/)'
  };

  // One Durable Object coordinates every visitor through a single global queue.
  if (env.MUSICBRAINZ_RATE_LIMITER) {
    const limiter = env.MUSICBRAINZ_RATE_LIMITER.getByName('global-musicbrainz');
    return limiter.fetch(url.toString(), { headers });
  }

  // Local fallback keeps development deployments functional before the binding exists.
  const run = async () => {
    const wait = Math.max(0, 1200 - (Date.now() - lastMusicBrainzRequest));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    lastMusicBrainzRequest = Date.now();
    return fetch(url, { headers });
  };
  const result = musicBrainzQueue.then(run);
  musicBrainzQueue = result.catch(() => {});
  return result;
}


function youtubeRunsText(value) {
  if (Array.isArray(value?.runs)) return value.runs.map(run => run.text || '').join('');
  return String(value?.simpleText || '');
}

function youtubeVideoId(node) {
  let found = '';
  const visit = value => {
    if (!value || typeof value !== 'object' || found) return;
    if (typeof value.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value.videoId)) {
      found = value.videoId;
      return;
    }
    for (const child of Object.values(value)) visit(child);
  };
  visit(node);
  return found;
}

function youtubeWalk(node, callback) {
  if (!node || typeof node !== 'object') return;
  callback(node);
  if (Array.isArray(node)) {
    for (const child of node) youtubeWalk(child, callback);
  } else {
    for (const child of Object.values(node)) youtubeWalk(child, callback);
  }
}

function parseYoutubeMusicSearch(payload, limit = 18) {
  const items = [];
  const seen = new Set();
  youtubeWalk(payload?.contents || payload, node => {
    const card = node.musicCardShelfRenderer;
    const row = node.musicResponsiveListItemRenderer;
    const video = node.videoRenderer || node.compactVideoRenderer || node.playlistVideoRenderer;
    if (!card && !row && !video) return;
    const renderer = card || row || video;
    const videoId = youtubeVideoId(renderer);
    if (!videoId || seen.has(videoId)) return;
    const flex = (renderer.flexColumns || []).map(column =>
      column.musicResponsiveListItemFlexColumnRenderer?.text
    ).filter(Boolean);
    const title = youtubeRunsText(flex[0]) ||
      youtubeRunsText(renderer.title) ||
      String(renderer.title?.simpleText || '');
    if (!title) return;

    const allRuns = [
      ...(renderer.subtitle?.runs || []),
      ...(renderer.ownerText?.runs || []),
      ...(renderer.longBylineText?.runs || []),
      ...(renderer.shortBylineText?.runs || []),
      ...(renderer.lengthText?.runs || []),
      ...flex.flatMap(column => column.runs || [])
    ];
    const artistRuns = allRuns.filter(run => {
      const browse = run.navigationEndpoint?.browseEndpoint;
      const pageType = browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
      return pageType === 'MUSIC_PAGE_TYPE_ARTIST' || /^UC|^MPLA/.test(browse?.browseId || '');
    });
    const infoText = [
      youtubeRunsText(renderer.subtitle),
      youtubeRunsText(renderer.ownerText),
      youtubeRunsText(renderer.longBylineText),
      youtubeRunsText(renderer.shortBylineText),
      ...flex.slice(1).map(youtubeRunsText)
    ].filter(Boolean).join(' • ');
    const parts = infoText.split(' • ').map(part => part.trim()).filter(Boolean);
    while (parts.length && /^(song|video|audio|music video|explicit|clean)$/i.test(parts[0])) parts.shift();
    const artist = [...new Set(artistRuns.map(run => run.text).filter(Boolean))].join(', ') || parts[0] || '';
    const albumRun = allRuns.find(run => {
      const browse = run.navigationEndpoint?.browseEndpoint;
      return browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_ALBUM';
    });
    const album = albumRun?.text || parts[1] || '';
    const durationText = [
      ...allRuns.map(run => run.text || ''),
      youtubeRunsText(renderer.lengthText),
      youtubeRunsText(renderer.thumbnailOverlays?.[0]?.thumbnailOverlayTimeStatusRenderer?.text)
    ].find(text => {
      const parts = text.split(':');
      return (parts.length === 2 || parts.length === 3) && parts.every(part => part.trim() !== '' && Number.isFinite(Number(part)));
    }) || '';
    const durationParts = durationText.split(':').map(Number);
    const duration = durationParts.length === 3
      ? durationParts[0] * 3600 + durationParts[1] * 60 + durationParts[2]
      : durationParts.length === 2 ? durationParts[0] * 60 + durationParts[1] : 0;
    let art = '';
    youtubeWalk(renderer, child => {
      if (art || !Array.isArray(child.thumbnails)) return;
      const thumbnail = child.thumbnails.findLast?.(item => item?.url) || [...child.thumbnails].reverse().find(item => item?.url);
      if (thumbnail?.url) art = thumbnail.url;
    });
    let isAvailable = true;
    youtubeWalk(renderer, child => {
      if (child.musicItemRendererDisplayPolicy === 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT' || child.isAvailable === false || child.isPlayable === false) {
        isAvailable = false;
      }
    });
    items.push({
      videoId,
      title,
      artist,
      album,
      duration,
      durationMs: duration ? duration * 1000 : null,
      art,
      isAvailable
    });
    seen.add(videoId);
  });
  return items.slice(0, Math.max(1, Math.min(30, Number(limit) || 18)));
}

async function searchYoutubeMusic(query, limit = 18) {
  const endpoint = 'https://music.youtube.com/youtubei/v1/search?alt=json';
  const clientConfig = await getYoutubeClientConfig();
  const fallbackVersion = '1.' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.01.00';
  const version = clientConfig.clientVersion || fallbackVersion;
  const visitorId = clientConfig.visitorId;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Accept': '*/*',
      'Content-Type': 'application/json',
      'Origin': 'https://music.youtube.com',
      'Referer': 'https://music.youtube.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
      ...(visitorId ? { 'X-Goog-Visitor-Id': visitorId } : {})
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      context: {
        client: { clientName: 'WEB_REMIX', clientVersion: version, hl: 'en', gl: 'UG', ...(visitorId ? { visitorData: visitorId } : {}) },
        user: {}
      },
      query,
      params: 'EgWKAQIIAWoMEA4QChADEAQQCRAF'
    })
  });
  if (!response.ok) throw new Error('YouTube Music search returned ' + response.status);
  const payload = await response.json();
  return parseYoutubeMusicSearch(payload, limit);
}


function parseIsoDuration(value = '') {
  const match = String(value).match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return 0;
  return (Number(match[1] || 0) * 3600) +
    (Number(match[2] || 0) * 60) +
    Number(match[3] || 0);
}

async function searchOfficialYouTube(query, env, limit = 15) {
  if (!env.YOUTUBE_API_KEY) throw new Error('Official YouTube catalogue search is not configured.');

  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.search = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    q: query,
    maxResults: String(Math.max(5, Math.min(20, Number(limit) || 15))),
    videoEmbeddable: 'true',
    safeSearch: 'moderate',
    key: env.YOUTUBE_API_KEY
  }).toString();

  const searchResponse = await fetch(searchUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(4500)
  });
  if (!searchResponse.ok) {
    const body = await searchResponse.text().catch(() => '');
    throw new Error('YouTube search failed (' + searchResponse.status + '): ' + body.slice(0, 160));
  }

  const searchData = await searchResponse.json();
  const items = (searchData.items || []).filter(item => /^[A-Za-z0-9_-]{11}$/.test(item.id?.videoId || ''));
  if (!items.length) return [];

  const ids = items.map(item => item.id.videoId);
  const detailUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
  detailUrl.search = new URLSearchParams({
    part: 'contentDetails,status',
    id: ids.join(','),
    key: env.YOUTUBE_API_KEY
  }).toString();

  const detailResponse = await fetch(detailUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(4500)
  });
  if (!detailResponse.ok) throw new Error('YouTube video details failed (' + detailResponse.status + ')');
  const detailData = await detailResponse.json();
  const details = new Map((detailData.items || []).map(item => [item.id, item]));

  return items.map(item => {
    const id = item.id.videoId;
    const detail = details.get(id);
    const snippet = item.snippet || {};
    const duration = parseIsoDuration(detail?.contentDetails?.duration || '');
    const thumbnails = snippet.thumbnails || {};
    const image = thumbnails.maxres || thumbnails.standard || thumbnails.high || thumbnails.medium || thumbnails.default;
    return {
      videoId: id,
      title: snippet.title || '',
      artist: snippet.channelTitle || '',
      album: '',
      description: String(snippet.description || '').slice(0, 500),
      duration,
      durationMs: duration ? duration * 1000 : null,
      art: image?.url || '',
      isAvailable: detail?.status?.embeddable === true &&
        (!detail?.status?.privacyStatus || detail.status.privacyStatus === 'public')
    };
  }).filter(item => item.isAvailable && item.durationMs >= 30_000);
}

async function downloadJson(url, timeout = 8000) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
    cache: 'no-store'
  });
  if (!response.ok) throw new Error('Provider metadata request failed (' + response.status + ').');
  return response.json();
}

function permittedArchiveLicense(value = '') {
  const license = String(value || '').toLowerCase();
  if (license.includes('publicdomain/zero/') || license.includes('publicdomain/mark/')) return true;
  return /creativecommons\.org\/licenses\/by(-sa)?\/[0-9]/.test(license);
}

function permittedCommonsLicense(metadata = {}) {
  const shortName = String(metadata.LicenseShortName?.value || '').toLowerCase();
  const licenseUrl = String(metadata.LicenseUrl?.value || '').toLowerCase();
  if (/non.?commercial|\bby[- ]?nc\b|\bby[- ]?nd\b|no derivatives/.test(shortName + ' ' + licenseUrl)) return false;
  return /creativecommons\.org\/licenses\/(by|by-sa)\//.test(licenseUrl) ||
    /publicdomain\/(zero|mark)\//.test(licenseUrl) ||
    /\bcc\s*by(?:-sa)?\b|\bcc0\b|public domain/.test(shortName);
}

function safeDownloadFilename(value) {
  const clean = String(value || 'Rythm audio')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  return clean || 'Rythm audio';
}

function encodeDispositionFilename(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}

async function resolveAuthorisedDownload(source, id, file, env) {
  let target = '';
  let filename = '';

  if (source === 'audius') {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) throw new Error('Invalid Audius track ID.');
    const appName = encodeURIComponent(env.AUDIUS_APP_NAME || 'Rythm');
    const metadataUrl = 'https://api.audius.co/v1/tracks/' + encodeURIComponent(id) + '?app_name=' + appName;
    const metadata = await downloadJson(metadataUrl);
    const track = Array.isArray(metadata.data) ? metadata.data[0] : metadata.data;
    if (!track || track.is_downloadable !== true || track.is_download_gated === true || track.access?.download === false) {
      throw new Error('The uploader has not enabled downloads for this Audius track.');
    }
    target = 'https://api.audius.co/v1/tracks/' + encodeURIComponent(id) + '/download?app_name=' + appName;
    filename = safeDownloadFilename((track.user?.name ? track.user.name + ' - ' : '') + (track.title || 'Audius track')) + '.mp3';
  } else if (source === 'jamendo') {
    if (!/^\d{1,20}$/.test(id)) throw new Error('Invalid Jamendo track ID.');
    if (!env.JAMENDO_CLIENT_ID) throw new Error('Jamendo downloads are not configured on Rythm.');
    const metadataUrl = new URL('https://api.jamendo.com/v3.0/tracks/');
    metadataUrl.search = new URLSearchParams({
      client_id: env.JAMENDO_CLIENT_ID,
      id,
      format: 'json',
      audioformat: 'mp32',
      include: 'licenses musicinfo stats'
    }).toString();
    const metadata = await downloadJson(metadataUrl);
    const track = metadata.results?.[0];
    if (!track || track.audiodownload_allowed !== true || !track.audiodownload) {
      throw new Error('The Jamendo artist has not authorised downloading this track.');
    }
    target = String(track.audiodownload);
    filename = safeDownloadFilename((track.artist_name ? track.artist_name + ' - ' : '') + (track.name || 'Jamendo track')) + '.mp3';
  } else if (source === 'archive') {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(id) || !file || file.length > 240 ||
        file.includes('..') || file.startsWith('/') || file.includes('\\')) {
      throw new Error('Invalid Internet Archive file reference.');
    }
    const metadata = await downloadJson('https://archive.org/metadata/' + encodeURIComponent(id), 12000);
    const license = metadata.metadata?.licenseurl || '';
    if (!permittedArchiveLicense(license)) throw new Error('This Internet Archive item does not have a supported download licence.');
    const entry = (metadata.files || []).find(item => String(item.name || '') === file);
    if (!entry || !/\.(mp3|ogg|oga|flac|wav|m4a|aac)$/i.test(file) || entry.source === 'metadata') {
      throw new Error('The selected Internet Archive audio file is no longer available.');
    }
    const size = Number(entry.size) || 0;
    if (size > 150 * 1024 * 1024) throw new Error('This file exceeds Rythm’s 150 MB import limit.');
    const path = file.split('/').map(part => encodeURIComponent(part)).join('/');
    target = 'https://archive.org/download/' + encodeURIComponent(id) + '/' + path;
    filename = safeDownloadFilename((metadata.metadata?.creator ? metadata.metadata.creator + ' - ' : '') + (metadata.metadata?.title || file));
    if (!/\.[a-z0-9]{2,5}$/i.test(filename)) filename += '.' + file.split('.').pop();
  } else if (source === 'openverse') {
    if (!/^[0-9a-f-]{32,36}$/i.test(id)) throw new Error('Invalid Openverse audio ID.');
    const metadata = await downloadJson('https://api.openverse.org/v1/audio/' + encodeURIComponent(id) + '/', 9000);
    const licence = String(metadata.license || '').toLowerCase();
    if (!['by', 'by-sa', 'cc0', 'pdm'].includes(licence) || metadata.mature === true) {
      throw new Error('This Openverse result is not eligible for an in-app download.');
    }
    if (Number(metadata.filesize) > 150 * 1024 * 1024) throw new Error('This file exceeds Rythm’s 150 MB import limit.');
    target = String(metadata.url || '');
    filename = safeDownloadFilename(metadata.title || 'Openverse audio') + '.' + String(metadata.filetype || 'mp3').replace(/^\./, '');
  } else if (source === 'wikimedia') {
    if (!/^\d{1,18}$/.test(id)) throw new Error('Invalid Wikimedia file ID.');
    const query = new URLSearchParams({
      action: 'query',
      format: 'json',
      pageids: id,
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|mime|size'
    });
    const metadata = await downloadJson('https://commons.wikimedia.org/w/api.php?' + query, 9000);
    const page = metadata.query?.pages?.[id];
    const info = page?.imageinfo?.[0];
    if (!info || !String(info.mime || '').startsWith('audio/') || !permittedCommonsLicense(info.extmetadata || {})) {
      throw new Error('This Wikimedia file is not a permitted downloadable audio recording.');
    }
    if (Number(info.size) > 150 * 1024 * 1024) throw new Error('This file exceeds Rythm’s 150 MB import limit.');
    target = String(info.url || '');
    filename = safeDownloadFilename(page.title?.replace(/^File:/, '') || 'Wikimedia audio');
  } else {
    throw new Error('This catalogue does not provide an authorised direct download.');
  }

  let parsed;
  try { parsed = new URL(target); } catch { throw new Error('The provider did not return a valid download address.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw new Error('The provider returned an unsafe download address.');
  }
  return { url: parsed.href, filename };
}

async function streamAuthorisedDownload(request, env, cors) {
  const url = new URL(request.url);
  const source = String(url.searchParams.get('source') || '').toLowerCase();
  const id = String(url.searchParams.get('id') || '');
  const file = String(url.searchParams.get('file') || '');
  if (!id || id.length > 260) return json({ error: 'A valid provider track ID is required.' }, 400, cors);
  try {
    const resolved = await resolveAuthorisedDownload(source, id, file, env);
    const upstream = await fetch(resolved.url, {
      headers: { Accept: 'audio/*, application/octet-stream;q=0.9, */*;q=0.5' },
      redirect: 'follow',
      signal: AbortSignal.timeout(60000),
      cache: 'no-store'
    });
    if (!upstream.ok || !upstream.body) {
      return json({ error: 'The authorised provider download failed (' + upstream.status + ').' }, 502, cors, { 'Cache-Control': 'no-store' });
    }
    let finalUrl;
    try { finalUrl = new URL(upstream.url || resolved.url); } catch {}
    if (!finalUrl || finalUrl.protocol !== 'https:' || finalUrl.username || finalUrl.password) {
      return json({ error: 'The provider redirected to an invalid download host.' }, 502, cors, { 'Cache-Control': 'no-store' });
    }
    const length = Number(upstream.headers.get('Content-Length')) || 0;
    if (length > 150 * 1024 * 1024) {
      return json({ error: 'This file exceeds Rythm’s 150 MB import limit.' }, 413, cors, { 'Cache-Control': 'no-store' });
    }
    const upstreamType = String(upstream.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (upstreamType && !upstreamType.startsWith('audio/') &&
        !['application/octet-stream', 'binary/octet-stream', 'application/ogg'].includes(upstreamType)) {
      return json({ error: 'The provider response was not an audio file.' }, 415, cors, { 'Cache-Control': 'no-store' });
    }
    const disposition = 'attachment; filename="' + resolved.filename.replace(/["\\]/g, '_') +
      '"; filename*=UTF-8\'\'' + encodeDispositionFilename(resolved.filename);
    const headers = new Headers({
      ...cors,
      'Content-Type': upstreamType || 'application/octet-stream',
      'Content-Disposition': disposition,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Rythm-Download-Source': source
    });
    if (length) headers.set('Content-Length', String(length));
    return new Response(upstream.body, { status: 200, headers });
  } catch (error) {
    return json({ error: error?.message || 'Rythm could not resolve this provider-authorised download.' }, 422, cors, { 'Cache-Control': 'no-store' });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = makeCors(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, cors);

    if (url.pathname === '/download') {
      if (!origin || cors['Access-Control-Allow-Origin'] === 'null') {
        return json({ error: 'This Rythm origin is not allowed to download into the Library.' }, 403, cors);
      }
      return streamAuthorisedDownload(request, env, cors);
    }

    if (url.pathname === '/health') {
      return json({
        musicbrainz: true,
        musicbrainz_global_rate_limiter: Boolean(env.MUSICBRAINZ_RATE_LIMITER),
        jamendo: Boolean(env.JAMENDO_CLIENT_ID),
        listenbrainz: Boolean(env.LISTENBRAINZ_USER_TOKEN),
        youtube_music_search: true,
        youtube_data_api: Boolean(env.YOUTUBE_API_KEY),
        apple_musickit: Boolean(env.APPLE_MUSICKIT_KEY_ID && env.APPLE_MUSICKIT_TEAM_ID && env.APPLE_MUSICKIT_PRIVATE_KEY_P8),
        soundcloud_approved: soundCloudIsApproved(env),
        soundcloud_configured: Boolean(env.SOUNDCLOUD_CLIENT_ID && env.SOUNDCLOUD_CLIENT_SECRET)
      }, 200, cors, { 'Cache-Control': 'no-store' });
    }


    if (url.pathname === '/apple/music-token') {
      if (!origin || cors['Access-Control-Allow-Origin'] === 'null') {
        return json({ error: 'This Rythm origin is not allowed to request an Apple MusicKit token.' }, 403, cors);
      }
      try {
        const result = await createAppleMusicDeveloperToken(env, origin);
        return json(result, 200, cors, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
      } catch (error) {
        return json({ error: error?.message || 'Apple MusicKit token generation failed.' }, 503, cors, { 'Cache-Control': 'no-store' });
      }
    }

    if (url.pathname === '/soundcloud/status') {
      const approved = soundCloudIsApproved(env);
      const configured = Boolean(env.SOUNDCLOUD_CLIENT_ID && env.SOUNDCLOUD_CLIENT_SECRET);
      return json({
        approved,
        configured,
        ready: approved && configured,
        state: !approved ? 'approval_required' : (!configured ? 'credentials_required' : 'ready')
      }, 200, cors, { 'Cache-Control': 'no-store' });
    }

    if (url.pathname === '/soundcloud/search') {
      if (!soundCloudIsApproved(env)) {
        return json({
          error: 'SoundCloud must explicitly license Rythm’s multi-catalogue on-demand use before this connector can stream.',
          state: 'approval_required'
        }, 403, cors, { 'Cache-Control': 'no-store' });
      }
      if (!env.SOUNDCLOUD_CLIENT_ID || !env.SOUNDCLOUD_CLIENT_SECRET) {
        return json({ error: 'SoundCloud API credentials are not configured.', state: 'credentials_required' }, 503, cors);
      }
      const query = String(url.searchParams.get('q') || '').trim();
      const limit = Math.max(1, Math.min(12, Number(url.searchParams.get('limit')) || 8));
      if (!query) return json({ results: [] }, 200, cors, { 'Cache-Control': 'no-store' });
      if (query.length > 180) return json({ error: 'Search query is too long.' }, 400, cors);
      try {
        const token = await getSoundCloudAccessToken(env);
        const searchUrl = new URL('https://api.soundcloud.com/tracks');
        searchUrl.search = new URLSearchParams({
          q: query,
          access: 'playable',
          limit: String(limit),
          linked_partitioning: 'false'
        }).toString();
        const searchResponse = await fetch(searchUrl, {
          headers: { Accept: 'application/json', Authorization: 'OAuth ' + token },
          signal: AbortSignal.timeout(5000),
          cache: 'no-store'
        });
        if (!searchResponse.ok) {
          return json({ error: 'SoundCloud catalogue search failed (' + searchResponse.status + ').' }, 502, cors, { 'Cache-Control': 'no-store' });
        }
        const searchData = await searchResponse.json();
        const tracks = Array.isArray(searchData) ? searchData : (searchData.collection || searchData.data || searchData.tracks || []);
        const playable = tracks.filter(track => track && track.access === 'playable' && (track.id || track.urn)).slice(0, limit);
        const results = await Promise.all(playable.map(async track => {
          const streamUrl = await soundCloudHlsForTrack(track, token);
          if (!streamUrl) return null;
          return {
            id: String(track.urn || track.id),
            title: String(track.title || ''),
            artist: String(track.metadata_artist || track.publisher_metadata?.artist || track.user?.username || 'SoundCloud uploader'),
            artistName: String(track.metadata_artist || track.publisher_metadata?.artist || ''),
            uploader: String(track.user?.username || 'SoundCloud creator'),
            album: '',
            durationMs: Number(track.duration) || 0,
            artwork: String(track.artwork_url || track.user?.avatar_url || '').replace('-large', '-t500x500'),
            permalink: String(track.permalink_url || ''),
            streamUrl,
            isHls: true,
            attribution: 'Creator: ' + String(track.user?.username || 'SoundCloud uploader') + ' · Source: SoundCloud'
          };
        }));
        return json({ results: results.filter(Boolean) }, 200, cors, { 'Cache-Control': 'no-store' });
      } catch (error) {
        return json({ error: error?.message || 'SoundCloud search is temporarily unavailable.' }, 502, cors, { 'Cache-Control': 'no-store' });
      }
    }

    if (url.pathname === '/jamendo') {
      if (!env.JAMENDO_CLIENT_ID) return json({ error: 'Jamendo is not configured on the shared Rythm service.' }, 503, cors);
      const target = new URL('https://api.jamendo.com/v3.0/tracks/');
      appendAllowed(url, target, [
        'search','namesearch','id','artist_id','album_id','tags','featured','order','groupby',
        'limit','audioformat','imagesize','include','format','datebetween','durationbetween'
      ]);
      target.searchParams.set('client_id', env.JAMENDO_CLIENT_ID);
      target.searchParams.set('format', 'json');
      target.searchParams.set('audioformat', 'mp32');
      target.searchParams.set('include', target.searchParams.get('include') || 'licenses musicinfo stats');
      const response = await cachedUpstream(target, 300, () => fetch(target, { headers: { Accept: 'application/json' } }));
      return copyCors(response, cors, 'public, max-age=300');
    }

    if (url.pathname === '/listenbrainz/lookup') {
      if (!env.LISTENBRAINZ_USER_TOKEN) return json({ error: 'Shared ListenBrainz metadata lookup is not configured.' }, 503, cors);
      const target = new URL('https://api.listenbrainz.org/1/metadata/lookup/');
      appendAllowed(url, target, ['artist_name','recording_name','release_name']);
      if (!target.searchParams.has('recording_name')) return json({ error: 'recording_name is required.' }, 400, cors);
      const response = await cachedUpstream(target, 86400, () => fetch(target, {
        headers: {
          Accept: 'application/json',
          Authorization: 'Token ' + env.LISTENBRAINZ_USER_TOKEN
        }
      }));
      return copyCors(response, cors, 'public, max-age=86400');
    }

    if (url.pathname === '/musicbrainz') {
      const path = url.searchParams.get('path') || '';
      if (!path.startsWith('/ws/2/recording/')) {
        return json({ error: 'Only MusicBrainz recording lookups are allowed.' }, 400, cors);
      }
      const target = new URL(path, 'https://musicbrainz.org');
      if (target.origin !== 'https://musicbrainz.org') return json({ error: 'Invalid MusicBrainz URL.' }, 400, cors);
      const response = await cachedUpstream(target, 86400, () => fetchMusicBrainz(target, env));
      return copyCors(response, cors, 'public, max-age=86400');
    }




    if (url.pathname === '/soundcloud/oembed') {
      const raw = String(url.searchParams.get('url') || '').trim();
      let target;
      try { target = new URL(raw); } catch { return json({ error: 'A SoundCloud URL is required.' }, 400, cors); }
      const host = target.hostname.toLowerCase().replace(/^www\./, '');
      const parts = target.pathname.split('/').filter(Boolean);
      if (target.protocol !== 'https:' || host !== 'soundcloud.com' ||
          target.username || target.password || target.port || target.searchParams.has('secret_token') || parts.length < 1 || parts.length > 2 ||
          /^(search|discover|you|stream|charts|upload|settings)$/i.test(parts[0]) ||
          !parts.every(part => /^[A-Za-z0-9_-]{1,120}$/.test(part))) {
        return json({ error: 'Only public SoundCloud artist and track URLs can be embedded.' }, 400, cors);
      }

      const publicUrl = 'https://soundcloud.com' + target.pathname.replace(/\/+$/, '');
      const cacheKey = new URL('https://rythm-search-cache.invalid/soundcloud/oembed');
      cacheKey.searchParams.set('url', publicUrl);
      try {
        const cached = await cachedUpstream(cacheKey, 21600, async () => {
          const upstream = new URL('https://soundcloud.com/oembed');
          upstream.search = new URLSearchParams({
            format: 'json',
            url: publicUrl,
            maxheight: '450',
            show_comments: 'false'
          }).toString();
          return fetch(upstream, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(3500)
          });
        });
        if (!cached.ok) return json({ error: 'SoundCloud does not provide an embeddable player for this URL.' }, 404, cors);
        const data = await cached.json();
        const html = String(data.html || '');
        const src = html.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1] || '';
        let embed;
        try { embed = new URL(src.replace(/&amp;/g, '&'), 'https://w.soundcloud.com'); } catch {}
        if (data.provider_name !== 'SoundCloud' || !embed ||
            embed.hostname !== 'w.soundcloud.com' || embed.pathname !== '/player/') {
          return json({ error: 'SoundCloud did not return a valid official player.' }, 422, cors);
        }
        embed.protocol = 'https:';
        return json({
          title: data.title || '',
          author: data.author_name || '',
          thumbnail: data.thumbnail_url || '',
          height: Math.max(166, Math.min(600, Number(data.height) || 450)),
          embedUrl: embed.href,
          provider: 'SoundCloud'
        }, 200, cors, { 'Cache-Control': 'public, max-age=21600' });
      } catch {
        return json({ error: 'SoundCloud embed lookup is temporarily unavailable.' }, 502, cors);
      }
    }

    if (url.pathname === '/youtube/search') {
      const query = String(url.searchParams.get('q') || '').trim();
      const limit = Math.max(5, Math.min(20, Number(url.searchParams.get('limit')) || 15));
      if (!query) return json({ results: [] }, 200, cors);
      if (query.length > 200) return json({ error: 'Search query is too long.' }, 400, cors);
      if (!env.YOUTUBE_API_KEY) return json({ error: 'Official YouTube catalogue search is not configured.' }, 503, cors);

      const cacheKey = new URL('https://rythm-search-cache.invalid/youtube/search');
      cacheKey.searchParams.set('q', query.toLowerCase());
      cacheKey.searchParams.set('limit', String(limit));
      try {
        const cached = await cachedUpstream(cacheKey, 21600, async () =>
          json({ results: await searchOfficialYouTube(query, env, limit) }, 200, cors)
        );
        return copyCors(cached, cors, 'public, max-age=21600');
      } catch (error) {
        return json({ error: 'Official YouTube catalogue search is temporarily unavailable.' }, 502, cors);
      }
    }

    if (url.pathname === '/youtube-music/search') {
      const query = String(url.searchParams.get('q') || '').trim();
      const limit = Math.max(1, Math.min(30, Number(url.searchParams.get('limit')) || 18));
      if (!query) return json({ results: [] }, 200, cors);
      if (query.length > 200) return json({ error: 'Search query is too long.' }, 400, cors);
      const cacheKey = new URL('https://rythm-search-cache.invalid/youtube-music/search');
      cacheKey.searchParams.set('q', query.toLowerCase());
      cacheKey.searchParams.set('limit', String(limit));
      try {
        const cached = await cachedUpstream(cacheKey, 300, async () =>
          json({ results: await searchYoutubeMusic(query, limit) }, 200, cors)
        );
        return copyCors(cached, cors, 'public, max-age=300');
      } catch (error) {
        return json({ error: 'YouTube Music catalogue search is temporarily unavailable.' }, 502, cors);
      }
    }

    return json({ error: 'Not found' }, 404, cors);
  }
};
