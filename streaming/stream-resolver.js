import {
  compareCandidates,
  scoreCandidate,
  scoreRelatedVersion,
  scorePlatformAlternative,
  normalizeMusicText,
  parseMusicQuery
} from './matching.js';

const SEARCH_CACHE_TTL_MS = 90_000;
const EMPTY_CACHE_TTL_MS = 15_000;
const MAX_SEARCH_CACHE_ENTRIES = 30;

function fallbackIdentity(query) {
  const parsed = typeof query === 'object' && query ? query : parseMusicQuery(query);
  return {
    mbid: '',
    rawQuery: parsed.rawQuery || String(query || '').trim(),
    title: String(parsed.title || '').trim(),
    artist: String(parsed.artist || '').trim(),
    album: String(parsed.album || '').trim(),
    durationMs: 0,
    isrcs: [],
    coverArtUrl: '',
    urls: [],
    identitySource: 'query'
  };
}

function deadline(promise, ms, label = 'Request') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' timed out')), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function trackFromCandidate(candidate, canonical, candidates) {
  const sourceTrack = candidate.track || {};
  const url = candidate.streamUrl || sourceTrack.url || '';
  return {
    ...sourceTrack,
    id: sourceTrack.id || candidate.id || candidate.providerId + ':' + normalizeMusicText(candidate.title || canonical.title),
    source: candidate.providerId || sourceTrack.source || 'unknown',
    title: candidate.title || sourceTrack.title || canonical.title,
    artist: candidate.artist || sourceTrack.artist || canonical.artist || 'Unknown artist',
    album: candidate.album || sourceTrack.album || canonical.album || '',
    art: candidate.art || sourceTrack.art || canonical.coverArtUrl || '',
    duration: candidate.durationMs ? Math.round(candidate.durationMs / 1000) : (canonical.durationMs ? Math.round(canonical.durationMs / 1000) : 0),
    durationMs: candidate.durationMs || sourceTrack.durationMs || canonical.durationMs || null,
    url,
    download: candidate.downloadUrl || sourceTrack.download || '',
    license: candidate.license || sourceTrack.license || '',
    licenseUrl: candidate.licenseUrl || sourceTrack.licenseUrl || '',
    attribution: candidate.attribution || sourceTrack.attribution || candidate.providerId || 'Music provider',
    page: candidate.pageUrl || sourceTrack.page || '',
    isPreview: candidate.isPreview === true || sourceTrack.isPreview === true,
    youtubeVideoId: candidate.youtubeVideoId || sourceTrack.youtubeVideoId || '',
    embedUrl: candidate.embedUrl || sourceTrack.embedUrl || '',
    embedProvider: candidate.embedProvider || sourceTrack.embedProvider || '',
    embedHeight: candidate.embedHeight || sourceTrack.embedHeight || 0,
    embedNote: candidate.embedNote || sourceTrack.embedNote || '',
    playable: !!url || !!candidate.youtubeVideoId || !!sourceTrack.youtubeVideoId || !!candidate.embedUrl || !!sourceTrack.embedUrl,
    versionType: candidate.versionType || '',
    matchScore: candidate.match?.score || 0,
    matchDetails: candidate.match || null,
    youtubeFallbacks: candidates
      .filter(item => item.youtubeVideoId || item.track?.youtubeVideoId)
      .map(item => ({
        videoId: item.youtubeVideoId || item.track?.youtubeVideoId,
        title: item.title || item.track?.title || canonical.title,
        artist: item.artist || item.track?.artist || canonical.artist,
        durationMs: item.durationMs || 0
      })),
    streamCandidates: candidates.map(item => ({
      providerId: item.providerId,
      streamUrl: item.streamUrl || item.track?.url || '',
      youtubeVideoId: item.youtubeVideoId || item.track?.youtubeVideoId || '',
      embedUrl: item.embedUrl || item.track?.embedUrl || '',
      embedProvider: item.embedProvider || item.track?.embedProvider || '',
      durationMs: item.durationMs,
      quality: item.quality,
      isPreview: item.isPreview,
      license: item.license,
      attribution: item.attribution,
      pageUrl: item.pageUrl,
      downloadUrl: item.downloadUrl
    }))
  };
}

function candidateForMatching(candidate) {
  const sourceTrack = candidate.track || {};
  const videoId = candidate.youtubeVideoId || sourceTrack.youtubeVideoId || '';
  return {
    ...sourceTrack,
    ...candidate,
    title: candidate.title || sourceTrack.title || '',
    artist: candidate.artist || sourceTrack.artist || '',
    streamUrl: candidate.streamUrl || sourceTrack.url || (videoId ? 'youtube-embed:' + videoId : '') || (candidate.embedUrl || sourceTrack.embedUrl ? 'official-embed:' + (candidate.embedUrl || sourceTrack.embedUrl) : ''),
    durationMs: candidate.durationMs || sourceTrack.durationMs || 0,
    isrc: candidate.isrc || sourceTrack.isrc || ''
  };
}

