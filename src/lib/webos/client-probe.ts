/**
 * Sonde de joignabilité du client (lanceur LG).
 * Un hôte qui répond, même avec une erreur HTTP, est joignable.
 * status 0 / échec réseau = injoignable.
 */

export type ProbeOutcome = 'reachable' | 'unreachable';

export function xhrProbeOutcome(xhr: { readyState: number; status: number }): ProbeOutcome | null {
  if (xhr.readyState !== 4) return null;
  if (xhr.status > 0) return 'reachable';
  return 'unreachable';
}

export interface ProbeOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  xhrFactory?: () => XMLHttpRequest;
}

function probeWithFetch(url: string, timeoutMs: number, fetchImpl: typeof fetch): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (outcome: ProbeOutcome) => {
      if (done) return;
      done = true;
      resolve(outcome);
    };
    const timer = setTimeout(() => finish('unreachable'), timeoutMs);
    fetchImpl(url, { method: 'GET', mode: 'no-cors', cache: 'no-store' })
      .then(() => {
        clearTimeout(timer);
        finish('reachable');
      })
      .catch(() => {
        clearTimeout(timer);
        finish('unreachable');
      });
  });
}

function probeWithXhr(url: string, timeoutMs: number, xhrFactory: () => XMLHttpRequest): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (outcome: ProbeOutcome) => {
      if (done) return;
      done = true;
      resolve(outcome);
    };
    try {
      const xhr = xhrFactory();
      xhr.open('GET', url, true);
      xhr.timeout = timeoutMs;
      xhr.onreadystatechange = () => {
        const outcome = xhrProbeOutcome(xhr);
        if (outcome) finish(outcome);
      };
      xhr.onerror = () => finish('unreachable');
      xhr.ontimeout = () => finish('unreachable');
      xhr.send();
    } catch {
      finish('unreachable');
    }
    setTimeout(() => finish('unreachable'), timeoutMs + 50);
  });
}

export async function probeClientReachable(url: string, options: ProbeOptions = {}): Promise<ProbeOutcome> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
  if (fetchImpl) {
    try {
      return await probeWithFetch(url, timeoutMs, fetchImpl);
    } catch {
      // continue with XHR
    }
  }
  const xhrFactory = options.xhrFactory ?? (() => new XMLHttpRequest());
  return probeWithXhr(url, timeoutMs, xhrFactory);
}
