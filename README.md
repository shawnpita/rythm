# Rythm

**Rythm is an SP-Flow app, designed by shawnpita.**

Rythm is a serverless, browser-first music PWA. It is designed to be hosted as static files on GitHub Pages. There is no Rythm backend and no user account is required.

## Included in this starter build

- Audius-powered discovery and full-track streaming for artist-approved streamable uploads. Public read endpoints are used without embedding a private API secret.
- Optional ListenBrainz public listening-history discovery. It supplies track and artist metadata only; Rythm searches its playable providers for a complete version instead of treating ListenBrainz as an audio host. API availability and rate limits are controlled by Audius.
- Jamendo discovery and weekly popularity charts. Your own Jamendo read-API client ID must be added under Providers; it is stored locally in the browser. Jamendo's published free API terms limit use to non-commercial applications; seek a separate agreement before monetising or using this in a commercial product.
- Internet Archive discovery for items whose item-level metadata provides an explicit public-domain, CC BY or CC BY-SA licence. The source page and licence URL are preserved with each track.
- Live internet radio discovery through Radio Browser. Results are filtered to HTTPS, non-HLS station URLs because browser playback support varies by format.
- A persistent audio player with play/pause, previous/next, seek, volume, shuffle, repeat, likes and a queue.
- Local playlists, liked tracks, recently played items and imported audio files stored in IndexedDB.
- Export/import of a JSON backup for likes and playlists. Audio files themselves are not included in that backup.
- Track downloads only when the provider explicitly permits them: Audius download flags, Jamendo `audiodownload_allowed`, or the Internet Archive item licence allowlist. Downloads remain subject to source availability and browser support.
- A web app manifest and service worker that cache the application shell, not third-party music streams.

## Offline behaviour

The app shell can open offline after it has been cached. Imported local audio files remain available on the device while browser storage is retained. Audius, Jamendo streams and live radio require an internet connection. Internet Archive streams also require internet access. This build does not cache Audius streams for offline listening. Local library data and playlists are stored only in the current browser profile; there is no cross-device sync.

## Deploy on GitHub Pages

1. Open **Settings → Pages** in the `rythm` repository.
2. Choose **Deploy from a branch**.
3. Select `main` and the `/ (root)` folder, then save.
4. The project URL will be `https://shawnpita.github.io/rythm/` once Pages is enabled and deployment completes.

All app asset paths, manifest URLs and the service worker are relative so the project works from the repository subpath. For local testing, run `python3 -m http.server` from this folder and open `http://localhost:8000`.

## Files and service-worker updates

The service worker is `sw.js`. When changing cached app assets, increment the `V` cache version in that file so installed copies fetch the new files.

## Current scope

This is an early functional foundation, not a complete commercial Spotify replacement. It does not provide Spotify's licensed catalogue, cloud accounts, cross-device sync, full artist/album pages, recommendations tailored to a user profile, or guaranteed playback for every radio station. Jamendo requires the user's own free client ID; SoundCloud requires confidential OAuth credentials and therefore is not wired into this static-only build. YouTube API content is not extracted or downloaded. Music availability, streaming permissions, download permissions and API limits remain provider-dependent.

## Share target and sound output

On supported installed Android Chromium PWAs, Rythm is registered as a share target for audio files. Support depends on the operating system and sending app; some shares contain only a URL or text. Incoming audio files are stored locally in IndexedDB and are not uploaded. iOS and desktop share-sheet behaviour varies.

The player includes a Web Audio equalizer with Jazz, Classical, Pop, Trap, R&B, Rock and Acoustic presets, individual EQ bands, bass, treble, stereo width and balance. Browsers may restrict processing of cross-origin streams; imported local files are the most reliable source for effects.

Search uses a multi-provider resolver for direct full-track audio from Audius, Jamendo, Internet Archive, Openverse and Wikimedia Commons. Apple/iTunes is preview-only. MusicBrainz and ListenBrainz are metadata sources, never audio streams. MP3Juice-style scraping and YouTube audio extraction are not used; those methods can enable unauthorised copies. Non-downloadable sources remain playable only where their provider permits playback, and only provider-authorised tracks expose download controls.


## Full-track resolver and music availability

Search is routed through the `StreamResolver` in `streaming/stream-resolver.js`. Providers return stream candidates rather than navigation links. Rythm checks title, artist, ISRC when available and duration before exposing a result as **Full**. A candidate that fails matching is rejected and logged with a reason. The resolver keeps alternate verified stream URLs so playback can try another provider if the first URL fails.

### Provider order and limits

