/**
 * Changement d'URL serveur : ne pas jeter la session cloud.
 *
 * Avant, ServerSettings / runtime config appelaient `serverApi.logout()` qui
 * effaçait access_token + popcorn_user tout en laissant (parfois) le token cloud.
 * La navbar voyait une déconnexion ; les appels sans X-User-ID / Bearer partiel
 * renvoyaient 401.
 */

import { TokenManager } from './storage.js';

export type PreserveSessionDeps = {
  clearServerSessionToken: () => void;
  getCloudAccessToken: () => string | null;
  getCloudRefreshToken: () => string | null;
  saveTokens: (access: string, refresh: string) => void;
  getUser: () => { id?: string } | null;
  /** Optionnel : resync l'utilisateur cloud vers le nouveau serveur. */
  syncCloudUser?: () => void | Promise<void>;
  clearLocalSession?: () => void;
};

/**
 * Après un changement d'URL backend :
 * - conserve la session cloud ; retire la session locale `pls1.` (liée à l'ancien serveur) ;
 * - ré-aligne access_token sur le token cloud s'il existe ;
 * - conserve popcorn_user.
 * Retourne true si une identité cloud (ou utilisateur) reste utilisable.
 */
export function preserveSessionOnServerChange(deps?: Partial<PreserveSessionDeps>): boolean {
  const clearServerSessionToken =
    deps?.clearServerSessionToken ?? (() => TokenManager.clearServerSessionToken());
  const getCloudAccessToken = deps?.getCloudAccessToken ?? (() => TokenManager.getCloudAccessToken());
  const getCloudRefreshToken = deps?.getCloudRefreshToken ?? (() => TokenManager.getCloudRefreshToken());
  const getUser = deps?.getUser ?? (() => TokenManager.getUser());

  clearServerSessionToken();

  const cloudAccess = getCloudAccessToken();
  const cloudRefresh = getCloudRefreshToken();

  if (typeof window !== 'undefined') {
    void import('../dashboard-cache.js').then((m) => m.clearDashboardCache()).catch(() => {});
  }

  if (!cloudAccess) {
    // Session locale liée à l'ancien serveur : ne pas la transmettre au nouveau.
    if (deps?.clearLocalSession) {
      deps.clearLocalSession();
    } else if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('popcorn_user');
        window.dispatchEvent(new Event('popcorn-auth-changed'));
      } catch {
        // ignore
      }
    }
    return false;
  }

  if (cloudRefresh && deps?.saveTokens) {
    deps.saveTokens(cloudAccess, cloudRefresh);
  } else if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('access_token', cloudAccess);
      if (cloudRefresh) localStorage.setItem('refresh_token', cloudRefresh);
      else localStorage.removeItem('refresh_token');
      window.dispatchEvent(new Event('popcorn-auth-changed'));
    } catch {
      // ignore
    }
  }

  if (deps?.syncCloudUser) {
    try {
      void Promise.resolve(deps.syncCloudUser()).catch(() => undefined);
    } catch {
      // ignore
    }
  }

  return !!(cloudAccess || getUser()?.id);
}

/**
 * Session « connectée » pour l'UI : JWT local, token cloud, ou session serveur pls1.
 */
export function hasUsableAuthSession(opts?: {
  accessToken?: string | null;
  cloudAccessToken?: string | null;
  serverSessionToken?: string | null;
}): boolean {
  const access =
    opts?.accessToken !== undefined
      ? opts.accessToken
      : typeof window !== 'undefined'
        ? localStorage.getItem('access_token')
        : null;
  const cloud =
    opts?.cloudAccessToken !== undefined
      ? opts.cloudAccessToken
      : TokenManager.getCloudAccessToken();
  const session =
    opts?.serverSessionToken !== undefined
      ? opts.serverSessionToken
      : TokenManager.getServerSessionToken();
  return !!(access || cloud || session);
}
