let lastMusicBrainzRequest = 0;
let requestQueue = Promise.resolve();

function corsHeaders(origin, allowedOrigin) {
  const allow = !allowedOrigin || origin === allowedOrigin ? (origin || '*') : allowedOrigin;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env.ALLOWED_ORIGIN || 'https://shawnpita.github.io');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' || url.pathname !== '/musicbrainz') {
      return new Response('Not found', { status: 404, headers: cors });
    }
    const path = url.searchParams.get('path') || '';
    if (!path.startsWith('/ws/2/recording/')) {
      return new Response('Only MusicBrainz recording lookups are allowed', { status: 400, headers: cors });
    }
    const target = new URL(path, 'https://musicbrainz.org');
    if (target.origin !== 'https://musicbrainz.org') {
      return new Response('Invalid target', { status: 400, headers: cors });
    }

    const run = async () => {
      const delay = Math.max(0, 1100 - (Date.now() - lastMusicBrainzRequest));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      lastMusicBrainzRequest = Date.now();
      return fetch(target, {
        headers: {
          Accept: 'application/json',
          'User-Agent': env.MUSICBRAINZ_USER_AGENT || 'Rythm/1.0 (https://shawnpita.github.io/rythm/)'
        }
      });
    };
    const responsePromise = requestQueue.then(run);
    requestQueue = responsePromise.catch(() => {});
    const response = await responsePromise;
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    headers.set('Cache-Control', 'public, max-age=3600');
    return new Response(response.body, { status: response.status, headers });
  }
};
