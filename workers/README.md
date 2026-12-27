# Rythm shared music service

This Cloudflare Worker is deployed once for the whole Rythm app. Visitors do not enter provider credentials or usernames.

## What it provides

- `/jamendo`: forwards safe read-only track-search/chart parameters and adds the Jamendo Client ID from a private Worker secret.
- `/listenbrainz/lookup`: performs an authenticated recording metadata lookup with one shared ListenBrainz token. It returns MBIDs/metadata only, never audio.
- `/musicbrainz`: adds the descriptive User-Agent and sends every visitor's lookup through one global SQLite-backed Durable Object queue, spaced at 1.2 seconds per request.
- `/youtube-music/search`: searches the public YouTube Music catalogue without user sign-in and returns song metadata plus video IDs for playback through YouTube's official embedded player. Search responses are cached for five minutes. Rythm does not extract, proxy, download, or re-host YouTube audio.
- `/health`: reports configured integrations without revealing secrets. `musicbrainz_global_rate_limiter: true` confirms the shared Durable Object binding is deployed.

## One-time setup

1. Create a Jamendo developer account at https://devportal.jamendo.com/signup and register an application for Rythm. Keep the resulting Client ID private; do not paste it into GitHub files or the public app.
2. Optional: create or sign in to one ListenBrainz account at https://listenbrainz.org and copy its user token from https://listenbrainz.org/settings/. This token is used only for metadata lookup; it does not give Rythm access to music audio.
3. In Cloudflare, create an application using **GitHub**, then select `shawnpita/rythm`. Configure it as follows:
   - Project name: `rythm` (must match `name` in `wrangler.toml`).
   - Root directory: repository root.
   - Build command: leave blank.
   - Deploy command: `npx wrangler deploy`.
   - Preview builds: disabled.
   - Cloudflare Access protection: disabled; Rythm listeners must be able to reach the public API.
   Then select **Save and Deploy**. Cloudflare connects the repository and deploys `workers/music-proxy.js` using the committed Wrangler configuration.
4. The non-secret Worker settings are already defined in `wrangler.toml`:
   - `MUSICBRAINZ_USER_AGENT` = `Rythm/1.0 (https://shawnpita.github.io/rythm/)`.
   - `ALLOWED_ORIGIN` = `https://shawnpita.github.io`.
5. In Cloudflare, open the deployed Worker, then go to **Settings → Variables and Secrets**. Add:
   - Secret `JAMENDO_CLIENT_ID` — required for Jamendo.
   - Secret `LISTENBRAINZ_USER_TOKEN` — optional; enables the shared ListenBrainz identity lookup.
   Use the **Secret** type for both. Do not store these values in build variables, GitHub files, or `runtime-config.js`. Select **Deploy** after saving the secrets.
6. The app-wide public Worker URL is set in `runtime-config.js` as `PROXY_BASE_URL`. Every Rythm visitor uses that same service; no listener needs to configure credentials.
7. Visit the Worker URL followed by `/health`. It should return `musicbrainz: true`, `jamendo: true` after adding the Jamendo secret, and `listenbrainz: true` only when the optional ListenBrainz token is configured.

## YouTube Music search notes

The YouTube Music catalogue adapter uses an undocumented web-client search endpoint. It is metadata discovery only, not an official public YouTube Music API, and may change or be rate-limited without notice. Playback remains in YouTube's official embedded player, which may show YouTube branding, region restrictions, ads, or unavailable-video errors. The adapter does not remove ads, bypass Premium, extract media URLs, or defeat DRM. Keep the public search result count modest and cache results; do not add authenticated cookies or private account data.

## Security and terms

- Never commit Jamendo or ListenBrainz tokens into GitHub or `runtime-config.js`.
- Confirm Jamendo's current API terms and each track's Creative Commons licence before use or redistribution. Commercial use may require a separate agreement.
- ListenBrainz is a recording metadata lookup in Rythm, not an audio source.
- MusicBrainz requests are routed through the Worker with the application's descriptive User-Agent and a single global Durable Object queue. The SQLite-backed Durable Object uses no external database and is available on Cloudflare Workers Free, subject to its published daily request and compute limits.
- The Worker does not proxy audio files: audio continues to stream directly from the providers.
- No paid database, R2 bucket, or paid proxy is required for this setup.
