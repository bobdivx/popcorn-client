/**
 * Sonde d'un client Popcornn : charge une image servie par le client.
 * Un hôte qui répond 404, ou qui n'est pas un client Popcornn, est un échec.
 * Image fonctionne cross-origin sans CORS, y compris depuis file://.
 */

export const POPCORNN_CLIENT_PROBE_ASSETS = ['/apple-touch-icon.png', '/popcorn_logo.png', '/favicon.svg'] as const;

export type ProbeOutcome = 'reachable' | 'unreachable';

export interface ProbeOptions {
  timeoutMs?: number;
  imageLoader?: (src: string, timeoutMs: number) => Promise<boolean>;
}

function loadImage(src: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(false);
      return;
    }
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    const img = new Image();
    const timer = setTimeout(() => finish(false), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      finish(img.naturalWidth > 0 || img.width > 0);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(false);
    };
    img.src = src;
  });
}

export async function probeClientReachable(url: string, options: ProbeOptions = {}): Promise<ProbeOutcome> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const loader = options.imageLoader ?? loadImage;
  const base = (url || '').replace(/\/+$/, '');
  if (!base) return 'unreachable';
  const deadline = Date.now() + timeoutMs;
  for (const asset of POPCORNN_CLIENT_PROBE_ASSETS) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return 'unreachable';
    const ok = await loader(`${base}${asset}`, remaining);
    if (ok) return 'reachable';
  }
  return 'unreachable';
}
