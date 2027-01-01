/**
 * Restauration de l'URL serveur depuis le compte cloud.
 *
 * Sur le client hébergé (client-popcornn.jeser.app), le hostname de la page n'est
 * jamais celui du serveur utilisateur : il faut appliquer l'URL du compte dès qu'elle
 * est utilisable ici, comme le fait déjà l'assistant (AuthStep).
 */

import {
  getConfiguredBackendUrl,
  hasBackendUrl,
  hasDeploymentBackend,
  isDemoLibraryBackendUrl,
  isUsableCloudBackendUrl,
  setBackendUrl,
  setMyBackendUrl,
} from './backend-config.js';
import { isCloudClientHost } from './domains.js';
import { isTauri } from './utils/tauri.js';

export type CloudBackendConfigLike = {
  backendUrl?: string | null;
};

function isLoopbackOrEmulatorUrl(url: string): boolean {
  try {
    const host = new URL(url.includes('://') ? url : `http://${url}`).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (host === '10.0.2.2') return true;
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      host === '0.0.0.0' ||
      /^127\./.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * Faut-il écrire l'URL cloud dans le stockage local de CET appareil ?
 * - Jamais si le déploiement fixe déjà son backend.
 * - Jamais si l'URL est inutilisable ici (ex. 127.0.0.1 sur Android).
 * - Compte démo : toujours (bibliothèque intégrée).
 * - Client hébergé / app native : oui si aucune URL, ou si l'URL locale est un fallback
 *   inutilisable (127.0.0.1 / 10.0.2.2) sur cette origine.
 * - Web « même hôte » (serveur derrière le même domaine) : oui.
 */
export function shouldApplyCloudBackendUrl(
  url: string | null | undefined,
  opts?: {
    pageHostname?: string;
    hasStoredBackend?: boolean;
    storedBackendUrl?: string | null;
    deploymentBackend?: boolean;
    cloudClient?: boolean;
    nativeApp?: boolean;
  },
): boolean {
  const trimmed = (url || '').trim().replace(/\/$/, '');
  if (!trimmed) return false;
  if (opts?.deploymentBackend ?? (typeof window !== 'undefined' && hasDeploymentBackend())) {
    return false;
  }
  if (!isUsableCloudBackendUrl(trimmed)) return false;
  if (isDemoLibraryBackendUrl(trimmed)) return true;

  const stored =
    opts?.storedBackendUrl !== undefined
      ? opts.storedBackendUrl
      : typeof window !== 'undefined'
        ? getConfiguredBackendUrl()
        : null;
  const hasStored =
    opts?.hasStoredBackend ??
    (stored != null && String(stored).trim() !== ''
      ? true
      : typeof window !== 'undefined' && hasBackendUrl());
  const host =
    (opts?.pageHostname ||
      (typeof window !== 'undefined' ? window.location?.hostname : '') ||
      '')
      .toLowerCase();
  const cloudClient =
    opts?.cloudClient ?? (typeof window !== 'undefined' && isCloudClientHost(host));
  const nativeApp =
    opts?.nativeApp ??
    (typeof window !== 'undefined' && (isTauri() || window.location?.protocol === 'file:'));

  if (cloudClient || nativeApp) {
    if (!hasStored) return true;
    // Remplacer un fallback émulateur / bouclage resté en localStorage sur le client hébergé.
    if (cloudClient && stored && isLoopbackOrEmulatorUrl(String(stored))) return true;
    return false;
  }

  try {
    const cloudHost = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`).hostname;
    if (cloudHost && host && cloudHost === host) return true;
  } catch {
    // ignore
  }

  // Web local sans URL encore enregistrée : accepter une URL cloud utilisable.
  return !hasStored;
}

/**
 * Applique l'URL serveur du compte cloud si elle est pertinente pour cet appareil.
 * Retourne l'URL écrite, ou null si rien n'a changé.
 */
export function applyCloudBackendUrlIfUsable(
  cloudConfig: CloudBackendConfigLike | null | undefined,
): string | null {
  const raw = cloudConfig?.backendUrl?.trim();
  if (!raw) return null;
  const url = raw.replace(/\/$/, '');
  if (!shouldApplyCloudBackendUrl(url)) return null;
  try {
    setBackendUrl(url);
    setMyBackendUrl(url);
    return url;
  } catch {
    return null;
  }
}
