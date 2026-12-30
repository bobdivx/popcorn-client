/**
 * Adresses officielles Popcornn (site, client hébergé, serveur hébergé).
 *
 * Les anciennes hôtes popcornn.app restent reconnues pendant la transition
 * (expiration du domaine : 27 janvier 2027). Les domaines personnels ne sont
 * jamais réécrits.
 */

/** Site, comptes cloud, connexion, invitations, téléchargements. */
export const POPCORNN_WEB_ORIGIN = 'https://popcornn.jeser.app';
export const POPCORNN_WEB_HOST = 'popcornn.jeser.app';

/** Client web hébergé (aussi adresse par défaut des apps LG). */
export const POPCORNN_CLIENT_ORIGIN = 'https://client-popcornn.jeser.app';
export const POPCORNN_CLIENT_HOST = 'client-popcornn.jeser.app';

/** Serveur hébergé. */
export const POPCORNN_SERVER_ORIGIN = 'https://popcornn-server.jeser.app';
export const POPCORNN_SERVER_HOST = 'popcornn-server.jeser.app';

/**
 * Identifiant stocké du mode démonstration (compte de revue, bibliothèque intégrée).
 * Ce n'est pas un service DNS : la valeur reste demo.popcornn.app.
 */
export const DEMO_LIBRARY_HOST = 'demo.popcornn.app';
export const DEMO_LIBRARY_BACKEND_URL = 'https://demo.popcornn.app';

/** Anciens hôtes encore acceptés pendant la transition. */
export const LEGACY_WEB_HOSTS = ['popcornn.app', 'www.popcornn.app'] as const;
export const LEGACY_CLIENT_HOSTS = ['client.popcornn.app'] as const;
export const LEGACY_SERVER_HOSTS = ['popcornn-server-4e52.popcornn.app'] as const;

export const CLOUD_CLIENT_HOSTS = [POPCORNN_CLIENT_HOST, ...LEGACY_CLIENT_HOSTS] as const;
export const CLOUD_WEB_HOSTS = [POPCORNN_WEB_HOST, ...LEGACY_WEB_HOSTS] as const;

/** Hôtes autorisés comme retour d'authentification (OIDC / Pocket ID). */
export const AUTH_RETURN_HOSTS = [
  POPCORNN_CLIENT_HOST,
  POPCORNN_WEB_HOST,
  ...LEGACY_CLIENT_HOSTS,
  ...LEGACY_WEB_HOSTS,
  'localhost',
  '127.0.0.1',
] as const;

const HOST_REWRITE: Record<string, string> = {
  'popcornn.app': POPCORNN_WEB_HOST,
  'www.popcornn.app': POPCORNN_WEB_HOST,
  'client.popcornn.app': POPCORNN_CLIENT_HOST,
  'popcornn-server-4e52.popcornn.app': POPCORNN_SERVER_HOST,
};

function hostnameOf(urlOrHost: string): string {
  const raw = (urlOrHost || '').trim().toLowerCase();
  if (!raw) return '';
  try {
    if (raw.includes('://')) return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
  return raw.replace(/:\d+$/, '').replace(/\.$/, '');
}

function hostMatches(host: string, allowed: string): boolean {
  return host === allowed || host.endsWith('.' + allowed);
}

/** true si l'hôte est le client hébergé actuel ou l'ancien client.popcornn.app. */
export function isCloudClientHost(hostname: string | null | undefined): boolean {
  const host = hostnameOf(hostname || '');
  if (!host) return false;
  return CLOUD_CLIENT_HOSTS.some((allowed) => hostMatches(host, allowed));
}

/** true si l'hôte est le site officiel actuel ou un ancien hôte popcornn.app (hors demo). */
export function isCloudWebHost(hostname: string | null | undefined): boolean {
  const host = hostnameOf(hostname || '');
  if (!host) return false;
  if (host === DEMO_LIBRARY_HOST) return false;
  return CLOUD_WEB_HOSTS.some((allowed) => hostMatches(host, allowed));
}

export function isDemoLibraryHost(hostname: string | null | undefined): boolean {
  return hostnameOf(hostname || '') === DEMO_LIBRARY_HOST;
}

/**
 * Réécrit une URL officielle ancienne vers la nouvelle.
 * Laisse intacts : demo.popcornn.app, domaines personnels, adresses LAN.
 */
export function normalizeOfficialUrl(url: string | null | undefined): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    if (host === DEMO_LIBRARY_HOST) {
      return trimmed.replace(/\/+$/, '') || DEMO_LIBRARY_BACKEND_URL;
    }
    const next = HOST_REWRITE[host];
    if (!next) return trimmed.replace(/\/+$/, '');
    parsed.hostname = next;
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

/** Origine site à utiliser au runtime (env de build, sinon constante). */
export function resolvePopcornWebOrigin(envValue?: string | null): string {
  const fromEnv = (envValue || '').trim().replace(/\/+$/, '');
  if (fromEnv) return normalizeOfficialUrl(fromEnv) || fromEnv;
  return POPCORNN_WEB_ORIGIN;
}

export function resolvePopcornClientOrigin(envValue?: string | null): string {
  const fromEnv = (envValue || '').trim().replace(/\/+$/, '');
  if (fromEnv) return normalizeOfficialUrl(fromEnv) || fromEnv;
  return POPCORNN_CLIENT_ORIGIN;
}
