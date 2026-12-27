const DIACRITICS = /\p{Diacritic}/gu;
const REMASTERED = /\s*[[(]\s*(?:\d{4}\s+)?(?:remaster(?:ed)?|deluxe edition|explicit version|radio edit)\s*[)\]]/gi;
const FEATURING = /\b(?:feat(?:uring)?|ft)\.?\s+/gi;

export function parseMusicQuery(value = '') {
  const rawQuery = String(value || '').trim();
  const lower = rawQuery.toLowerCase();
  const byIndex = lower.lastIndexOf(' by ');
  if (byIndex > 0 && byIndex + 4 < rawQuery.length) {
    return {
      rawQuery,
      title: rawQuery.slice(0, byIndex).trim().replace(/^['“”]|['“”]$/g, ''),
      artist: rawQuery.slice(byIndex + 4).trim().replace(/^['“”]|['“”]$/g, ''),
      album: ''
    };
  }
  if (lower.startsWith('artist:') && lower.includes(' title:')) {
    const splitAt = lower.indexOf(' title:');
    return { rawQuery, artist: rawQuery.slice(7, splitAt).trim(), title: rawQuery.slice(splitAt + 7).trim(), album: '' };
  }
  if (lower.startsWith('title:') && lower.includes(' artist:')) {
    const splitAt = lower.indexOf(' artist:');
    return { rawQuery, title: rawQuery.slice(6, splitAt).trim(), artist: rawQuery.slice(splitAt + 8).trim(), album: '' };
  }
  return { rawQuery, title: rawQuery, artist: '', album: '' };
}

