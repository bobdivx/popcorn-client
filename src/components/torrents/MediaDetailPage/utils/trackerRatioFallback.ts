/** Marge de téléchargement épuisée sur le compte tracker, ou source refusée. */
export const TRACKER_RATIO_BLOCKED_MESSAGE =
  'Ton compte sur cet indexeur a épuisé sa marge de téléchargement : choisis une autre source';

export function isTrackerRatioBlockedPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as { code?: unknown; error?: unknown };
  if (p.code === 'TRACKER_RATIO_BLOCKED') return true;
  const err = typeof p.error === 'string' ? p.error : '';
  return /TRACKER_RATIO_BLOCKED|marge épuisée|marge de téléchargement/i.test(err);
}

export function isTrackerRatioBlockedError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return /TRACKER_RATIO_BLOCKED|marge épuisée|marge de téléchargement/i.test(raw);
}

/** Autre source du même épisode, sur un hash différent (autre indexeur ou autre pack). */
export function pickAlternateEpisodeSource<T extends { infoHash?: string | null; info_hash?: string | null; id?: string }>(
  variants: T[],
  currentHash: string,
  matchesEpisode: (variant: T) => boolean,
): T | null {
  const current = currentHash.trim().toLowerCase();
  for (const v of variants) {
    const h = String(v.infoHash || v.info_hash || '').trim().toLowerCase();
    if (!h || h === current) continue;
    if (!/^[a-f0-9]{40}$/.test(h)) continue;
    if (!matchesEpisode(v)) continue;
    return v;
  }
  return null;
}
