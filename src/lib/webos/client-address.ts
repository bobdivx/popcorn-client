/**
 * Normalisation de l'adresse du client saisie sur TV LG.
 * Accepte un domaine HTTPS, une adresse HTTP LAN, ou une IP nue (port 4325).
 * N'accepte que http/https, refuse les identifiants et les jetons dans l'URL.
 */

export const DEFAULT_LAN_CLIENT_PORT = 4325;

export type ClientAddressParse =
  | { ok: true; url: string }
  | { ok: false; error: string };

const TOKEN_KEYS = ['access_token', 'refresh_token', 'token', 'jwt', 'authorization', 'password', 'sso_ticket'];

function isIPv4(value: string): boolean {
  const m = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return m.slice(1).every((part) => {
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

function looksLikeHostPort(value: string): boolean {
  return /^[a-zA-Z0-9.-]+:\d{1,5}$/.test(value) || isIPv4(value.split(':')[0] || '');
}

/**
 * Transforme une saisie TV en origine client (sans chemin, query ni hash).
 */
export function parseClientAddress(input: string | null | undefined): ClientAddressParse {
  const raw = (input || '').trim();
  if (!raw) return { ok: false, error: 'Indiquez une adresse.' };

  if (/[\s<>'"]/.test(raw)) {
    return { ok: false, error: 'Adresse invalide.' };
  }

  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (isIPv4(candidate)) {
      candidate = `http://${candidate}:${DEFAULT_LAN_CLIENT_PORT}`;
    } else if (looksLikeHostPort(candidate) && isIPv4(candidate.split(':')[0] || '')) {
      candidate = `http://${candidate}`;
    } else if (candidate.includes(':') && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(candidate)) {
      candidate = `http://${candidate}`;
    } else {
      candidate = `https://${candidate}`;
    }
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: 'Adresse invalide. Exemple : https://client.exemple.fr ou 192.168.1.20' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'Seuls http:// et https:// sont acceptés.' };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'N’indiquez pas d’identifiant dans l’adresse.' };
  }
  for (const key of TOKEN_KEYS) {
    if (url.searchParams.has(key)) {
      return { ok: false, error: 'N’indiquez pas de jeton dans l’adresse.' };
    }
  }
  if (!url.hostname) {
    return { ok: false, error: 'Adresse invalide.' };
  }

  const origin = url.origin;
  return { ok: true, url: origin };
}