function groupCandidates(candidates, canonical, related = false) {
  const groups = new Map();
  for (const candidate of candidates) {
    const title = candidate.title || candidate.track?.title || canonical.title;
    const artist = candidate.artist || candidate.track?.artist || canonical.artist;
    const key = normalizeMusicText(title + '|' + artist + (related ? '|' + (candidate.versionType || '') : ''));
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candidate);
  }
  return [...groups.values()]
    .map(group => {
      group.sort(compareCandidates);
      return trackFromCandidate(group[0], canonical, group);
    })
    .sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));
}

export class StreamResolver {
  constructor({
    identityLookup,
    providers = [],
    previewProvider = null,
    onReject = () => {},
    identityTimeoutMs = 1_800,
    providerTimeoutMs = 4_500,
    previewTimeoutMs = 2_500
  } = {}) {
    this.identityLookup = identityLookup;
    this.providers = [...providers].sort((a, b) => a.priority - b.priority);
    this.previewProvider = previewProvider;
    this.onReject = onReject;
    this.identityTimeoutMs = identityTimeoutMs;
    this.providerTimeoutMs = providerTimeoutMs;
    this.previewTimeoutMs = previewTimeoutMs;
    this.cache = new Map();
    this.inFlight = new Map();
  }

  async search(query) {
    const parsed = typeof query === 'object' && query ? { ...query } : parseMusicQuery(query);
    const rawQuery = String(parsed.rawQuery || query || '').trim();
    if (!rawQuery) return { canonical: fallbackIdentity(parsed), tracks: [], variants: [], previews: [], status: [] };

    const cacheKey = normalizeMusicText(rawQuery);
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey);

    const pending = this.searchUncached(parsed, rawQuery).then(value => {
      const ttl = value.tracks.length || value.variants.length || value.previews.length
        ? SEARCH_CACHE_TTL_MS
        : EMPTY_CACHE_TTL_MS;
      this.cache.set(cacheKey, { value, expiresAt: Date.now() + ttl });
      while (this.cache.size > MAX_SEARCH_CACHE_ENTRIES) {
        this.cache.delete(this.cache.keys().next().value);
      }
      return value;
    }).finally(() => this.inFlight.delete(cacheKey));

