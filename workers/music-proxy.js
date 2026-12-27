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
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== 'musicbrainz.org' || !url.pathname.startsWith('/ws/2/recording/')) {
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = makeCors(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, cors);

    if (url.pathname === '/health') {
      return json({
        musicbrainz: true,
        musicbrainz_global_rate_limiter: Boolean(env.MUSICBRAINZ_RATE_LIMITER),
        jamendo: Boolean(env.JAMENDO_CLIENT_ID),
        listenbrainz: Boolean(env.LISTENBRAINZ_USER_TOKEN),
        youtube_music_search: true,
        youtube_data_api: Boolean(env.YOUTUBE_API_KEY)
      }, 200, cors, { 'Cache-Control': 'no-store' });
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

      const publicUrl = 'https://soundcloud.com' + target.pathname.replace(/\\/+$/, '');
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
