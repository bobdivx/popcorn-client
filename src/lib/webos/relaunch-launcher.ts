/**
 * Retour du client distant vers le lanceur LG Lite.
 * Le lanceur ouvre le client avec location.assign : l'historique permet de revenir.
 * window.name transporte l'adresse choisie, car les deux pages n'ont pas le même stockage.
 * On ne s'appuie pas sur Luna depuis l'origine distante.
 */
import { isWebOSTV } from '../utils/device-detection';
import { parseClientAddress } from './client-address';

export const WEBOS_LAUNCHER_WINDOW_NAME = 'popcorn-webos-launcher';
export const WEBOS_LAUNCHER_SESSION_KEY = 'popcorn_webos_from_launcher';
export const WEBOS_LAUNCHER_HISTORY_KEY = 'popcorn_webos_entry_history_len';
export const WEBOS_HANDOFF_SOURCE = 'popcorn-webos-client';

export interface WebOSLauncherHandoff {
  source: typeof WEBOS_HANDOFF_SOURCE;
  clientUrl: string;
  configure: boolean;
}

export function stampWebOSLauncherSession(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.name === WEBOS_LAUNCHER_WINDOW_NAME || window.name.indexOf(WEBOS_HANDOFF_SOURCE) !== -1) {
      sessionStorage.setItem(WEBOS_LAUNCHER_SESSION_KEY, '1');
    }
    if (!sessionStorage.getItem(WEBOS_LAUNCHER_HISTORY_KEY)) {
      sessionStorage.setItem(WEBOS_LAUNCHER_HISTORY_KEY, String(window.history.length));
    }
  } catch {
    // ignore
  }
}

/** true si la page tourne dans l'app LG Lite (WebView webOS, origine distante). */
export function isWebOSLiteRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  stampWebOSLauncherSession();
  try {
    if (sessionStorage.getItem(WEBOS_LAUNCHER_SESSION_KEY) === '1') return true;
  } catch {
    // ignore
  }
  if (window.name === WEBOS_LAUNCHER_WINDOW_NAME) return true;
  if (!isWebOSTV()) return false;
  const proto = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  if (proto === 'file:') return false;
  if (host === '127.0.0.1' || host === 'localhost') return false;
  return true;
}

export function buildLauncherHandoff(clientUrl: string): WebOSLauncherHandoff | null {
  const parsed = parseClientAddress(clientUrl);
  if (!parsed.ok) return null;
  return { source: WEBOS_HANDOFF_SOURCE, clientUrl: parsed.url, configure: true };
}

/**
 * Remet l'adresse au lanceur et revient en arrière dans l'historique.
 * Retourne false si le retour n'est pas possible.
 */
export function handoffClientAddressToLauncher(clientUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  const handoff = buildLauncherHandoff(clientUrl);
  if (!handoff) return false;
  try {
    window.name = JSON.stringify(handoff);
  } catch {
    return false;
  }
  try {
    stampWebOSLauncherSession();
    const entry = Number(sessionStorage.getItem(WEBOS_LAUNCHER_HISTORY_KEY) || '0');
    if (entry > 1) {
      window.history.go(entry - window.history.length - 1);
      return true;
    }
    if (window.history.length > 1) {
      window.history.back();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Conservé pour les anciens appels : même mécanisme de retour, sans Luna. */
export function relaunchWebOSLauncherForAddress(): boolean {
  if (typeof window === 'undefined') return false;
  return handoffClientAddressToLauncher(window.location.origin);
}
