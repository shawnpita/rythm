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

Search includes Audius, Jamendo, Internet Archive, Apple Music previews and MusicBrainz metadata. Metadata results are not full playable recordings. MP3Juice-style scraping and YouTube audio extraction are not used; those methods can enable unauthorised copies. Non-downloadable sources remain playable only where their provider permits playback, and only provider-authorised tracks expose download controls.