    this.inFlight.set(cacheKey, pending);
    return pending;
  }

  async searchUncached(parsedQuery, rawQuery) {
    const requestedIdentity = fallbackIdentity({ ...parsedQuery, rawQuery });
    let canonical = requestedIdentity;
    const status = [];

    // Start identity and catalogue requests together. Metadata improves matching,
    // but a slow identity service must never hold the playable catalogues hostage.
    const identityController = new AbortController();
    const identitySignal = AbortSignal.any
      ? AbortSignal.any([identityController.signal, AbortSignal.timeout(this.identityTimeoutMs)])
      : AbortSignal.timeout(this.identityTimeoutMs);

    const identityTask = this.identityLookup
      ? deadline(
          this.identityLookup({ ...parsedQuery, rawQuery }, { signal: identitySignal }),
          this.identityTimeoutMs,
          'Recording identity lookup'
        ).then(identity => identity?.title ? identity : null).catch(error => {
          status.push('Identity lookup skipped: ' + (error?.message || 'unavailable'));
          return null;
        })
      : Promise.resolve(null);

    const providerQuery = [requestedIdentity.artist, requestedIdentity.title].filter(Boolean).join(' ') || rawQuery;
    const providerTasks = this.providers.map(provider => deadline(
      Promise.resolve().then(() => provider.search(providerQuery, requestedIdentity)),
      Math.min(Number(provider.timeoutMs) || this.providerTimeoutMs, this.providerTimeoutMs),
      provider.id || 'Music provider'
    ).then(results => ({ provider, results: Array.isArray(results) ? results : [] })));

    const [settledProviders, identity] = await Promise.all([
      Promise.allSettled(providerTasks),
      identityTask
    ]);

    if (identity?.title) {
      canonical = { ...requestedIdentity, ...identity };
      status.push(identity.mbid ? 'Recording identity matched' : 'Recording metadata matched');
    } else {
      status.push('Using the typed title and artist; optional identity metadata was unavailable or slow');
    }

    const exactCandidates = [];
    const relatedCandidates = [];

    const canonicalRetryResults = await Promise.all(settledProviders.map(async settled => {
      if (settled.status !== 'fulfilled') return settled;
      const { provider, results = [] } = settled.value;
      if (results.length || requestedIdentity.artist || !canonical.artist || !canonical.title ||
          !['soundcloud', 'youtube', 'youtube-data'].includes(provider.id)) return settled;
      try {
        const canonicalQuery = [canonical.artist, canonical.title].filter(Boolean).join(' ');
        const retried = await deadline(
          provider.search(canonicalQuery, canonical),
          Math.min(Number(provider.timeoutMs) || this.providerTimeoutMs, 3_500),
          provider.id + ' canonical retry'
        );
        return { status: 'fulfilled', value: { provider, results: Array.isArray(retried) ? retried : [] } };
      } catch (error) {
        status.push(provider.id + ' canonical retry unavailable (' + (error?.message || 'request failed') + ')');
        return { status: 'fulfilled', value: { provider, results: [] } };
      }
    }));

    for (const settled of canonicalRetryResults) {
      if (settled.status !== 'fulfilled') {
        status.push('A music provider is temporarily unavailable (' + (settled.reason?.message || 'request failed') + ')');
        continue;
      }
      const { provider, results = [] } = settled.value;
      let acceptedCount = 0;
      let relatedCount = 0;

      for (const candidate of results || []) {
        const matchCandidate = candidateForMatching(candidate);
        const playable = !!(candidate.streamUrl || candidate.track?.url ||
          candidate.youtubeVideoId || candidate.track?.youtubeVideoId ||
          candidate.embedUrl || candidate.track?.embedUrl);
        const related = scoreRelatedVersion(canonical, matchCandidate);

        // A labelled edit, remix, cover or live take stays in the alternate
        // bucket even when its runtime happens to match the studio recording.
        if (related.accepted && playable) {
          candidate.versionType = related.version.label;
          candidate.versionCode = related.version.code;
          candidate.match = related;
          candidate.providerPriority = provider.priority;
          relatedCandidates.push(candidate);
          relatedCount++;
          continue;
        }

        const match = scoreCandidate(canonical, matchCandidate, matchCandidate.youtubeVideoId
          ? { durationToleranceMs: 12_000 }
          : {});
        candidate.match = match;

        if (match.accepted) {
          candidate.providerPriority = provider.priority;
          exactCandidates.push(candidate);
          acceptedCount++;
        } else {
          const platformAlternative = scorePlatformAlternative(canonical, matchCandidate);
          if (platformAlternative.accepted) {
            candidate.versionType = platformAlternative.version.label;
            candidate.versionCode = platformAlternative.version.code;
            candidate.match = { ...platformAlternative, originalMatch: match };
            candidate.providerPriority = provider.priority;
            relatedCandidates.push(candidate);
            relatedCount++;
            continue;
          }
          this.onReject({
            providerId: provider.id,
            candidate,
            reason: match.rejectionReason || 'not-a-related-version',
            match
          });
        }
      }

      status.push(provider.id + ': ' + acceptedCount + ' exact match(es)' +
        (relatedCount ? ', ' + relatedCount + ' alternate version(s)' : ''));
    }

    const tracks = groupCandidates(exactCandidates, canonical);
    const variants = groupCandidates(relatedCandidates, canonical, true)
      .slice(0, 20);

    // Only hit the preview catalogue when no exact full-length source
    // was found. This avoids an unnecessary request on successful searches.
    let previews = [];
    if (!tracks.length && !variants.length && this.previewProvider) {
      try {
        const previewQuery = [canonical.title, canonical.artist].filter(Boolean).join(' ') || rawQuery;
        const previewResults = await deadline(
          this.previewProvider.search(previewQuery, canonical),
          this.previewTimeoutMs,
          'Preview catalogue'
        );
        previews = (previewResults || []).map(candidate => {
          const matchCandidate = candidateForMatching(candidate);
          matchCandidate.isPreview = candidate.isPreview === true || matchCandidate.isPreview === true;
          candidate.match = scoreCandidate(canonical, matchCandidate);
          return candidate;
        }).filter(candidate => candidate.match.accepted)
          .sort(compareCandidates)
          .map(candidate => trackFromCandidate(candidate, canonical, [candidate]));
      } catch (error) {
        status.push('Preview catalogue unavailable: ' + (error?.message || 'request failed'));
      }
    }

    if (!tracks.length && !variants.length && previews.length) {
      status.push('No verified full-track option found; only short previews are available');
    }

    return { canonical, tracks, variants, previews, status };
  }

  async resolve(track) {
    const title = String(track?.title || '').trim();
    const artist = String(track?.artist || '').trim();
    const rawQuery = [title, artist].filter(Boolean).join(' by ');
    return this.search({ rawQuery, title, artist, album: track?.album || '' });
  }
}
