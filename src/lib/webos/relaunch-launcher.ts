/**
 * Relance le lanceur LG Lite pour modifier l'adresse du client.
 * Le lanceur (fichier local de l'app) et le client distant ont des stockages séparés :
 * le client ne peut pas écrire l'adresse enregistrée par le lanceur.
 */
import { isWebOSTV } from '../utils/device-detection';

export const WEBOS_LITE_APP_ID = 'com.popcorn.client.webos';

type PalmBridge = {
  call: (uri: string, params: string) => void;
  onservicecallback?: (msg: string) => void;
};

function palmBridge(): PalmBridge | null {
  try {
    const Ctor = (window as unknown as { PalmServiceBridge?: new () => PalmBridge }).PalmServiceBridge;
    if (!Ctor) return null;
    return new Ctor();
  } catch {
    return null;
  }
}

function lunaCall(uri: string, params: Record<string, unknown>): boolean {
  const bridge = palmBridge();
  if (!bridge) return false;
  try {
    bridge.call(uri, JSON.stringify(params));
    (window as unknown as { __popcornLunaBridge?: PalmBridge }).__popcornLunaBridge = bridge;
    return true;
  } catch {
    return false;
  }
}

/** true si la page tourne dans l'app LG Lite (WebView webOS, origine distante). */
export function isWebOSLiteRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  if (!isWebOSTV()) return false;
  const proto = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  if (proto === 'file:') return false;
  if (host === '127.0.0.1' || host === 'localhost') return false;
  return true;
}

/**
 * Ferme puis relance l'app Lite avec configure=true pour afficher l'écran d'adresse.
 * Retourne false si l'API webOS n'est pas disponible.
 */
export function relaunchWebOSLauncherForAddress(): boolean {
  if (typeof window === 'undefined') return false;
  const launched = lunaCall('luna://com.webos.applicationManager/launch', {
    id: WEBOS_LITE_APP_ID,
    params: { configure: true },
  });
  if (!launched) return false;
  window.setTimeout(() => {
    lunaCall('luna://com.webos.applicationManager/close', { id: WEBOS_LITE_APP_ID });
    try {
      window.close();
    } catch {
      // ignore
    }
  }, 250);
  return true;
}