1. **Audius** — public read/search and artist-approved streams. Host discovery is attempted first; a standard public API host is retained as fallback.
2. **Jamendo** — Creative Commons tracks. The optional Client ID is entered in Providers and stored locally. Jamendo's API is free for non-commercial use under its current terms; commercial use is not included.
3. **Internet Archive** — only files with an allowed item-level public-domain / CC BY / CC BY-SA licence and a valid runtime are candidates. File byte size is never treated as duration.
4. **Openverse** — anonymous audio search is used for music-category CC BY, CC BY-SA, CC0 and public-domain results. Anonymous API access is rate-limited.
5. **Wikimedia Commons** — freely licensed audio files with an explicit licence and parsed duration.
6. **iTunes** — preview-only fallback. A preview is labelled **Preview** and is never represented as a complete song.

ListenBrainz recent listening history and MusicBrainz recording metadata provide identity/discovery only. Neither service supplies audio streams. ListenBrainz's current metadata lookup endpoint requires a user token; Rythm does not require one for its public recent-listens feature. MusicBrainz requests are throttled to no more than one request per second per browser session and cached for seven days. For a descriptive MusicBrainz User-Agent, deploy `workers/music-proxy.js` on a free Cloudflare Workers plan and enter its URL in Providers. Browser JavaScript cannot reliably override the browser's User-Agent header.

### Search latency and alternate versions

- Identity metadata is requested in parallel with playable catalogues and has a short time budget. A slow MusicBrainz response no longer delays the first catalogue results.
- Providers fail independently. The direct-audio catalogue fan-out has a 4.5-second provider deadline; identity metadata has a 1.8-second budget in parallel. When a plain-text query resolves to an artist only after identity lookup, empty direct-stream provider searches are retried once with canonical artist/title metadata. The Apple preview fallback is capped at 2.5 seconds and only runs if neither exact tracks nor alternate versions were found. Search responses are cached in memory for 90 seconds (empty results for 15 seconds), and identical requests share one in-flight search.
- Exact recordings remain separate from alternate edits. Remixes, covers, live versions, acoustic takes, instrumental arrangements, slowed/reverb and sped-up edits appear in **Other versions & edits** only when Rythm has a direct audio URL and the title/artist evidence is strong enough. They are not labelled as the original studio master.
- SoundCloud's current developer API documents AAC HLS custom-player streams. However, its terms restrict using SoundCloud uploads in a multi-service on-demand listening service unless that use is explicitly licensed. Rythm therefore keeps SoundCloud native streaming inactive until SoundCloud approves the app. See the [SoundCloud API access process](https://help.soundcloud.com/hc/en-us/articles/115003446727-SoundCloud-Public-APIs).
- YouTube and YouTube Music are not used as audio-only sources. Rythm does not extract audio from video players.

### Matching and playback

- Normalize accents, punctuation, remaster suffixes and featured-artist markers.
- Require a strong artist and title match, unless an exact ISRC match is available.
- Require a full-track candidate to be at least 30 seconds.
- When both durations exist, require a difference of no more than 3 seconds.
- When a source does not report duration, require near-exact title and artist identity.
- Explicit 30-second previews are accepted only in the preview fallback stage.
- Stream errors advance to the next verified candidate. Media Session exposes play/pause, previous/next and seek actions where the browser/OS supports them.

### Apple MusicKit and SoundCloud access

Rythm integrates Apple Music with MusicKit on the Web. The catalogue is searchable from the browser; full playback requires the visitor to authorize Rythm in that browser and have an eligible Apple Music subscription. No Apple device is needed to run the website player. The app owner must enroll in the Apple Developer Program and create a MusicKit private key using Apple's web developer portal. The Worker signs short-lived ES256 developer tokens and never exposes the private key to the browser. Apple Developer Program web enrollment requires an Apple Account with two-factor authentication and costs 99 USD per year (or local pricing where available). An Apple device is not required to complete web enrollment.

Configure these as **Cloudflare Worker secrets**, not GitHub files or client-side variables:

- `APPLE_MUSICKIT_KEY_ID` — the MusicKit key ID.
- `APPLE_MUSICKIT_TEAM_ID` — the Apple Developer Team ID.
- `APPLE_MUSICKIT_PRIVATE_KEY_P8` — the complete PEM contents of the downloaded `.p8` private key.

Apple's current country availability list includes Apple Music in Uganda. Rythm defaults to the `ug` storefront; catalogue search and full playback still depend on catalogue and subscription availability.

