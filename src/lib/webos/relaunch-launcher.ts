/**
 * Retour du client distant vers le lanceur LG Lite.
 * Le lanceur ouvre le client avec location.assign. L'index d'historique est
 * tamponné dès le premier document client (public/webos-lite-history.js).
 * window.name transporte l'adresse choisie. Pas de Luna depuis l'origine distante.
 */
import { parseClientAddress } from './client-address';

export const WEBOS_LAUNCHER_WINDOW_NAME = 'popcorn-webos-launcher';
export const WEBOS_LAUNCHER_SESSION_KEY = 'popcorn_webos_from_launcher';
export const WEBOS_LAUNCHER_INDEX_KEY = 'popcorn_webos_history_index';
export const WEBOS_HANDOFF_SOURCE = 'popcorn-webos-client';

export interface WebOSLauncherHandoff {
  source: typeof WEBOS_HANDOFF_SOURCE;
  clientUrl: string;
  configure: boolean;
}

function hasLiteBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { PalmSystem?: unknown; webOSSystem?: unknown };
  return typeof w.PalmSystem !== 'undefined' || typeof w.webOSSystem !== 'undefined';
}

export function stampWebOSLauncherSession(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.name === WEBOS_LAUNCHER_WINDOW_NAME || window.name.indexOf(WEBOS_HANDOFF_SOURCE) !== -1) {
      sessionStorage.setItem(WEBOS_LAUNCHER_SESSION_KEY, '1');
    }
  } catch {
    // ignore
  }
}

/**
 * true uniquement dans l'app LG Lite : session ouverte par le lanceur,
 * ou WebView packagée (PalmSystem) hors file:// et hors navigateur TV ordinaire.
 */
export function isWebOSLiteRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  stampWebOSLauncherSession();
  try {
    if (sessionStorage.getItem(WEBOS_LAUNCHER_SESSION_KEY) === '1') return true;
  } catch {
    // ignore
  }
  if (window.name === WEBOS_LAUNCHER_WINDOW_NAME) return true;
  if (window.parent !== window) return true;
  const proto = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  if (proto === 'file:') return false;
  if (host === '127.0.0.1' || host === 'localhost') return false;
  return hasLiteBridge();
}

export function buildLauncherHandoff(clientUrl: string): WebOSLauncherHandoff | null {
  const parsed = parseClientAddress(clientUrl);
  if (!parsed.ok) return null;
  return { source: WEBOS_HANDOFF_SOURCE, clientUrl: parsed.url, configure: true };
}

export function currentWebosHistoryIndex(): number {
  if (typeof window === 'undefined') return 0;
  const state = window.history.state as { popcornWebosIdx?: number } | null;
  if (state && typeof state.popcornWebosIdx === 'number' && state.popcornWebosIdx > 0) {
    return state.popcornWebosIdx;
  }
  try {
    const stored = Number(sessionStorage.getItem(WEBOS_LAUNCHER_INDEX_KEY) || '0');
    return Number.isFinite(stored) ? stored : 0;
  } catch {
    return 0;
  }
}

function clearHandoff(): void {
  try {
    window.name = WEBOS_LAUNCHER_WINDOW_NAME;
  } catch {
    // ignore
  }
}

function stillOnClient(): boolean {
  const proto = window.location?.protocol || '';
  return proto === 'http:' || proto === 'https:';
}

/**
 * Remet l'adresse au lanceur. Dans l'app Lite le client est dans une iframe :
 * Chrome ne revient pas d'une page http vers file:// via history.back().
 */
export function handoffClientAddressToLauncher(clientUrl: string): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const handoff = buildLauncherHandoff(clientUrl);
  if (!handoff) return Promise.resolve(false);

  const embedded = window.parent !== window;
  if (embedded) {
    try {
      window.parent.postMessage(handoff, '*');
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }

  try {
    window.name = JSON.stringify(handoff);
  } catch {
    return Promise.resolve(false);
  }

  const idx = currentWebosHistoryIndex();
  if (idx < 1) {
    clearHandoff();
    return Promise.resolve(false);
  }

  const before = window.location.href;
  try {
    window.history.go(-idx);
  } catch {
    clearHandoff();
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    window.setTimeout(() => {
      if (window.location.href === before && stillOnClient()) {
        clearHandoff();
        resolve(false);
        return;
      }
      resolve(true);
    }, 400);
  });
}

export function relaunchWebOSLauncherForAddress(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  return handoffClientAddressToLauncher(window.location.origin);
}
