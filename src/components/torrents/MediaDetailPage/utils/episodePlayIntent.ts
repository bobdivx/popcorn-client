/** Décide si l'intention de lecture d'un épisode peut démarrer, ou si elle attend encore la variante. */
export type EpisodePlayMatch = 'ready' | 'align' | 'give-up';

export function episodePlayMatchState(input: {
  activeId?: string | null;
  activeHash?: string | null;
  expectedId?: string | null;
  expectedHash?: string | null;
  sameObject?: boolean;
  alreadyAligned?: boolean;
}): EpisodePlayMatch {
  const activeId = String(input.activeId || '').trim();
  const expectedId = String(input.expectedId || '').trim();
  const activeHash = String(input.activeHash || '').trim().toLowerCase();
  const expectedHash = String(input.expectedHash || '').trim().toLowerCase();
  const sameId = Boolean(activeId && expectedId && activeId === expectedId);
  const sameHash = Boolean(activeHash && expectedHash && activeHash === expectedHash);
  // Variante sans identité : attendre une correspondance d'id/hash bloque la lecture sans message.
  const noIdentity = !expectedId && !expectedHash;
  if (sameId || sameHash || input.sameObject || noIdentity) return 'ready';
  if (input.alreadyAligned) return 'give-up';
  return 'align';
}

export function findSeriesEpisodeId(
  seasons: Array<{ season: number; episodes: Array<{ id: string; season: number; episode: number }> }> | undefined,
  season: number,
  episode: number,
): string | null {
  if (!seasons?.length || episode <= 0) return null;
  for (const s of seasons) {
    const hit = s.episodes?.find((e) => e.season === season && e.episode === episode);
    if (hit?.id) return hit.id;
  }
  return null;
}