The SoundCloud connector uses SoundCloud's documented AAC HLS transcodes and a custom Rythm player. It is deliberately locked until SoundCloud gives written permission for Rythm's specific multi-catalogue on-demand use. API credentials by themselves do not grant that permission. SoundCloud currently requires Artist Pro to register API apps; request written content-use approval before paying for Artist Pro, because these are separate requirements. After approval and app registration, configure the Worker secrets `SOUNDCLOUD_CLIENT_ID`, `SOUNDCLOUD_CLIENT_SECRET`, `SOUNDCLOUD_MULTI_CATALOGUE_APPROVED=true`, and `SOUNDCLOUD_MULTI_CATALOGUE_LICENSE_REFERENCE` using the written approval reference. The Worker refuses to return streams until both the approval flag and license reference are present.

SoundCloud entries are session-only: Rythm does not save them to persistent likes, playlists, history, downloads or offline cache. The search result and Now Playing screen show the uploader, SoundCloud logo and original track link.

### One native player

Search results are playable only when Rythm receives a direct HTTP(S) audio URL from a connected catalogue. Those streams use the same HTML audio element, queue, seek bar, volume, mute, Media Session and equalizer path. Provider iframes and video players are not inserted into Now Playing. A SoundCloud track URL can be pasted to help identify its title and artist, but it is not played as an embedded fallback. YouTube, TikTok, Spotify and Bandcamp links are not treated as audio streams.

### Attribution, licensing and exclusions

Rythm only plays direct media URLs returned by connected catalogues. Provider/creator attribution and licence URLs are retained with each result, and download controls appear only when a provider exposes a specific download permission. Full-length access to every mainstream commercial recording cannot be provided through free public APIs: labels and services control those rights. FMA does not allow hotlinking and requires approval before app developers forward search queries or scrape its results, so it is not used as a streaming provider. No MP3Juice-style scraping, unofficial downloader or DRM bypass is used.

### Configuration

GitHub Pages does not load `.env` files at runtime. `.env.example` documents the optional provider/proxy settings; Jamendo remains configurable through the in-app Providers page, and the MusicBrainz Worker URL is stored locally. Core Audius, Openverse, Wikimedia and eligible Archive discovery does not require a paid API key.


## Current full-track search implementation

The Search page routes through `StreamResolver` (`streaming/stream-resolver.js`). It looks up recording identity with MusicBrainz where available, searches the direct-stream providers in priority order and keeps alternate verified stream URLs for failover. Matching checks normalized title and artist, ISRC where a provider exposes it, and runtime. Full candidates must be at least 30 seconds; known durations must be within ±3 seconds. Candidates with unknown runtime need near-exact identity. Rejected candidates are logged with a reason.

Full-track providers are Audius, Jamendo, Internet Archive, Openverse and Wikimedia Commons. Openverse anonymous search is rate-limited and restricted to CC BY, CC BY-SA, CC0 and public-domain audio. Wikimedia results require explicit permissive licence metadata and a parsed runtime. Apple/iTunes is a clearly marked short-preview fallback only. No provider result that is just an external platform link is treated as playable.

ListenBrainz is used for public listening history only. Its current metadata lookup endpoint requires a user token, so anonymous identity lookup uses MusicBrainz instead. MusicBrainz requests are throttled to one per second and cached in IndexedDB for seven days. For a descriptive User-Agent, deploy `workers/music-proxy.js` on the free Cloudflare Workers plan and save its URL in Providers. GitHub Pages does not load `.env` files directly; `.env.example` is a reference for the optional Worker/environment configuration.

The service worker caches the app shell and new ES modules, upgrades the existing IndexedDB database to version 3, and deliberately bypasses media Range requests so seeking uses the provider's native partial-content handling. Audio is not precached or cached by the service worker. The queue is a responsive drawer with backdrop, close button and Escape dismissal.

Run the dependency-free tests with Node.js:

```sh
npm test
```


## One-time shared provider configuration

Rythm no longer asks each listener to configure Jamendo, ListenBrainz or the MusicBrainz proxy. The app reads one public Worker URL from `runtime-config.js`; provider credentials remain private as Cloudflare Worker secrets. Follow `workers/README.md` once for the app.

Jamendo uses the shared `JAMENDO_CLIENT_ID` secret for non-commercial Creative Commons catalogue search and weekly charts. ListenBrainz uses an optional shared `LISTENBRAINZ_USER_TOKEN` only for recording metadata/MBID lookup; listeners never enter usernames or tokens. MusicBrainz requests go through the same Worker with the application's descriptive User-Agent. None of these services provides audio to the player: only the approved streaming catalogues do that.

Do not commit provider credentials to GitHub. The public `runtime-config.js` contains only the Worker URL, not secrets.
