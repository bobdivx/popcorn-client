/**
 * État téléchargement d'un épisode / torrent pour l'UI.
 * Seuls les téléchargements réellement terminés sont « downloaded ».
 * `files_available` (octets locaux partiels) ≠ complet.
 */

export type TorrentCompletionLike = {
  state?: string | null;
  progress?: number | null;
  files_available?: boolean | null;
};

/** Torrent / épisode entièrement téléchargé (prêt comme fichier local complet). */
export function isTorrentFullyDownloaded(t: TorrentCompletionLike | null | undefined): boolean {
  if (!t) return false;
  const state = String(t.state || '').toLowerCase();
  if (state === 'completed' || state === 'seeding') return true;
  const progress = typeof t.progress === 'number' && Number.isFinite(t.progress) ? t.progress : null;
  if (progress != null && progress >= 0.99) return true;
  return false;
}

/**
 * Assez d'octets locaux pour tenter une lecture (HLS local), sans être « téléchargé ».
 * La UI ne doit pas présenter cet état comme un épisode prêt / terminé.
 */
export function torrentHasLocalPlayableBytes(t: TorrentCompletionLike | null | undefined): boolean {
  if (!t) return false;
  if (isTorrentFullyDownloaded(t)) return true;
  if (t.files_available === true) return true;
  const progress = typeof t.progress === 'number' && Number.isFinite(t.progress) ? t.progress : null;
  return progress != null && progress > 0.005;
}