export function normalizeMusicText(value = '') {
  return String(value)
    .normalize('NFKD')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(REMASTERED, ' ')
    .replace(FEATURING, ' ')
    .replace(/\b(?:official music video|official audio|official video|lyric video|lyrics video|music video|visualizer|visualiser|official|hd|hq|4k)\b/gi, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokenSimilarity(a = '', b = '') {
  const left = normalizeMusicText(a);
  const right = normalizeMusicText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) {
    const shorter = Math.min(left.length, right.length);
    const longer = Math.max(left.length, right.length);
    return 0.88 + 0.12 * (shorter / longer);
  }
  const aTokens = new Set(left.split(' '));
  const bTokens = new Set(right.split(' '));
  let overlap = 0;
  for (const token of aTokens) if (bTokens.has(token)) overlap++;
  return (2 * overlap) / (aTokens.size + bTokens.size);
}

export function scoreCandidate(recording, candidate, options = {}) {
  const artistProvided = !!String(recording.artist || '').trim();
  const directTitleScore = tokenSimilarity(recording.title, candidate.title);
  const combinedTitleScore = tokenSimilarity(recording.title, [candidate.title, candidate.artist].filter(Boolean).join(' '));
  const titleScore = artistProvided ? directTitleScore : Math.max(directTitleScore, combinedTitleScore);
  const artistScore = artistProvided ? tokenSimilarity(recording.artist, candidate.artist) : 1;
  const expectedIsrcs = (recording.isrcs || []).map(value => String(value).toUpperCase());
  const candidateIsrc = String(candidate.isrc || '').toUpperCase();
  const isrcMatch = !!candidateIsrc && expectedIsrcs.includes(candidateIsrc);
  const expectedDuration = Number(recording.durationMs) || 0;
  const actualDuration = Number(candidate.durationMs) ||
    (Number(candidate.duration) ? Math.round(Number(candidate.duration) * 1000) : 0);
  const durationKnown = expectedDuration > 0 && actualDuration > 0;
  const durationDeltaMs = durationKnown ? Math.abs(expectedDuration - actualDuration) : null;
  const durationToleranceMs = durationKnown ? (options.durationToleranceMs ?? 3000) : 8000;
  const durationMatch = durationKnown ? durationDeltaMs <= durationToleranceMs : false;
  const isPreview = candidate.isPreview === true || candidate.preview === true;

  let rejectionReason = '';
  if (!candidate.streamUrl && !candidate.url) rejectionReason = 'missing-stream-url';
  else if (isPreview) {
    if (titleScore < (options.previewTitleThreshold ?? 0.78)) rejectionReason = 'preview-title-mismatch';
    else if (recording.artist && artistScore < (options.previewArtistThreshold ?? 0.84)) rejectionReason = 'preview-artist-mismatch';
  } else if (actualDuration && actualDuration < 30000) {
    rejectionReason = 'full-track-too-short';
  } else if (isrcMatch) {
    if (titleScore < 0.55) rejectionReason = 'isrc-title-conflict';
  } else if (artistScore < (options.artistThreshold ?? 0.84)) {
    rejectionReason = 'artist-mismatch';
  } else if (titleScore < (options.titleThreshold ?? 0.82)) {
    rejectionReason = 'title-mismatch';
  } else if (durationKnown && !durationMatch) {
    rejectionReason = 'duration-outside-tolerance';
  } else if (!durationKnown && (titleScore < 0.96 || (artistProvided && artistScore < 0.96))) {
    rejectionReason = 'duration-unknown-needs-exact-identity';
  }

  const score = isPreview
    ? (titleScore * 0.55 + artistScore * 0.45)
    : (isrcMatch ? 1 : titleScore * 0.42 + artistScore * 0.38 + (durationMatch ? 0.20 : 0));
  return {
    accepted: !rejectionReason,
    rejectionReason,
    score,
    titleScore,
    artistScore,
    isrcMatch,
    durationKnown,
    durationMatch,
    durationDeltaMs,
    isPreview
  };
}

export function compareCandidates(a, b) {
  const as = a.match || a;
  const bs = b.match || b;
  if (!!as.isrcMatch !== !!bs.isrcMatch) return as.isrcMatch ? -1 : 1;
  if (!!as.durationMatch !== !!bs.durationMatch) return as.durationMatch ? -1 : 1;
  const scoreDiff = (bs.score || 0) - (as.score || 0);
  if (Math.abs(scoreDiff) > 0.0001) return scoreDiff;
  const qualityDiff = (Number(b.quality) || 0) - (Number(a.quality) || 0);
  if (qualityDiff) return qualityDiff;
  return (Number(a.providerPriority) || 0) - (Number(b.providerPriority) || 0);
}


const VERSION_MARKERS = [
  { code: "tiktok", label: "TikTok edit", pattern: /\b(?:tiktok|viral|trend|original sound|short edit)\b/i },
  { code: "slowed", label: "Slowed / reverb", pattern: /\b(?:slowed|slower|reverb|slowed down)\b/i },
  { code: "sped-up", label: "Sped up", pattern: /\b(?:sped up|speed up|speeded up|nightcore|chipmunk)\b/i },
  { code: "remix", label: "Remix", pattern: /\b(?:remix|rework|bootleg|flip|club mix|dance mix|extended mix)\b/i },
  { code: "cover", label: "Cover", pattern: /\b(?:cover|covered by|tribute|karaoke|rendition)\b/i },
  { code: "live", label: "Live version", pattern: /\b(?:live|concert|session|festival|acoustic session)\b/i },
  { code: "acoustic", label: "Acoustic version", pattern: /\b(?:acoustic|unplugged)\b/i },
  { code: "instrumental", label: "Instrumental", pattern: /\b(?:instrumental|piano version|guitar version|no vocals|karaoke)\b/i },
  { code: "mashup", label: "Mashup", pattern: /\b(?:mashup|mash up|versus|vs\.)\b/i },
  { code: "edit", label: "Alternate edit", pattern: /\b(?:edit|version|re-edit|radio edit|intro edit|outro edit)\b/i }
];

export function classifyMusicVersion(candidate = {}) {
  const searchable = [
    candidate.title,
    candidate.artist,
    candidate.album,
    candidate.description
  ].filter(Boolean).join(" ");
  return VERSION_MARKERS.find(marker => marker.pattern.test(searchable)) || null;
}

function stripVersionMarkers(value = "") {
  return normalizeMusicText(value)
    .replace(/\b(?:official|audio|video|music|lyrics?|hd|hq|4k|visuali[sz]er|tiktok|viral|trend|original sound|short edit|slowed|slower|down|reverb|sped up|speed up|speeded up|nightcore|chipmunk|remix|rework|bootleg|flip|club mix|dance mix|extended mix|cover|covered by|tribute|karaoke|rendition|live|concert|session|festival|acoustic|unplugged|instrumental|piano|guitar|no vocals|mashup|mash up|versus|edit|version|re edit|radio edit|intro edit|outro edit)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreRelatedVersion(recording = {}, candidate = {}) {
  const version = classifyMusicVersion(candidate);
  if (!version) {
    return { accepted: false, version: null, titleScore: 0, artistScore: 0, score: 0 };
  }

  const expectedTitle = normalizeMusicText(recording.title || "");
  const expectedArtist = normalizeMusicText(recording.artist || "");
  const candidateTitle = stripVersionMarkers(candidate.title || "");
  const candidateArtist = stripVersionMarkers(candidate.artist || "");
  const expectedCombined = [expectedTitle, expectedArtist].filter(Boolean).join(" ");
  const candidateCombined = [candidateTitle, candidateArtist].filter(Boolean).join(" ");

  const titleScore = Math.max(
    tokenSimilarity(expectedTitle, candidateTitle),
    tokenSimilarity(expectedCombined, candidateCombined)
  );
  const artistScore = expectedArtist && candidateArtist
    ? tokenSimilarity(expectedArtist, candidateArtist)
    : 0;

  // Covers can legitimately have a different performer. Other alternate
  // uploads should still identify the original artist or title strongly.
  const titleThreshold = version.code === "cover" || version.code === "instrumental" ? 0.82 : 0.84;
  const artistOkay = !expectedArtist || !candidateArtist || artistScore >= 0.68 || titleScore >= 0.96;
  const accepted = titleScore >= titleThreshold && artistOkay;

  return {
    accepted,
    version,
    titleScore,
    artistScore,
    score: titleScore * 0.72 + artistScore * 0.28
  };
}


export function scorePlatformAlternative(recording = {}, candidate = {}) {
  const isOfficialVideo = !!(candidate.youtubeVideoId || candidate.track?.youtubeVideoId);
  if (!isOfficialVideo) return { accepted: false, score: 0, version: null };
  const expectedTitle = normalizeMusicText(recording.title || '');
  const expectedArtist = normalizeMusicText(recording.artist || '');
  const candidateTitle = normalizeMusicText(candidate.title || '');
  const candidateArtist = normalizeMusicText(candidate.artist || '');
  const expectedCombined = [expectedTitle, expectedArtist].filter(Boolean).join(' ');
  const candidateCombinedTitle = [candidateTitle, candidateArtist].filter(Boolean).join(' ');
  const titleScore = Math.max(
    tokenSimilarity(expectedTitle, candidateTitle),
    tokenSimilarity(expectedTitle, candidateCombinedTitle),
    tokenSimilarity(expectedCombined, candidateTitle),
    tokenSimilarity(expectedCombined, candidateCombinedTitle)
  );
  const artistScore = expectedArtist
    ? Math.max(tokenSimilarity(expectedArtist, candidateArtist), tokenSimilarity(expectedArtist, candidateTitle))
    : 1;
  const accepted = titleScore >= 0.80 && (artistScore >= 0.60 || titleScore >= 0.94);
  return {
    accepted,
    version: { code: 'youtube', label: 'YouTube version' },
    titleScore,
    artistScore,
    score: titleScore * 0.75 + artistScore * 0.25
  };
}
