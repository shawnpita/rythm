import { compareCandidates, scoreCandidate, normalizeMusicText, parseMusicQuery } from './matching.js';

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

function trackFromCandidate(candidate, canonical, candidates) {
  const sourceTrack = candidate.track || {};
  const url = candidate.streamUrl || '';
  return {
    ...sourceTrack,
    id: sourceTrack.id || candidate.providerId + ':' + normalizeMusicText(canonical.title),
    source: candidate.providerId,
    title: sourceTrack.title || canonical.title,
    artist: sourceTrack.artist || canonical.artist || 'Unknown artist',
    album: sourceTrack.album || canonical.album || '',
    art: sourceTrack.art || canonical.coverArtUrl || '',
    duration: candidate.durationMs ? Math.round(candidate.durationMs / 1000) : (canonical.durationMs ? Math.round(canonical.durationMs / 1000) : 0),
    durationMs: candidate.durationMs || canonical.durationMs || null,
    url,
    download: candidate.downloadUrl || sourceTrack.download || '',
    license: candidate.license || sourceTrack.license || '',
    licenseUrl: candidate.licenseUrl || sourceTrack.licenseUrl || '',
    attribution: candidate.attribution || sourceTrack.attribution || candidate.providerId,
    page: candidate.pageUrl || sourceTrack.page || '',
    isPreview: candidate.isPreview === true,
    youtubeVideoId: candidate.youtubeVideoId || sourceTrack.youtubeVideoId || '',
    embedUrl: candidate.embedUrl || sourceTrack.embedUrl || '',
    embedProvider: candidate.embedProvider || sourceTrack.embedProvider || '',
    playable: !!url || !!candidate.youtubeVideoId || !!sourceTrack.youtubeVideoId || !!candidate.embedUrl,
    matchScore: candidate.match?.score || 0,
    matchDetails: candidate.match || null,
    youtubeFallbacks: candidates.filter(item => item.youtubeVideoId || item.track?.youtubeVideoId).map(item => ({ videoId: item.youtubeVideoId || item.track?.youtubeVideoId, title: item.title || item.track?.title || canonical.title, artist: item.artist || item.track?.artist || canonical.artist, durationMs: item.durationMs || 0 })),
    streamCandidates: candidates.map(item => ({
      providerId: item.providerId,
      streamUrl: item.streamUrl,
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

export class StreamResolver {
  constructor({ identityLookup, providers = [], previewProvider = null, onReject = () => {} } = {}) {
    this.identityLookup = identityLookup;
    this.providers = [...providers].sort((a, b) => a.priority - b.priority);
    this.previewProvider = previewProvider;
    this.onReject = onReject;
  }

  async search(query) {
    const parsedQuery = typeof query === 'object' && query ? { ...query } : parseMusicQuery(query);
    const rawQuery = String(parsedQuery.rawQuery || query || '').trim();
    if (!rawQuery) return { tracks: [], previews: [], status: [] };
    let canonical = fallbackIdentity(parsedQuery);
    const status = [];
    if (this.identityLookup) {
      try {
        const identity = await this.identityLookup({ ...parsedQuery, rawQuery });
        if (identity?.title) canonical = { ...canonical, ...identity };
        status.push(identity?.mbid ? 'MusicBrainz identity matched' : 'Music identity unavailable; using strict title/artist matching');
      } catch (error) {
        status.push('Identity lookup unavailable: ' + (error?.message || 'request failed'));
      }
    }

    const providerQuery = [canonical.artist, canonical.title].filter(Boolean).join(' ') || rawQuery;
    const accepted = [];
    const providerResults = await Promise.allSettled(this.providers.map(async provider => ({
      provider,
      results: await provider.search(providerQuery, canonical)
    })));
    for (const settled of providerResults) {
      const provider = settled.status === 'fulfilled' ? settled.value.provider : null;
      if (!provider) {
        status.push('A music provider is temporarily unavailable (' + (settled.reason?.message || 'request failed') + ')');
        continue;
      }
      try {
        const results = settled.value.results;
        let acceptedFromProvider = 0;
        for (const candidate of results || []) {
          const sourceTrack = candidate.track || {};
          const matchCandidate = {
            ...sourceTrack,
            ...candidate,
            title: candidate.title || sourceTrack.title || '',
            artist: candidate.artist || sourceTrack.artist || '',
            streamUrl: candidate.streamUrl || sourceTrack.url || (candidate.youtubeVideoId || sourceTrack.youtubeVideoId ? 'youtube-embed:' + (candidate.youtubeVideoId || sourceTrack.youtubeVideoId) : ''),
            durationMs: candidate.durationMs || sourceTrack.durationMs || 0,
            isrc: candidate.isrc || sourceTrack.isrc || ''
          };
          const match = scoreCandidate(canonical, matchCandidate, candidate.youtubeVideoId || sourceTrack.youtubeVideoId ? { durationToleranceMs: 12000 } : {});
          candidate.match = match;
          if (!match.accepted) {
            this.onReject({ providerId: provider.id, candidate, reason: match.rejectionReason, match });
            continue;
          }
          candidate.providerPriority = provider.priority;
          accepted.push(candidate);
          acceptedFromProvider++;
        }
        status.push(provider.id + ': ' + acceptedFromProvider + ' verified full-track candidate(s)');
      } catch (error) {
        status.push(provider.id + ': unavailable (' + (error?.message || 'request failed') + ')');
      }
    }

    accepted.sort(compareCandidates);
    const groups = new Map();
    for (const candidate of accepted) {
      const t = candidate.track || {};
      const key = normalizeMusicText((t.title || canonical.title) + '|' + (t.artist || canonical.artist));
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(candidate);
    }
    const tracks = [...groups.values()].map(group => {
      group.sort(compareCandidates);
      return trackFromCandidate(group[0], canonical, group);
    }).sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));

    let previews = [];
    if (this.previewProvider) {
      try {
        // Keep the Apple catalogue as an additional in-app player option even when a full stream exists.
        const previewQuery = [canonical.title, canonical.artist].filter(Boolean).join(' ') || rawQuery;
        const results = await this.previewProvider.search(previewQuery, canonical);
        previews = (results || []).map(candidate => {
          const sourceTrack = candidate.track || {};
          const matchCandidate = {
            ...sourceTrack,
            ...candidate,
            title: candidate.title || sourceTrack.title || '',
            artist: candidate.artist || sourceTrack.artist || '',
            streamUrl: candidate.streamUrl || sourceTrack.url || '',
            durationMs: candidate.durationMs || sourceTrack.durationMs || 0,
            isPreview: candidate.isPreview === true || sourceTrack.isPreview === true || sourceTrack.source === 'apple-preview'
          };
          const match = scoreCandidate(canonical, matchCandidate);
          candidate.match = match;
          return candidate;
        }).filter(candidate => candidate.match.accepted)
          .sort(compareCandidates)
          .map(candidate => trackFromCandidate(candidate, canonical, [candidate]));
        if (!tracks.length) status.push('No verified full track found; showing short previews only');
      } catch (error) {
        status.push('Preview catalogue unavailable: ' + (error?.message || 'request failed'));
      }
    }
    return { canonical, tracks, previews, status };
  }

  async resolve(track) {
    const title = String(track?.title || '').trim();
    const artist = String(track?.artist || '').trim();
    const rawQuery = [title, artist].filter(Boolean).join(' by ');
    return this.search({ rawQuery, title, artist, album: track?.album || '' });
  }
}
