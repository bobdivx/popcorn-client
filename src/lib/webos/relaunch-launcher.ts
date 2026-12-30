/**
 * Retour du client vers le lanceur LG Lite.
 * Le lanceur ouvre le client en plein écran. Le retour se fait par history.back(),
 * sans iframe et sans naviguer explicitement vers file://.
 */
function isWebOSUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /webOS|Web0S|WebAppManager|NetCast/i.test(navigator.userAgent || '');
}

export const WEBOS_LAUNCHER_SESSION_KEY = 'popcorn_webos_from_launcher';
export const WEBOS_LAUNCHER_MARKER = 'popcorn_webos_lite';

export function stampWebOSLauncherSession(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(WEBOS_LAUNCHER_MARKER) === '1' || url.hash === '#' + WEBOS_LAUNCHER_MARKER) {
      sessionStorage.setItem(WEBOS_LAUNCHER_SESSION_KEY, '1');
    }
  } catch {
    // ignore
  }
}

/** true dans l'app LG Lite : marqueur du lanceur et user-agent webOS. */
export function isWebOSLiteRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  stampWebOSLauncherSession();
  let marked = false;
  try {
    marked = sessionStorage.getItem(WEBOS_LAUNCHER_SESSION_KEY) === '1';
  } catch {
    marked = false;
  }
  return marked && isWebOSUserAgent();
}

export function returnToWebOSLauncher(): boolean {
  if (typeof window === 'undefined') return false;
  const jump = (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher;
  if (typeof jump === 'function') return jump();
  try {
    sessionStorage.setItem('popcorn_webos_returning', '1');
    window.history.back();
    return true;
  } catch {
    return false;
  }
}
