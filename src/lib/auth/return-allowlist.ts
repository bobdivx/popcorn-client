/**
 * Allowlist explicite des retours d'authentification.
 * Un retour n'est accepté que s'il pointe vers un hôte officiel, localhost,
 * ou l'origine actuelle de la page (client NAS / domaine personnel).
 */
import { AUTH_RETURN_HOSTS } from '../domains';

function hostnameAllowed(hostname: string, currentHost?: string | null): boolean {
  const host = hostname.toLowerCase();
  if (currentHost && host === currentHost.toLowerCase()) return true;
  return AUTH_RETURN_HOSTS.some((allowed) => host === allowed || host.endsWith('.' + allowed));
}

function stripSensitiveSearch(url: URL): void {
  const blocked = ['access_token', 'refresh_token', 'token', 'jwt', 'authorization', 'password'];
  blocked.forEach((key) => url.searchParams.delete(key));
}

/**
 * Valide et normalise une URL de retour OIDC.
 * Refuse les schémas autres que http(s), les identifiants dans l'URL, et les hôtes hors liste.
 */
export function sanitizeAuthReturnTo(
  returnTo: string | null | undefined,
  currentOrigin?: string | null,
): string {
  const fallback = currentOrigin ? `${currentOrigin.replace(/\/+$/, '')}/login` : '/login';
  const raw = (returnTo || '').trim();
  if (!raw) return fallback;

  let currentHost: string | null = null;
  try {
    if (currentOrigin) currentHost = new URL(currentOrigin).hostname;
  } catch {
    currentHost = null;
  }

  try {
    if (raw.startsWith('/') && !raw.startsWith('//')) {
      return raw;
    }
    const url = new URL(raw, currentOrigin || 'https://client-popcornn.jeser.app');
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
    if (url.username || url.password) return fallback;
    if (!hostnameAllowed(url.hostname, currentHost)) return fallback;
    stripSensitiveSearch(url);
    url.hash = '';
    return url.toString();
  } catch {
    return fallback;
  }
}

export function isAllowedAuthReturnHost(hostname: string, currentHost?: string | null): boolean {
  return hostnameAllowed(hostname, currentHost);
}
