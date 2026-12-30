/** Signale au suivi LG Lite que la navigation suivante remplace l'entrée courante. */
export function markWebosHistoryReplace(): void {
  if (typeof window === 'undefined') return;
  const mark = (window as unknown as { __popcornMarkHistoryReplace?: () => void }).__popcornMarkHistoryReplace;
  if (typeof mark === 'function') mark();
}

export function replaceWebosAware(url: string): void {
  markWebosHistoryReplace();
  window.location.replace(url);
}
