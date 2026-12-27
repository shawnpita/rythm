# Rythm shared music service

This Cloudflare Worker is deployed once for the whole Rythm app. Visitors do not enter provider credentials or usernames.

## What it provides

- `/jamendo`: forwards safe read-only track-search/chart parameters and adds the Jamendo Client ID from a private Worker secret.
- `/listenbrainz/lookup`: performs an authenticated recording metadata lookup with one shared ListenBrainz token. It returns MBIDs/metadata only, never audio.
- `/musicbrainz`: adds the descriptive User-Agent and sends every visitor's lookup through one global SQLite-backed Durable Object queue, spaced at 1.2 seconds per request.
- `/soundcloud/oembed`, `/youtube/search` and `/youtube-music/search` remain legacy compatibility/metadata routes only. The current Rythm client does not call them and does not embed provider players. Do not enable SoundCloud audio streaming in a multi-catalogue player unless SoundCloud has explicitly approved that use for the Rythm app.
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
   - Secret `YOUTUBE_API_KEY` — optional; enables official YouTube Data API catalogue search.
   Use the **Secret** type for each configured secret. Do not store these values in build variables, GitHub files, or `runtime-config.js`. Select **Deploy** after saving the secrets.
6. The app-wide public Worker URL is set in `runtime-config.js` as `PROXY_BASE_URL`. Every Rythm visitor uses that same service; no listener needs to configure credentials.
7. Visit the Worker URL followed by `/health`. It should return `musicbrainz: true`, `jamendo: true` after adding the Jamendo secret, `listenbrainz: true` only when the optional ListenBrainz token is configured, and `youtube_data_api: true` when the optional YouTube key is configured.

## Optional official YouTube catalogue search

1. In Google Cloud Console, create or select a project and enable **YouTube Data API v3**.
2. Create an API key and restrict it to the YouTube Data API v3. Do not put the key in the website, `runtime-config.js`, or GitHub.
3. Add it to the Rythm Cloudflare Worker as a Secret named `YOUTUBE_API_KEY`, then deploy the Worker.
4. Check `/health` for `youtube_data_api: true`.

The official route calls `search.list` and `videos.list`, verifies that a result is public and embeddable, and returns metadata only. The default search quota is 100 `search.list` calls per day; the Worker caches query results for six hours to reduce repeat usage. The returned video metadata is not consumed by the current Rythm app. Rythm does not use YouTube video as an audio-only playback source.

## YouTube Music search notes

The YouTube Music catalogue adapter is retained as legacy metadata code only. The current app does not call it and does not use its videos for playback.

## Apple MusicKit on the web

Apple Music playback runs in the browser; Rythm does not need an Apple device to use MusicKit. The app owner still needs an Apple Developer account with a MusicKit key. All key management is available from Apple's developer website.

1. Enroll in the Apple Developer Program using your Apple Account and complete its required account verification.
2. Open **Certificates, Identifiers & Profiles** in the Apple Developer website. Create a **Media ID** for Rythm and enable MusicKit for it, then create a **MusicKit private key**.
3. Download the `.p8` file once and keep it private. Record the key ID shown by Apple and the Team ID from Membership.
4. In Cloudflare, open the `rythm` Worker → **Settings → Variables and Secrets**. Add these as **Secrets**:
   - `APPLE_MUSICKIT_KEY_ID`
   - `APPLE_MUSICKIT_TEAM_ID`
   - `APPLE_MUSICKIT_PRIVATE_KEY_P8` — paste the entire PEM text from the downloaded file, including the BEGIN/END lines.
5. Deploy the Worker. Visit `/health` and confirm `apple_musickit: true`.
6. Open Rythm → **Providers** → **Connect Apple Music** in a browser. The browser will handle Apple Music account authorization. Listeners need their own eligible Apple Music subscription for full-length playback.

Do not upload the `.p8` file to GitHub, paste it into chat, or place it in `runtime-config.js`. Apple MusicKit's browser player cannot be routed through Rythm's Web Audio equalizer; other direct-stream sources continue to use the existing Rythm effects.

## SoundCloud custom-player access

SoundCloud's custom player uses the public API's AAC HLS transcoding URLs. SoundCloud currently requires an Artist Pro subscription to register API applications and obtain a Client ID and Client Secret. Its browser app-management page is <https://soundcloud.com/you/apps>. Obtain written approval for Rythm's multi-catalogue on-demand use before paying for Artist Pro, because API registration and content-use permission are separate requirements.

**Important:** Rythm's multi-catalogue on-demand use must be explicitly licensed by SoundCloud. Do not set the approval flag just because an API app has been created. First submit the exact use case using the SoundCloud access process in the Rythm Providers page and obtain written approval that covers searching and streaming multiple creators' public tracks alongside other catalogues in a custom HLS player.

Only after receiving that written approval, add these Cloudflare Worker secrets:

- `SOUNDCLOUD_CLIENT_ID`
- `SOUNDCLOUD_CLIENT_SECRET`
- `SOUNDCLOUD_MULTI_CATALOGUE_APPROVED` = `true`
- `SOUNDCLOUD_MULTI_CATALOGUE_LICENSE_REFERENCE` = the reference/identifier of SoundCloud's written approval

Deploy the Worker and check `/soundcloud/status` for `ready: true`. The route uses application-level OAuth client credentials for public resources and only returns streams SoundCloud marks playable. AAC HLS is preferred; it does not download or persist SoundCloud audio. Rythm retains SoundCloud attribution (uploader, logo and original permalink) in results and Now Playing, and leaves SoundCloud items out of durable likes, playlists, recent history, downloads and offline storage. The access token and its single-use refresh token are stored in the shared global MusicBrainz Durable Object, so all Worker isolates reuse one application token instead of separately requesting new credentials.

## Security and terms

- Never commit Jamendo, ListenBrainz, SoundCloud or YouTube API credentials into GitHub or `runtime-config.js`.
- Confirm Jamendo's current API terms and each track's Creative Commons licence before use or redistribution. Commercial use may require a separate agreement.
- ListenBrainz is a recording metadata lookup in Rythm, not an audio source.
- MusicBrainz requests are routed through the Worker with the application's descriptive User-Agent and a single global Durable Object queue. The SQLite-backed Durable Object uses no external database and is available on Cloudflare Workers Free, subject to its published daily request and compute limits.
- The Worker does not proxy audio files: audio continues to stream directly from the providers.
- No paid database, R2 bucket, or paid proxy is required for this setup.
