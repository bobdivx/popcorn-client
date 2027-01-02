/** Message lisible en français quand le démarrage d'un épisode échoue. */
export function readableDownloadError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const msg = raw.trim();
  if (!msg || /failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
    return "Impossible de démarrer cet épisode. Le serveur n'a pas répondu correctement. Réessayez.";
  }
  if (/\b502\b/.test(msg)) {
    return "Impossible de récupérer cet épisode pour le moment. Réessayez dans un instant.";
  }
  return msg;
}
