/**
 * Normalisation de l'adresse du client saisie sur TV LG.
 * Accepte un domaine HTTPS, une adresse HTTP LAN, une IP nue (port 4325)
 * ou un nom d'hôte avec port (`nas.local:4325`, `monnas:4325`).
 * N'accepte que http/https, refuse les identifiants et les jetons dans l'URL.
 */

export const DEFAULT_LAN_CLIENT_PORT = 4325;

export type ClientAddressParse =
  | { ok: true; url: string }
  | { ok: false; error: string };

const TOKEN_KEYS = ['access_token', 'refresh_token', 'token', 'jwt', 'authorization', 'password', 'sso_ticket'];
const DANGEROUS_SCHEME = /^(javascript|data|file|blob|about|ftp|ws|wss):/i;

function isIPv4(value: string): boolean {
  const m = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return m.slice(1).every((part) => {
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

function hasUrlScheme(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) || DANGEROUS_SCHEME.test(value);
}

function splitHostPort(value: string): { host: string; port: string } {
  const m = value.match(/^(.+):(\d{1,5})$/);
  if (!m) return { host: value, port: '' };
  return { host: m[1], port: m[2] };
}

/** Nom ou IP du réseau local : on propose HTTP, schéma habituel d'une install NAS. */
export function isLanLikeHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (isIPv4(host)) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (!host.includes('.')) return true;
  return false;
}

function defaultSchemeFor(host: string): 'http' | 'https' {
  return isLanLikeHost(host) ? 'http' : 'https';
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
  if (!hasUrlScheme(candidate)) {
    const { host, port } = splitHostPort(candidate);
    const scheme = defaultSchemeFor(host);
    if (isIPv4(host) && !port) {
      candidate = `${scheme}://${host}:${DEFAULT_LAN_CLIENT_PORT}`;
    } else if (isLanLikeHost(host) && !port && !isIPv4(host)) {
      candidate = `${scheme}://${host}:${DEFAULT_LAN_CLIENT_PORT}`;
    } else {
      candidate = `${scheme}://${candidate}`;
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

  return { ok: true, url: url.origin };
}
