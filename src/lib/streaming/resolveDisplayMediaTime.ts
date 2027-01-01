/**
 * Temps affiché pour un flux HLS EVENT / fenêtre glissante.
 *
 * Après un seek serveur (reload playlist autour de T), `video.currentTime` peut
 * rester collé près du début de la fenêtre seekable alors que la tête réelle
 * est à T. On ancre alors l'affichage sur la dernière cible de seek + le delta
 * local dans la fenêtre.
 */

export type DisplayMediaTimeInput = {
  mediaCurrentTime: number;
  /** Seek en cours de règlement (overlay chargement). */
  pendingSeekSeconds?: number | null;
  /** Dernière cible de seek réussie / demandée. */
  lastSeekTargetSeconds?: number | null;
  /** Début de la plage seekable (fenêtre HLS), si connue. */
  seekableStart?: number | null;
  isLoading?: boolean;
};

/**
 * Retourne le temps média à afficher (secondes), ou mediaCurrentTime si aucune
 * correction n'est nécessaire.
 */
export function resolveDisplayMediaTime(input: DisplayMediaTimeInput): number {
  const media = Number.isFinite(input.mediaCurrentTime) ? Math.max(0, input.mediaCurrentTime) : 0;
  const pending =
    input.pendingSeekSeconds != null && Number.isFinite(input.pendingSeekSeconds)
      ? Math.max(0, input.pendingSeekSeconds)
      : 0;
  if (pending > 0 && input.isLoading) return pending;

  const last =
    input.lastSeekTargetSeconds != null && Number.isFinite(input.lastSeekTargetSeconds)
      ? Math.max(0, input.lastSeekTargetSeconds)
      : null;
  if (last == null) return media;

  const windowStart =
    input.seekableStart != null && Number.isFinite(input.seekableStart)
      ? Math.max(0, input.seekableStart)
      : 0;

  // currentTime encore dans la petite fenêtre locale alors que le seek absolu était loin.
  const deltaFromWindow = media - windowStart;
  const looksRelative =
    last >= 20 &&
    media + 15 < last &&
    deltaFromWindow >= -0.5 &&
    deltaFromWindow <= Math.max(30, last * 0.15);

  if (looksRelative) {
    return Math.max(last, last + deltaFromWindow);
  }

  // Chronologie absolue : suivre le média, y compris juste avant la cible (image clé).
  if (media >= last - 15) return media;

  // Sinon garder la cible (évite de redescendre à 0 après un seek réussi).
  return Math.max(media, last);
}
