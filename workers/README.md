# Rythm shared music service

This Cloudflare Worker is deployed once for the whole Rythm app. Visitors do not enter provider credentials or usernames.

## What it provides

- `/jamendo`: forwards safe read-only track-search/chart parameters and adds the Jamendo Client ID from a private Worker secret.
- `/listenbrainz/lookup`: performs an authenticated recording metadata lookup with one shared ListenBrainz token. It returns MBIDs/metadata only, never audio.
- `/musicbrainz`: adds the descriptive User-Agent and throttles requests in the Worker isolate.
- `/health`: reports which shared integrations are configured, without revealing secret values.

## One-time setup

1. Create a Jamendo developer account at https://devportal.jamendo.com/signup and register an application for Rythm. Keep the resulting Client ID private; do not paste it into GitHub files or the public app.
2. Optional: create or sign in to one ListenBrainz account at https://listenbrainz.org and copy its user token from https://listenbrainz.org/settings/. This token is used only for metadata lookup; it does not give Rythm access to music audio.
3. In Cloudflare, create an application using **GitHub**, then select `shawnpita/rythm`. Configure it as follows:
   - Project name: `rythm` (must match `name` in `wrangler.toml`).
   - Root directory: repository root.
   - Build command: leave blank.
   - Deploy command: `npx wrangler deploy`.
   - Preview builds: disabled for the initial deployment.
   - Cloudflare Access protection: disabled; Rythm listeners must be able to reach the public API.
   Then select **Save and Deploy**. Cloudflare will connect the repository and deploy `workers/music-proxy.js` using the committed Wrangler configuration.
4. Open the deployed Worker in Cloudflare, then go to **Settings → Variables and Secrets**. Add:
   - Secret `JAMENDO_CLIENT_ID` — required for Jamendo.
   - Secret `LISTENBRAINZ_USER_TOKEN` — optional; enables the shared ListenBrainz identity lookup.
   - Plain-text variable `MUSICBRAINZ_USER_AGENT` = `Rythm/1.0 (https://shawnpita.github.io/rythm/)`.
   - Plain-text variable `ALLOWED_ORIGIN` = `https://shawnpita.github.io`.
5. Copy the deployed Worker URL. It will be on the `workers.dev` domain, with the Worker name `rythm`. The URL is public, not a secret.
6. Set that URL once in `runtime-config.js` as `PROXY_BASE_URL`. This single public configuration is used by every Rythm visitor.
7. Visit the Worker URL followed by `/health`. It should return `musicbrainz: true`, `jamendo: true` after adding the Jamendo secret, and `listenbrainz: true` only when the optional ListenBrainz token is configured.

## Security and terms

- Never commit Jamendo or ListenBrainz tokens into GitHub or `runtime-config.js`.
- Confirm Jamendo's current API terms and each track's Creative Commons licence before use or redistribution. Commercial use may require a separate agreement.
- ListenBrainz is a recording metadata lookup in Rythm, not an audio source.
- MusicBrainz requests are routed through the Worker with the application's descriptive User-Agent and throttling.
- The Worker does not proxy audio files: audio continues to stream directly from the providers.
- No paid database, R2 bucket, or paid proxy is required for this setup.
