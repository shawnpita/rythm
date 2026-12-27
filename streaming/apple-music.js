let musicKitInstance = null;
let musicKitPromise = null;
let musicKitScriptPromise = null;
let tokenCache = { value: '', expiresAt: 0 };
let musicAuthorized = false;
let musicKitConfig = { proxyBaseUrl: '', storefront: 'ug' };

function cleanProxy(value = '') {
  return String(value || '').trim().replace(/\/+$/, '');
}

async function loadMusicKitScript() {
  if (window.MusicKit) return window.MusicKit;
  if (!musicKitScriptPromise) {
    musicKitScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-rythm-musickit]');
      const script = existing || document.createElement('script');
      const onLoad = () => {
        if (window.MusicKit) resolve(window.MusicKit);
        else reject(new Error('Apple MusicKit loaded without its JavaScript API.'));
      };
      const onError = () => {
        musicKitScriptPromise = null;
        reject(new Error('Could not load Apple MusicKit. Check your connection and try again.'));
      };
      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });
      if (!existing) {
        script.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
        script.async = true;
        script.dataset.rythmMusickit = 'true';
        document.head.append(script);
      }
    });
  }
  return musicKitScriptPromise;
}

async function getDeveloperToken(proxyBaseUrl) {
  const proxy = cleanProxy(proxyBaseUrl || musicKitConfig.proxyBaseUrl);
  if (!proxy) throw new Error('Rythm’s shared music service URL is not configured.');
  if (tokenCache.value && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.value;

  const response = await fetch(proxy + '/apple/music-token', {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) {
    throw new Error(data.error || 'Apple MusicKit has not been configured on Rythm’s shared service yet.');
  }
  tokenCache = {
    value: String(data.token),
    expiresAt: Number(data.expiresAt) * 1000 || Date.now() + 11 * 60 * 60 * 1000
  };
  return tokenCache.value;
}

export async function getAppleMusicKit({ proxyBaseUrl, storefront = 'ug' } = {}) {
  musicKitConfig = {
    proxyBaseUrl: cleanProxy(proxyBaseUrl || musicKitConfig.proxyBaseUrl),
    storefront: String(storefront || musicKitConfig.storefront || 'ug').toLowerCase()
  };
  if (musicKitInstance) return musicKitInstance;
  if (!musicKitPromise) {
    musicKitPromise = (async () => {
      const [sdk, developerToken] = await Promise.all([
        loadMusicKitScript(),
        getDeveloperToken(musicKitConfig.proxyBaseUrl)
      ]);
      const configuredInstance = await sdk.configure({
        developerToken,
        app: { name: 'Rythm', build: '1.0.0' },
        storefrontId: musicKitConfig.storefront,
        suppressErrorDialog: true
      });
      const instance = configuredInstance || sdk.getInstance();
      if (!instance) throw new Error('Apple MusicKit did not create a player instance.');
      musicKitInstance = instance;
      return instance;
    })().catch(error => {
      musicKitPromise = null;
      throw error;
    });
  }
  return musicKitPromise;
}

function playerFor(instance = musicKitInstance) {
  return instance?.player || instance || null;
}

function numberFrom(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function currentAppleTrackId(track) {
  return String(track?.appleSongId || track?.id || '');
}

export async function authorizeAppleMusic(options = {}) {
  const music = await getAppleMusicKit(options);
  if (typeof music.authorize !== 'function') {
    throw new Error('This Apple MusicKit version does not expose browser authorization.');
  }
  if (music.isAuthorized !== true && !musicAuthorized) await music.authorize();
  musicAuthorized = true;
  return music;
}

export async function searchAppleMusicTracks(query, options = {}) {
  const term = String(query || '').trim();
  if (!term) return [];
  const music = await getAppleMusicKit(options);
  const storefront = String(options.storefront || musicKitConfig.storefront || 'ug').toLowerCase();
  if (!music.api?.music) throw new Error('Apple Music catalogue search is unavailable in this MusicKit version.');

  const response = await music.api.music(
    '/v1/catalog/' + encodeURIComponent(storefront) + '/search',
    { term, types: ['songs'], limit: 25 }
  );
  const songs = response?.data?.results?.songs?.data ||
    response?.results?.songs?.data ||
    response?.results?.songs ||
    [];
  return (Array.isArray(songs) ? songs : []).map(song => {
    const attributes = song.attributes || {};
    const playParams = attributes.playParams || {};
    const id = String(playParams.id || song.id || '');
    if (!id || playParams.kind && playParams.kind !== 'song') return null;
    const artwork = String(attributes.artwork?.url || '')
      .replace('{w}', '600')
      .replace('{h}', '600');
    const durationMs = Number(attributes.durationInMillis) || 0;
    return {
      id: 'apple-musickit:' + id,
      source: 'apple-musickit',
      appleSongId: id,
      title: String(attributes.name || 'Unknown title'),
      artist: String(attributes.artistName || 'Unknown artist'),
      album: String(attributes.albumName || ''),
      duration: Math.round(durationMs / 1000),
      durationMs,
      art: artwork,
      page: String(attributes.url || ''),
      attribution: 'Apple Music catalogue',
      isEphemeral: true,
      playable: true,
      isPreview: false
    };
  }).filter(Boolean);
}

export async function playAppleMusicTrack(track, options = {}) {
  const songId = currentAppleTrackId(track);
  if (!songId) throw new Error('This Apple Music result has no catalogue song ID.');
  const music = await getAppleMusicKit(options);
  if (music.isAuthorized !== true && !musicAuthorized) await authorizeAppleMusic(options);
  if (typeof music.setQueue === 'function') {
    const queue = await music.setQueue({ song: songId });
    const player = playerFor(music);
    if (player?.prepareToPlay && queue?.nextPlayableItem) {
      await player.prepareToPlay(queue.nextPlayableItem);
    }
  } else if (music.player?.setQueue) {
    await music.player.setQueue({ song: songId });
  } else {
    throw new Error('This Apple MusicKit version cannot create a song queue.');
  }
  const player = playerFor(music);
  if (typeof music.play === 'function') await music.play();
  else if (typeof player?.play === 'function') await player.play();
  else throw new Error('Apple MusicKit could not start playback.');
  return getAppleMusicSnapshot();
}

export async function resumeAppleMusic() {
  const music = musicKitInstance;
  const player = playerFor(music);
  if (typeof music?.play === 'function') return music.play();
  if (typeof player?.play === 'function') return player.play();
  throw new Error('Apple MusicKit is not ready to resume.');
}

export async function pauseAppleMusic() {
  const music = musicKitInstance;
  const player = playerFor(music);
  if (typeof music?.pause === 'function') return music.pause();
  if (typeof player?.pause === 'function') return player.pause();
}

export async function stopAppleMusic() {
  const music = musicKitInstance;
  const player = playerFor(music);
  try {
    if (typeof music?.stop === 'function') await music.stop();
    else if (typeof player?.stop === 'function') await player.stop();
    else if (typeof player?.pause === 'function') await player.pause();
  } catch {}
}

export async function seekAppleMusic(seconds) {
  const player = playerFor();
  const target = numberFrom(seconds);
  const music = musicKitInstance;
  if (typeof music?.seekToTime === 'function') return music.seekToTime(target);
  if (typeof player?.seekToTime === 'function') return player.seekToTime(target);
  if (player && 'playbackTime' in player) {
    player.playbackTime = target;
    return;
  }
  if (player && 'currentPlaybackTime' in player) {
    player.currentPlaybackTime = target;
    return;
  }
  throw new Error('Apple MusicKit does not expose seeking in this browser.');
}

export function setAppleMusicVolume(value) {
  const music = musicKitInstance;
  const player = playerFor(music);
  const volume = Math.max(0, Math.min(1, Number(value) || 0));
  if (player && 'volume' in player) player.volume = volume;
  else if (music && 'volume' in music) music.volume = volume;
}

export function getAppleMusicSnapshot() {
  const music = musicKitInstance;
  const player = playerFor(music);
  const state = player?.playbackState ?? music?.playbackState;
  const playingState = music?.PlaybackStates?.playing ?? window.MusicKit?.PlaybackStates?.playing;
  return {
    currentTime: numberFrom(player?.currentPlaybackTime ?? player?.playbackTime ?? music?.currentPlaybackTime),
    duration: numberFrom(player?.currentPlaybackDuration ?? music?.currentPlaybackDuration ??
      (Number(music?.nowPlayingItem?.attributes?.durationInMillis) / 1000)),
    isPlaying: player?.isPlaying === true || music?.isPlaying === true || state === playingState ||
      String(state || '').toLowerCase() === 'playing'
  };
}

export function isAppleMusicReady() {
  return !!musicKitInstance;
}

export function isAppleMusicPlaying() {
  return getAppleMusicSnapshot().isPlaying;
}
