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
