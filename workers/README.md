# Rythm shared music service (free setup)

This Worker is deployed once for the whole Rythm app. Visitors do not enter provider credentials or usernames.

## What it provides

- `/jamendo`: forwards safe read-only track-search/chart parameters and adds the Jamendo Client ID from a private Worker secret.
- `/listenbrainz/lookup`: performs the authenticated recording metadata lookup with one shared ListenBrainz token. It returns MBIDs/metadata only, never audio.
- `/musicbrainz`: adds the descriptive User-Agent and throttles requests in the Worker isolate.
- `/health`: reports which shared integrations are configured, without revealing secret values.

## One-time setup

1. Create a Jamendo developer account at https://devportal.jamendo.com/signup and register an application whose description contains https://shawnpita.github.io/rythm/. Jamendo's free API access is for non-commercial use. Keep the resulting Client ID private; do not paste it into GitHub files or the public app.
2. Optional: create/sign in to one ListenBrainz account at https://listenbrainz.org and copy its user token from https://listenbrainz.org/settings/. This token is used only for the metadata lookup endpoint; it does not grant Rythm any music audio.
3. Open https://dash.cloudflare.com/ and create a Worker named `rythm-music-api`. Choose the option to edit its code and paste the contents of this file, then Deploy.
4. In the Worker settings, add these secrets:
   - `JAMENDO_CLIENT_ID` — the Client ID from the Jamendo Developer Portal (required for Jamendo).
   - `LISTENBRAINZ_USER_TOKEN` — the token from ListenBrainz (optional; MusicBrainz fallback still works without it).
5. Add these plain-text variables:
   - `MUSICBRAINZ_USER_AGENT` = `Rythm/1.0 (https://shawnpita.github.io/rythm/)`
   - `ALLOWED_ORIGIN` = `https://shawnpita.github.io`
6. Copy the Worker URL, normally `https://rythm-music-api.<your-account-subdomain>.workers.dev`, and send that URL back. It is not secret. It will be set once in `runtime-config.js` and used by every visitor.
7. Visit the Worker URL plus `/health`. It should return `musicbrainz: true`, `jamendo: true` after adding the Jamendo secret, and `listenbrainz: true` only if you added the optional ListenBrainz token.

No paid API subscription, database, R2 bucket or paid proxy is required for this setup. Cloudflare's free Worker plan currently includes 100,000 requests per day; if the app exceeds the free allowance, requests may be limited until the quota resets. Keep an eye on the Cloudflare dashboard.

## Security and terms

- Never commit Jamendo or ListenBrainz tokens into GitHub or `runtime-config.js`.
- Jamendo API use is free for non-commercial applications under its current terms; commercial use requires a separate arrangement. Each Jamendo result remains subject to its own Creative Commons licence.
- ListenBrainz is only a recording metadata lookup in Rythm, not an audio source.
- MusicBrainz requests are throttled and carry the application's descriptive User-Agent.
- The Worker has no audio proxy endpoint: audio files continue to stream directly from their providers.
