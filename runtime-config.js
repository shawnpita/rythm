// Public app-wide configuration. Never put API credentials or user tokens in this file.
window.RYTHM_CONFIG = Object.freeze({
  // Set once after deploying workers/music-proxy.js. This is the shared URL for every Rythm user.
  PROXY_BASE_URL: '',
  AUDIUS_APP_NAME: 'Rythm'
});
