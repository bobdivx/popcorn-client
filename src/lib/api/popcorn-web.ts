/**
 * Utilitaires pour appeler l'API popcorn-web
 * popcorn-client et popcorn-server ne doivent JAMAIS accéder directement à Turso
 * Ils doivent passer par les routes API de popcorn-web
 */
import { isTauri } from '../utils/tauri.js';
import { TokenManager } from '../client/storage.js';
import { POPCORNN_WEB_ORIGIN, normalizeOfficialUrl, resolvePopcornWebOrigin } from '../domains';
import { sanitizeAuthReturnTo } from '../auth/return-allowlist';

// URL canonique du site popcorn-web (auth, abonnements, API cloud). Par défaut : popcornn.jeser.app.
// Override via PUBLIC_POPCORN_WEB_URL ou POPCORN_WEB_URL au build si déploiement custom.
const POPCORN_WEB_BASE = resolvePopcornWebOrigin(
  import.meta.env.PUBLIC_POPCORN_WEB_URL || import.meta.env.POPCORN_WEB_URL || POPCORNN_WEB_ORIGIN,
);

/**
 * Obtient l'URL de base du site popcorn-web (sans /api/v1).
 */
export function getPopcornWebBaseUrl(): string {
  return POPCORN_WEB_BASE.replace(/\/$/, '');
}

/**
 * Obtient l'URL de base de l'API popcorn-web.
 * En dev navigateur, utilise le proxy Vite (/api/v1 → popcornn.jeser.app) pour éviter CORS sur localhost.
 */
export function getPopcornWebApiUrl(): string {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    return '/api/v1';
  }
  return getPopcornWebBaseUrl() + '/api/v1';
}

/**
 * Supprime les clés dont la valeur est null ou undefined (récursif).
 * Évite d'envoyer des null que l'API cloud peut rejeter (400 Invalid input).
 */
function sanitizeConfigForApi<T>(obj: T): T {
  if (obj === null || obj === undefined) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeConfigForApi(item)) as T;
  }
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== null && v !== undefined) {
        out[k] = sanitizeConfigForApi(v);
      }
    }
    return out as T;
  }
  return obj;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    // Améliorer les messages d'erreur pour les erreurs CORS
    if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
      // Créer une erreur plus descriptive pour CORS
      const corsError = new Error(`CORS bloque l'accès à ${url}. En mode navigateur web, l'accès direct à popcorn-web est bloqué par CORS. En Tauri Android/Desktop, native-fetch contourne CORS.`);
      (corsError as any).isCorsError = true;
      throw corsError;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

type JsonResult =
  | { ok: true; status: number; data: any }
  | { ok: false; status: number; data: any; rawText?: string };

async function requestJson(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<JsonResult> {
  // Essayer d'abord fetch standard (fonctionne maintenant que CORS est configuré partout)
  try {
    const response = await fetchJsonWithTimeout(url, init, timeoutMs);
    const rawText = await response.text().catch(() => '');
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }

    if (response.ok) return { ok: true, status: response.status, data };
    return { ok: false, status: response.status, data, rawText };
  } catch (error) {
    // Si fetch standard échoue (CORS ou autre), et qu'on est en Tauri, essayer native-fetch
    const isCorsError = error instanceof Error && (
      (error as any).isCorsError ||
      error.message.includes('CORS') ||
      error.message.includes('Failed to fetch') ||
      error.message.includes('Access-Control-Allow-Origin') ||
      error.message.includes('blocked by CORS policy')
    );
    
    // En Tauri, utiliser native-fetch comme fallback si fetch standard échoue
    if (isTauri() && (isCorsError || error instanceof TypeError)) {
      const logNative = async (message: string) => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('log-message', { message });
        } catch {
          // ignore
        }
      };

      try {
        const { invoke } = await import('@tauri-apps/api/core');

        const method =
          (init as any)?.method && typeof (init as any).method === 'string' ? (init as any).method : 'GET';

        const headerPairs: Array<[string, string]> = [];
        try {
          const headersObj = new Headers((init as any)?.headers as any);
          headersObj.forEach((value, key) => headerPairs.push([key, value]));
        } catch {
          // ignore
        }

        const body =
          typeof (init as any)?.body === 'string' || (init as any)?.body instanceof String
            ? String((init as any).body)
            : undefined;

        let nativeRes: any;
        try {
          nativeRes = await invoke('native-fetch', {
            url,
            method,
            headers: headerPairs,
            body,
            timeoutMs,
          } as any);
        } catch (invokeError) {
          const errorMsg = invokeError instanceof Error ? invokeError.message : String(invokeError);
          // Si native-fetch n'est pas disponible, utiliser plugin-http
          if (errorMsg.includes('not found') || errorMsg.includes('Command native-fetch')) {
            const { fetch: httpFetch } = await import('@tauri-apps/plugin-http');
            const httpResponse = await httpFetch(url, {
              method: method as any,
              headers: Object.fromEntries(headerPairs),
              body: body,
            } as any);
            
            const responseBody = await httpResponse.text();
            return {
              ok: httpResponse.ok,
              status: httpResponse.status,
              data: responseBody ? JSON.parse(responseBody) : {},
              rawText: responseBody,
            };
          }
          throw invokeError;
        }

        const response = new Response(nativeRes?.body ?? '', {
          status: nativeRes?.status ?? 0,
          headers: (() => {
            const h = new Headers();
            try {
              for (const [k, v] of (nativeRes?.headers || []) as Array<[string, string]>) {
                if (k) h.set(k, v);
              }
            } catch {
              // ignore
            }
            return h;
          })(),
        });

        const rawText = await response.text().catch(() => '');
        let data: any = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          data = {};
        }

        if (response.ok) return { ok: true, status: response.status, data };
        return { ok: false, status: response.status, data, rawText };
      } catch (e) {
        const eStr = typeof e === 'string' ? e : e instanceof Error ? e.message || '' : String(e);
        await logNative(
          `[popcorn-debug] popcorn-web requestJson fallback failed url=${url} err=${JSON.stringify({
            type: typeof e,
            value: eStr,
          })}`
        );

        // Sur AbortError: simuler "API indisponible"
        if (e instanceof Error && e.name === 'AbortError') {
          return { ok: false, status: 0, data: {}, rawText: 'timeout' };
        }

        // Propager l'erreur
        throw e;
      }
    }
    
    // En mode navigateur web, si CORS bloque encore (ne devrait plus arriver avec CORS configuré)
    if (isCorsError) {
      return { 
        ok: false, 
        status: 0, 
        data: { 
          corsError: true,
          message: 'CORS bloque l\'accès. Vérifiez que popcorn-web a CORS configuré pour cet endpoint.'
        }, 
        rawText: 'CORS_ERROR' 
      };
    }
    
    // Pour les autres erreurs, les propager
    throw error;
  }
}

/** Délai des appels d'authentification cloud (popcornn.app peut mettre > 10 s à répondre). */
export const CLOUD_AUTH_TIMEOUT_MS = 25000;
/** Pause avant l'unique nouvelle tentative (timeout / 5xx). */
const CLOUD_AUTH_RETRY_DELAY_MS = 1000;
export const CLOUD_TIMEOUT_MESSAGE = 'Le service cloud met trop de temps à répondre. Réessayez.';

/** Le service cloud n'a pas répondu à temps, même après la nouvelle tentative. */
export class CloudTimeoutError extends Error {
  readonly code = 'CloudTimeout';
  constructor(message: string = CLOUD_TIMEOUT_MESSAGE) {
    super(message);
    this.name = 'CloudTimeoutError';
  }
}

export function isCloudTimeoutError(error: unknown): error is CloudTimeoutError {
  return (
    error instanceof CloudTimeoutError ||
    (error instanceof Error && (error as Error & { code?: string }).code === 'CloudTimeout')
  );
}

/** Abandon par AbortController (timeout) : `AbortError` / `TimeoutError`, ou « Fetch is aborted » (WebView). */
export function isAbortLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; message?: string };
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /\babort(ed)?\b/i.test(msg);
}

function isTimeoutResult(res: JsonResult): boolean {
  return !res.ok && res.status === 0 && res.rawText === 'timeout';
}

function isRetryableServerStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}

/**
 * `requestJson` pour l'authentification cloud : délai long et UNE nouvelle tentative
 * sur timeout (AbortError) ou réponse 5xx. Après la 2e tentative :
 * - timeout → `CloudTimeoutError` (message distinct de « service indisponible ») ;
 * - 5xx → la réponse est renvoyée telle quelle (l'appelant la traite comme indisponible).
 * Les autres erreurs (4xx, réseau, CORS) ne sont pas réessayées.
 */
export async function requestCloudAuthJson(
  url: string,
  init: RequestInit,
  timeoutMs: number = CLOUD_AUTH_TIMEOUT_MS,
  retries: number = 1
): Promise<JsonResult> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= retries;
    let timedOut = false;
    try {
      const res = await requestJson(url, init, timeoutMs);
      if (isTimeoutResult(res)) {
        timedOut = true;
      } else if (!res.ok && isRetryableServerStatus(res.status) && !last) {
        console.warn(`[POPCORN-WEB] ${res.status} sur ${url}, nouvelle tentative…`);
      } else {
        return res;
      }
    } catch (error) {
      if (!isAbortLikeError(error)) throw error;
      timedOut = true;
    }
    if (last) {
      if (timedOut) throw new CloudTimeoutError();
    } else if (timedOut) {
      console.warn(`[POPCORN-WEB] Pas de réponse après ${timeoutMs} ms sur ${url}, nouvelle tentative…`);
    }
    await new Promise((resolve) => setTimeout(resolve, CLOUD_AUTH_RETRY_DELAY_MS));
  }
}

/**
 * Connecte un utilisateur via l'API popcorn-web
 * @param email Email de l'utilisateur
 * @param password Mot de passe
 * @returns Réponse avec user et tokens, ou null si l'API n'est pas disponible
 * @throws Error si les identifiants sont incorrects ou si une erreur réseau se produit
 */
export async function loginCloud(email: string, password: string): Promise<{
  user: {
    id: string;
    email: string;
    is_admin?: boolean; // Statut admin si disponible
  };
  accessToken: string;
  refreshToken: string;
  jwtSecret?: string;
  requires2FA?: boolean;
  tempToken?: string;
} | null> {
  const apiUrl = getPopcornWebApiUrl();
  const fullUrl = `${apiUrl}/auth/login`;
  
  try {
    const res = await requestCloudAuthJson(
      fullUrl,
      {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
      },
      CLOUD_AUTH_TIMEOUT_MS
    );

    if (!res.ok) {
      // Si l'API n'est pas disponible (erreur serveur)
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.error('[POPCORN-WEB] API non disponible:', {
          status: res.status,
          body: res.rawText || res.data,
        });
        return null;
      }
      
      // Pour les erreurs 401 (identifiants incorrects), propager l'erreur
      const errorData = res.data || {};
      
      const errorMessage = errorData.message || `Erreur ${res.status} lors de la connexion`;
      console.error('[POPCORN-WEB] Erreur API:', {
        status: res.status,
        message: errorMessage,
        data: errorData,
      });
      
      // Créer une erreur avec le statut pour que la route puisse la gérer
      const error = new Error(errorMessage) as Error & { status?: number; code?: string };
      error.status = res.status;
      error.code = typeof errorData.error === 'string' ? errorData.error : undefined;
      throw error;
    }

    const data = res.data;
    
    // Vérifier si la 2FA est requise
    if (data?.success && data?.requires2FA) {
      return {
        user: { id: '', email: email }, // User sera rempli après vérification 2FA
        accessToken: '',
        refreshToken: '',
        requires2FA: true,
        tempToken: data.data?.tempToken,
      };
    }
    
    if (data?.success && data?.data) {
      return {
        user: data.data.user,
        accessToken: data.data.accessToken,
        refreshToken: data.data.refreshToken,
        jwtSecret: data.data.jwtSecret,
      };
    }

    console.error('[POPCORN-WEB] Réponse invalide:', {
      data,
      success: data?.success,
      hasData: !!data?.data,
      dataString: JSON.stringify(data, null, 2)
    });
    throw new Error('Réponse invalide de l\'API');
  } catch (error) {
    // Pas de réponse à temps (après la nouvelle tentative) : message distinct de « indisponible »
    if (isCloudTimeoutError(error)) {
      console.error('[POPCORN-WEB] Timeout lors de la connexion:', {
        url: fullUrl,
        timeout: `${CLOUD_AUTH_TIMEOUT_MS / 1000}s x2`,
      });
      throw error;
    }
    
    // Si c'est une erreur réseau (fetch failed), retourner null
    if (error instanceof TypeError) {
      console.error('[POPCORN-WEB] Erreur réseau:', {
        message: error.message,
        name: error.name,
        stack: error.stack,
        url: fullUrl,
      });
      return null;
    }
    
    // Si c'est une erreur de connexion (ECONNREFUSED, etc.)
    if (error instanceof Error && (
      error.message.includes('fetch') ||
      error.message.includes('network') ||
      error.message.includes('ECONNREFUSED') ||
      error.message.includes('Failed to fetch') ||
      error.message.includes('ENOTFOUND') ||
      error.message.includes('ECONNRESET')
    )) {
      console.error('[POPCORN-WEB] Erreur de connexion réseau:', {
        message: error.message,
        name: error.name,
        url: fullUrl,
      });
      return null;
    }
    
    // Pour les autres erreurs (401, etc.), les propager
    console.error('[POPCORN-WEB] Erreur lors de la connexion:', {
      error,
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : 'Unknown',
      url: fullUrl,
    });
    throw error;
  }
}

export async function getOidcAvailable(): Promise<boolean> {
  try {
    const res = await requestJson(`${getPopcornWebApiUrl()}/auth/oidc/available`, {}, 8000);
    return !!(res.ok && res.data?.data?.available);
  } catch {
    return false;
  }
}

export async function getOidcStatus(email: string): Promise<{ ssoRequired: boolean; message?: string }> {
  try {
    const res = await requestJson(
      `${getPopcornWebApiUrl()}/auth/oidc/status?email=${encodeURIComponent(email)}`,
      {},
      8000
    );
    return {
      ssoRequired: !!(res.ok && res.data?.data?.ssoRequired),
      message: res.data?.data?.message,
    };
  } catch {
    return { ssoRequired: false };
  }
}

export function getOidcStartUrl(returnTo: string): string {
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : null;
  const safeReturnTo = sanitizeAuthReturnTo(returnTo, currentOrigin);
  const params = new URLSearchParams({ returnTo: safeReturnTo });
  return `${getPopcornWebApiUrl()}/auth/oidc/start?${params.toString()}`;
}

export async function completeOidcTicket(ticket: string): Promise<{
  user: { id: string; email: string; is_admin?: boolean; username?: string };
  accessToken: string;
  refreshToken: string;
  jwtSecret?: string;
} | null> {
  const res = await requestCloudAuthJson(
    `${getPopcornWebApiUrl()}/auth/oidc/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket }),
    },
    CLOUD_AUTH_TIMEOUT_MS
  );
  if (!res.ok || !res.data?.success || !res.data?.data) {
    const message = res.data?.message || 'Connexion Pocket ID échouée';
    const error = new Error(message) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  return {
    user: res.data.data.user,
    accessToken: res.data.data.accessToken,
    refreshToken: res.data.data.refreshToken,
    jwtSecret: res.data.data.jwtSecret,
  };
}

export async function getOidcLinkStatus(): Promise<{ available: boolean; linked: boolean }> {
  const token = TokenManager.getCloudAccessToken() || TokenManager.getAccessToken();
  const res = await requestJson(
    `${getPopcornWebApiUrl()}/auth/oidc/link-status`,
    {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
    8000
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Impossible de lire l’état Pocket ID');
  }
  return {
    available: !!res.data.data?.available,
    linked: !!res.data.data?.linked,
  };
}

export async function startOidcLink(returnTo: string): Promise<string> {
  const token = TokenManager.getCloudAccessToken() || TokenManager.getAccessToken();
  const res = await requestJson(
    `${getPopcornWebApiUrl()}/auth/oidc/link-start`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        returnTo: sanitizeAuthReturnTo(
          returnTo,
          typeof window !== 'undefined' ? window.location.origin : null,
        ),
      }),
    },
    10000
  );
  if (!res.ok || !res.data?.success || !res.data?.data?.redirectUrl) {
    throw new Error(res.data?.message || 'Impossible de démarrer la liaison Pocket ID');
  }
  return res.data.data.redirectUrl as string;
}

export async function unlinkOidc(): Promise<void> {
  const token = TokenManager.getCloudAccessToken() || TokenManager.getAccessToken();
  const res = await requestJson(
    `${getPopcornWebApiUrl()}/auth/oidc/unlink`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
    10000
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Impossible de délier Pocket ID');
  }
}

/**
 * Crée un compte cloud via l'API popcorn-web
 * @param email Email de l'utilisateur
 * @param password Mot de passe
 * @returns Réponse avec user et tokens, ou null si l'API n'est pas disponible
 */
export async function registerCloud(email: string, password: string): Promise<{
  user: {
    id: string;
    email: string;
  };
  accessToken: string;
  refreshToken: string;
  jwtSecret?: string;
  grantsAdmin?: boolean;
} | null> {
  try {
    const apiUrl = getPopcornWebApiUrl();
    const fullUrl = `${apiUrl}/auth/register`;
    const res = await requestCloudAuthJson(
      fullUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      },
      CLOUD_AUTH_TIMEOUT_MS
    );

    if (!res.ok) {
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.warn('[POPCORN-WEB] API non disponible pour l\'inscription cloud');
        return null;
      }
      
      const errorData = res.data || {};
      throw new Error(errorData.message || 'Erreur lors de l\'inscription');
    }

    const data = res.data;
    
    if (data.success && data.data) {
      return {
        user: data.data.user,
        accessToken: data.data.accessToken,
        refreshToken: data.data.refreshToken,
        jwtSecret: data.data.jwtSecret,
        grantsAdmin: data.data.grantsAdmin || false,
      };
    }

    throw new Error('Réponse invalide de l\'API');
  } catch (error) {
    if (isCloudTimeoutError(error)) {
      console.warn('[POPCORN-WEB] Timeout lors de l\'inscription cloud');
      throw error;
    }
    console.warn('[POPCORN-WEB] Impossible de contacter l\'API popcorn-web:', error);
    if (error instanceof Error && error.message.includes('Erreur')) {
      throw error;
    }
    return null;
  }
}

/**
 * Valide un code d'invitation via l'API popcorn-web
 * @param code Code d'invitation à valider
 * @returns Résultat de la validation ou null si l'API n'est pas disponible
 */
export async function validateInvitationCloud(code: string): Promise<{
  isValid: boolean;
  reason?: string;
  message?: string;
  grantsAdmin?: boolean;
} | null> {
  try {
    const apiUrl = getPopcornWebApiUrl();
    const fullUrl = `${apiUrl}/invitations/validate`;
    const res = await requestJson(
      fullUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      },
      10000
    );

    if (!res.ok) {
      // Si l'API n'est pas disponible, retourner null (pas d'erreur)
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.warn('[POPCORN-WEB] API non disponible pour valider l\'invitation cloud');
        return null;
      }
      
      const errorData = res.data || {};
      return {
        isValid: false,
        reason: 'api_error',
        message: errorData.message || 'Erreur lors de la validation de l\'invitation',
      };
    }

    const data = res.data;
    
    if (data.success && data.data) {
      return {
        isValid: data.data.isValid || false,
        reason: data.data.reason,
        message: data.data.message,
        grantsAdmin: data.data.grantsAdmin || false,
      };
    }

    return {
      isValid: false,
      reason: 'invalid',
      message: 'Code d\'invitation invalide',
    };
  } catch (error) {
    // Si l'API n'est pas accessible, retourner null (pas d'erreur fatale)
    console.warn('[POPCORN-WEB] Impossible de contacter l\'API popcorn-web:', error);
    return null;
  }
}

/**
 * Interface pour une définition d'indexer depuis popcorn-web
 */
export interface IndexerDefinition {
  id: string;
  name: string;
  version: string;
  description: string | null;
  protocol: 'rest' | 'torznab' | 'newznab' | 'custom';
  requiresApiKey: boolean;
  requiresAuth: boolean;
  searchEndpoint: string;
  searchMethod: string;
  searchParams: Record<string, string>;
  responseMapping: Record<string, any>;
  categoryMapping: Record<string, any>;
  ui: Record<string, any>;
  customScript: string | null;
  testConfig: Record<string, any> | null;
  documentation: Record<string, any> | null;
  country?: string | null;
  language?: string | null;
  createdBy?: string | null;
  /** Type de connexion (Jackett): public | semi-private | private */
  type?: 'public' | 'semi-private' | 'private' | null;
  /** Template d'URL de téléchargement .torrent (placeholders: {baseUrl}, {id}, {apiKey}) */
  downloadUrlTemplate?: string | null;
  /** URLs connues de l'indexer (optionnel) */
  links?: string[] | null;
  /** Caps (categorymappings, modes) - optionnel */
  caps?: Record<string, unknown> | null;
  /** Configuration optionnelle pour un flux RSS personnalisé */
  rssConfig?: { urlTemplate: string; params?: string[]; format?: string } | null;
  /** True si cette définition est un proxy Jackett (nécessite Jackett installé ; option "Utiliser Jackett") */
  isJackettProxy?: boolean;
}

/**
 * Configuration publique des publicités (pré-roll)
 */
export interface AdsConfig {
  enabled: boolean;
  adId?: string | null;
  type: 'image' | 'video' | 'google' | 'google_display';
  imageUrl: string | null;
  videoUrl: string | null;
  clickUrl: string | null;
  googleAdTagUrl: string | null;
  googleAdClient: string | null;
  googleAdSlot: string | null;
  showSkip: boolean;
  skipDelaySeconds: number;
  maxDurationSeconds: number;
  frequency: 'always' | 'once_per_session' | 'once_per_day';
  muted: boolean;
  showCountdown: boolean;
}

let cachedAdsConfig: AdsConfig | null = null;
let cachedAdsConfigAt = 0;

/**
 * Récupère la configuration publique des publicités (pré-roll).
 * Sur TV/webOS, l'appel direct à popcorn-web peut échouer (CORS, blocage). On peut passer
 * l'URL de base du backend (popcorn-server) pour utiliser le proxy GET /api/client/public/settings.
 */
export async function getPublicAdsSettings(serverBaseUrlForProxy?: string): Promise<AdsConfig | null> {
  try {
    const now = Date.now();
    if (cachedAdsConfig && now - cachedAdsConfigAt < 5 * 60 * 1000) {
      return cachedAdsConfig;
    }

    // En priorité : passer par le proxy du backend (CasaOS/Docker, TV) pour éviter CORS / blocage vers popcorn-web
    if (serverBaseUrlForProxy) {
      const proxyUrl = `${serverBaseUrlForProxy.replace(/\/$/, '')}/api/client/public/settings`;
      const resProxy = await requestJson(
        proxyUrl,
        { method: 'GET', headers: { 'Content-Type': 'application/json' } },
        8000
      );
      if (resProxy.ok && resProxy.data?.success) {
        const adsConfig = resProxy.data?.data?.adsConfig as AdsConfig | undefined;
        if (adsConfig) {
          cachedAdsConfig = adsConfig;
          cachedAdsConfigAt = now;
          return adsConfig;
        }
      }
    }

    const apiUrl = `${getPopcornWebApiUrl()}/public/settings`;
    const res = await requestJson(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      8000
    );

    if (!res.ok || !res.data?.success) {
      return null;
    }
    const adsConfig = res.data?.data?.adsConfig as AdsConfig | undefined;
    if (!adsConfig) return null;
    cachedAdsConfig = adsConfig;
    cachedAdsConfigAt = now;
    return adsConfig;
  } catch (error) {
    if (serverBaseUrlForProxy) {
      try {
        const proxyUrl = `${serverBaseUrlForProxy.replace(/\/$/, '')}/api/client/public/settings`;
        const res = await requestJson(
          proxyUrl,
          { method: 'GET', headers: { 'Content-Type': 'application/json' } },
          8000
        );
        if (res.ok && res.data?.success) {
          const adsConfig = res.data?.data?.adsConfig as AdsConfig | undefined;
          if (adsConfig) {
            cachedAdsConfig = adsConfig;
            cachedAdsConfigAt = Date.now();
            return adsConfig;
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  }
}

/**
 * Enregistre un événement publicitaire (impression/skip/complete)
 */
export async function sendAdEvent(adId: string, eventType: 'impression' | 'skip' | 'complete'): Promise<void> {
  enqueueAdEvent({ adId, eventType });
}

type AdEvent = { adId: string; eventType: 'impression' | 'skip' | 'complete' };

const adEventQueue: AdEvent[] = [];
let adEventFlushTimer: number | null = null;

function ensureAdEventListeners() {
  if (typeof window === 'undefined') return;
  if ((window as any).__adEventListenersAttached) return;
  (window as any).__adEventListenersAttached = true;
  window.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushAdEvents(true);
    }
  });
  window.addEventListener('beforeunload', () => {
    flushAdEvents(true);
  });
}

function enqueueAdEvent(event: AdEvent) {
  adEventQueue.push(event);
  ensureAdEventListeners();
  if (adEventQueue.length >= 10) {
    flushAdEvents(false);
    return;
  }
  if (adEventFlushTimer !== null) return;
  adEventFlushTimer = window.setTimeout(() => {
    adEventFlushTimer = null;
    flushAdEvents(false);
  }, 500);
}

async function flushAdEvents(useBeacon: boolean) {
  if (adEventQueue.length === 0) return;
  const batch = adEventQueue.splice(0, adEventQueue.length);
  const apiUrl = `${getPopcornWebApiUrl()}/public/ad-events/bulk`;
  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([JSON.stringify({ events: batch })], { type: 'application/json' });
      navigator.sendBeacon(apiUrl, blob);
      return;
    } catch {
      // fallback to fetch
    }
  }
  try {
    await requestJson(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
      },
      8000
    );
  } catch {
    // ignore
  }
}

/**
 * Corps pour créer ou mettre à jour une définition d'indexer (tous les champs sauf createdBy)
 */
export type IndexerDefinitionBody = Omit<IndexerDefinition, 'createdBy'>;

/**
 * Récupère toutes les définitions d'indexers actives depuis popcorn-web
 * @returns Liste des définitions d'indexers ou null si l'API n'est pas disponible
 */
export async function getIndexerDefinitions(): Promise<IndexerDefinition[] | null> {
  try {
    const apiUrl = getPopcornWebApiUrl();
    const fullUrl = `${apiUrl}/indexer-definitions`;
    
    const res = await requestJson(
      fullUrl,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      },
      10000
    );

    if (!res.ok) {
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.warn('[POPCORN-WEB] API non disponible pour récupérer les définitions d\'indexers');
        return null;
      }
      
      const errorData = res.data || {};
      console.error('[POPCORN-WEB] Erreur lors de la récupération des définitions:', errorData);
      return null;
    }

    const data = res.data;
    
    if (data.success && data.data && Array.isArray(data.data.definitions)) {
      return data.data.definitions;
    }

    return null;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      console.warn('[POPCORN-WEB] Timeout lors de la récupération des définitions d\'indexers');
      return null;
    }
    
    // Détecter les erreurs CORS (normales en mode navigateur web)
    const isCorsError = error instanceof Error && (
      error.message.includes('CORS') ||
      error.message.includes('Failed to fetch') ||
      error.message.includes('Access-Control-Allow-Origin') ||
      error.message.includes('blocked by CORS policy')
    );
    
    if (isCorsError) {
      return null;
    }
    
    console.warn('[POPCORN-WEB] Impossible de récupérer les définitions d\'indexers:', error);
    return null;
  }
}

/**
 * Récupère les définitions d'indexers en passant par le backend (proxy) si disponible,
 * sinon via l'appel direct à popcorn-web. À utiliser pour l'ajout d'indexer afin d'éviter
 * CORS et timeouts (liste complète, recherche).
 * @param backendBaseUrl URL de base du backend (ex. http://localhost:3000) ou null pour ignorer le proxy
 * @returns Liste des définitions ou null
 */
export async function getIndexerDefinitionsWithBackendFallback(
  backendBaseUrl: string | null
): Promise<IndexerDefinition[] | null> {
  const base = backendBaseUrl?.trim().replace(/\/$/, '');
  if (!base) {
    return getIndexerDefinitions();
  }
  try {
    const url = `${base}/api/client/indexer-definitions`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);
    const response = await fetch(url, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));
    const rawText = await response.text().catch(() => '');
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      return null;
    }
    if (response.ok && data.success && data.data && Array.isArray(data.data.definitions)) {
      return data.data.definitions;
    }
  } catch {
    // Backend injoignable ou erreur : on continue avec l'appel direct
  }
  return getIndexerDefinitions();
}

/**
 * Crée une définition d'indexer (utilisateur authentifié, created_by = userId)
 */
export async function createIndexerDefinition(
  body: IndexerDefinitionBody
): Promise<{ success: boolean; id?: string; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/indexer-definitions`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      10000
    );
    if (!res.ok) {
      const msg =
        res.status === 401
          ? 'UNAUTHORIZED_CLOUD'
          : (res.data as any)?.message || 'Erreur lors de la création';
      return { success: false, message: msg };
    }
    const data = res.data as any;
    return { success: true, id: data?.data?.id };
  } catch (error) {
    console.warn('[POPCORN-WEB] createIndexerDefinition:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur réseau' };
  }
}

/**
 * Met à jour une définition d'indexer (créateur ou admin)
 */
export async function updateIndexerDefinition(
  id: string,
  body: Partial<IndexerDefinitionBody>
): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/indexer-definitions/${encodeURIComponent(id)}`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      10000
    );
    if (!res.ok) {
      const msg =
        res.status === 401
          ? 'UNAUTHORIZED_CLOUD'
          : (res.data as any)?.message || 'Erreur lors de la mise à jour';
      return { success: false, message: msg };
    }
    return { success: true };
  } catch (error) {
    console.warn('[POPCORN-WEB] updateIndexerDefinition:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur réseau' };
  }
}

/**
 * Supprime une définition d'indexer (créateur ou admin)
 */
export async function deleteIndexerDefinition(id: string): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/indexer-definitions/${encodeURIComponent(id)}`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) {
      const msg =
        res.status === 401
          ? 'UNAUTHORIZED_CLOUD'
          : (res.data as any)?.message || 'Erreur lors de la suppression';
      return { success: false, message: msg };
    }
    return { success: true };
  } catch (error) {
    console.warn('[POPCORN-WEB] deleteIndexerDefinition:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur réseau' };
  }
}

/**
 * Envoie les captures d'écran (générées par le backend) vers popcorn-web pour hébergement public.
 * Les URLs dans la description C411 pourront ainsi pointer vers https://popcornn.jeser.app/... et s'afficher sur le tracker.
 * @param mediaId — identifiant du média local (UUID)
 * @param backendBaseUrl — URL de base du backend (ex. http://localhost:3000) pour récupérer les images
 * @param count — nombre de captures (0, 1, 2 ou 3)
 * @returns success et message d'erreur éventuel
 */
export async function uploadScreenshotsToCloud(
  mediaId: string,
  backendBaseUrl: string,
  count: number
): Promise<{ success: boolean; message?: string }> {
  const token = TokenManager.getCloudAccessToken();
  if (!token) {
    return { success: false, message: 'Token cloud manquant' };
  }
  const base = backendBaseUrl.replace(/\/$/, '');
  // Envoyer en JSON (base64) au lieu de multipart pour éviter le blocage
  // « Cross-site POST form submissions are forbidden » (Astro CSRF / navigateur).
  // Le backend convertit en multipart avant d'appeler popcorn-web.
  const apiUrl = `${base}/api/client/uploader/screenshots-to-cloud`;

  // Redimensionne une capture en JPEG allégé côté navigateur pour éviter les erreurs 413.
  async function downscaleToJpeg(blob: Blob, maxWidth = 1280): Promise<Blob> {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return blob;
    }
    return new Promise<Blob>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(blob);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (resized) => {
              if (resized) {
                resolve(resized);
              } else {
                resolve(blob);
              }
            },
            'image/jpeg',
            0.75
          );
        } catch {
          resolve(blob);
        }
      };
      img.onerror = () => resolve(blob);
      img.src = URL.createObjectURL(blob);
    });
  }

  async function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result as string;
        const base64 = dataUrl.split(',')[1];
        resolve(base64 ?? '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  try {
    const filesBase64: string[] = [];
    for (let i = 0; i < count; i++) {
      const imgUrl = `${base}/api/library/uploader/screenshots/${encodeURIComponent(mediaId)}/${i}.png`;
      const res = await fetch(imgUrl, { method: 'GET' });
      if (!res.ok) {
        return { success: false, message: `Impossible de récupérer la capture ${i + 1} depuis le backend` };
      }
      const originalBlob = await res.blob();
      const jpegBlob = await downscaleToJpeg(originalBlob, 1280);
      filesBase64.push(await blobToBase64(jpegBlob));
    }
    const body = JSON.stringify({ media_id: mediaId, files: filesBase64 });
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json' },
      },
      20000
    );
    if (!res.ok) {
      const msg = res.data?.message || res.data?.error || `Erreur ${res.status}`;
      console.warn('[POPCORN-WEB] uploadScreenshotsToCloud:', msg);
      return { success: false, message: msg };
    }
    return { success: true };
  } catch (e) {
    console.warn('[POPCORN-WEB] uploadScreenshotsToCloud réseau/exception:', e);
    return { success: false, message: e instanceof Error ? e.message : 'Erreur réseau' };
  }
}

/**
 * Interface pour la configuration utilisateur
 */
export interface UserConfig {
  /** URL du backend Rust (pour configuration automatique sur nouveaux appareils) */
  backendUrl?: string | null;
  /** URL du client (interface) pour webOS / connexion rapide */
  clientUrl?: string | null;
  indexers?: Array<{
    id?: string;
    name: string;
    baseUrl: string;
    apiKey?: string | null;
    jackettIndexerName?: string | null;
    isEnabled?: boolean;
    isDefault?: boolean;
    priority?: number;
    indexerTypeId?: string | null;
    configJson?: string | null;
  }>;
  tmdbApiKey?: string | null;
  downloadLocation?: string | null;
  /** Langue de l'interface utilisateur */
  language?: 'fr' | 'en' | null;
  syncSettings?: {
    syncEnabled?: boolean;
    syncFrequencyMinutes?: number;
    maxTorrentsPerCategory?: number;
    rssIncrementalEnabled?: boolean;
    syncQueriesFilms?: string[];
    syncQueriesSeries?: string[];
    /** Paramètres d'affichage de la bibliothèque ( Films / Séries ). Vide = tout afficher. */
    libraryDisplay?: {
      showZeroSeedTorrents?: boolean;
      torrentsInitialLimit?: number;
      torrentsLoadMoreLimit?: number;
      torrentsRecentLimit?: number;
      /** Langues acceptées (ex: ["FRENCH","MULTI","VOSTFR"]). Vide = toutes */
      mediaLanguages?: string[];
      /** Qualité minimale ("480p"|"720p"|"1080p"|"2160p"|"4K"). Vide = toutes */
      minQuality?: string;
      /** Autoriser découverte / téléchargement des releases 3D. Défaut false. */
      allow3dTorrents?: boolean;
    } | null;
    /** IDs des indexers dont les torrents synchronisés sont visibles dans la bibliothèque. null = tous visibles. */
    visibleIndexerIds?: string[] | null;
  } | null;
  indexerCategories?: Record<string, {
    enabled: boolean;
    genres?: number[];
  }> | null;
  /** Paramètres de lecture (séries : skip intro, bouton épisode suivant) */
  playbackSettings?: {
    skipIntroEnabled?: boolean;
    nextEpisodeButtonEnabled?: boolean;
    introSkipSeconds?: number;
    nextEpisodeCountdownSeconds?: number;
    streamingMode?: 'hls' | 'direct';
    /** En mode streaming torrent : télécharger le média en entier (réservé abonnés). */
    streamingDownloadFull?: boolean;
    /** Délai de rétention des torrents en jours (abonnement streaming). null = garder indéfiniment. */
    streamingRetentionDays?: number | null;
  } | null;
  /** Dossiers de téléchargement par type (films, séries) — style Jellyfin */
  mediaPaths?: {
    filmsPath?: string | null;
    seriesPath?: string | null;
    defaultPath?: string | null;
  } | null;
  /** Dossiers externes (autre NAS, etc.) à inclure dans la bibliothèque */
  librarySources?: Array<{
    id: string;
    path: string;
    category: string;
    label?: string | null;
    share_with_friends: boolean;
  }> | null;
  /** URL pour ouvrir la page FlareSolverr dans le navigateur (synchronisée cloud) */
  flaresolverrOpenUrl?: string | null;
}

export interface CloudDevice {
  id: string;
  deviceName: string;
  deviceType: string | null;
  platform: string | null;
  clientVersion: string | null;
  createdAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  revocationReason: string | null;
}

export async function registerCloudDevice(params: {
  id?: string;
  deviceName: string;
  deviceType?: string;
  platform?: string;
  clientVersion?: string;
}): Promise<{ success: boolean; id?: string; message?: string }> {
  try {
    const token = TokenManager.getCloudAccessToken();
    if (!token) {
      return { success: false, message: 'Token cloud manquant' };
    }
    const apiUrl = `${getPopcornWebApiUrl()}/devices`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      8000
    );
    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur enregistrement appareil' };
    }
    const id = res.data?.data?.id as string | undefined;
    return { success: true, id };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : 'Erreur réseau' };
  }
}

export async function getCloudDevices(): Promise<CloudDevice[] | null> {
  try {
    const token = TokenManager.getCloudAccessToken();
    if (!token) {
      return null;
    }
    const apiUrl = `${getPopcornWebApiUrl()}/devices`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      8000
    );
    if (!res.ok || !res.data?.success) {
      return null;
    }
    const list = res.data?.data?.devices as CloudDevice[] | undefined;
    return Array.isArray(list) ? list : [];
  } catch {
    return null;
  }
}

/**
 * Sauvegarde la configuration utilisateur dans popcorn-web
 * @param config Configuration à sauvegarder
 * @param accessToken Token d'authentification (optionnel, utilise le token cloud si non fourni)
 * @returns Résultat de la sauvegarde
 */
export async function saveUserConfig(config: UserConfig, accessToken?: string): Promise<{
  success: boolean;
  message?: string;
} | null> {
  try {
    // Utiliser le token cloud si aucun token n'est fourni
    let tokenToUse = accessToken;
    if (!tokenToUse) {
      tokenToUse = TokenManager.getCloudAccessToken() || undefined;
      if (!tokenToUse) {
        console.warn('[POPCORN-WEB] Aucun token cloud disponible pour sauvegarder la configuration');
        return { success: false, message: 'Token d\'authentification cloud manquant' };
      }
    }
    
    // Ne jamais sauvegarder une clé TMDB masquée dans le cloud
    const { isTmdbKeyMaskedOrInvalid } = await import('../utils/tmdb-key.js');
    const configToSave = { ...config };
    if (configToSave.tmdbApiKey && isTmdbKeyMaskedOrInvalid(configToSave.tmdbApiKey)) {
      console.warn('[POPCORN-WEB] ⚠️ Clé TMDB masquée détectée, ne pas sauvegarder dans le cloud');
      configToSave.tmdbApiKey = null; // Ne pas sauvegarder la clé masquée
    }
    
    // Unifié : appel direct à popcorn-web pour tous les modes (CORS géré par popcorn-web ou native-fetch)
    const apiUrl = `${getPopcornWebApiUrl()}/config/save`;
    
    
    // Utiliser requestWithTokenRefresh pour gérer automatiquement le refresh du token en cas d'erreur 401
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(sanitizeConfigForApi(configToSave)),
      },
      10000
    );

    if (!res.ok) {
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.warn('[POPCORN-WEB] API non disponible pour sauvegarder la configuration');
        return null;
      }
      const errorData = res.data || {};
      return {
        success: false,
        message: errorData.message || errorData.error || 'Erreur lors de la sauvegarde de la configuration',
      };
    }

    const data = res.data;
    
    if (data.success) {
      return {
        success: true,
        message: 'Configuration sauvegardée avec succès',
      };
    }

    return {
      success: false,
      message: 'Réponse invalide de l\'API',
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      console.warn('[POPCORN-WEB] Timeout lors de la sauvegarde de la configuration');
      return null;
    }
    console.warn('[POPCORN-WEB] Impossible de sauvegarder la configuration:', error);
    return null;
  }
}

/**
 * Sauvegarde en fusionnant avec la config cloud existante.
 * À utiliser pour les mises à jour partielles (ex. langue, syncSettings) pour ne pas écraser
 * indexers, tmdbApiKey, downloadLocation, etc.
 */
export async function saveUserConfigMerge(
  partial: Partial<UserConfig>,
  accessToken?: string
): Promise<{ success: boolean; message?: string } | null> {
  const current = await getUserConfig(accessToken);
  const merged: UserConfig = {
    ...(current || {}),
    ...partial,
    indexers: partial.indexers !== undefined ? partial.indexers : current?.indexers ?? [],
    indexerCategories: partial.indexerCategories !== undefined ? partial.indexerCategories : current?.indexerCategories ?? undefined,
    flaresolverrOpenUrl: partial.flaresolverrOpenUrl !== undefined ? partial.flaresolverrOpenUrl : current?.flaresolverrOpenUrl ?? undefined,
  };
  return saveUserConfig(merged, accessToken);
}

/**
 * Récupère la configuration sauvegardée depuis popcorn-web
 * @param accessToken Token d'authentification (optionnel, utilise le token cloud si non fourni)
 * @returns Configuration sauvegardée ou null
 */
export async function getUserConfig(accessToken?: string): Promise<UserConfig | null> {
  try {
    // Utiliser le token cloud si aucun token n'est fourni
    let tokenToUse = accessToken;
    if (!tokenToUse) {
      tokenToUse = TokenManager.getCloudAccessToken() || undefined;
      if (!tokenToUse) {
        console.warn('[POPCORN-WEB] Aucun token cloud disponible pour récupérer la configuration');
        return null;
      }
    }
    
    // Unifié : appel direct à popcorn-web pour tous les modes (CORS géré par popcorn-web ou native-fetch)
    const apiUrl = `${getPopcornWebApiUrl()}/config/save`;
    
    
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenToUse}`,
        },
      },
      10000
    );

    if (!res.ok) {
      // Détecter les erreurs CORS (status 0 avec corsError dans data)
      if (res.status === 0 && res.data?.corsError) {
        // En mode navigateur web, CORS bloque l'accès - c'est normal et non bloquant
        return null;
      }
      
      if (res.status === 500 || res.status === 503 || res.status === 0) {
        console.warn('[POPCORN-WEB] API non disponible pour récupérer la configuration');
        return null;
      }
      
      // Si 401 ou 404, c'est probablement que l'utilisateur n'a pas de configuration sauvegardée - ne pas bloquer
      // Le proxy retourne maintenant 404 au lieu de 401 pour les cas "pas de config"
      if (res.status === 401 || res.status === 404) {
        // Ne pas logger comme warning, c'est normal pour une première connexion
        return null;
      }
      
      const errorData = res.data || {};
      console.error('[POPCORN-WEB] Erreur lors de la récupération de la configuration:', errorData);
      return null;
    }

    const data = res.data;
    const c = data?.data?.config;

    // Aligné avec la structure popcorn-web (user_config colonnes : indexers_data, tmdb_api_key, etc.)
    if (data?.success && data?.data && c != null && typeof c === 'object') {
      const indexers = Array.isArray(c.indexers) ? c.indexers : [];
      const syncSettings = c.syncSettings != null && typeof c.syncSettings === 'object' ? c.syncSettings : null;
      const indexerCategories = c.indexerCategories != null && typeof c.indexerCategories === 'object' ? c.indexerCategories : null;
      const playbackSettings = c.playbackSettings != null && typeof c.playbackSettings === 'object' ? c.playbackSettings : null;
      const mediaPaths = c.mediaPaths != null && typeof c.mediaPaths === 'object' ? c.mediaPaths : null;
      const librarySources = Array.isArray(c.librarySources)
        ? c.librarySources.filter(
            (s: any) =>
              s && typeof s.path === 'string' && s.path.trim() !== '' && (s.category === 'FILM' || s.category === 'SERIES')
          )
        : null;
      return {
        backendUrl:
          typeof c.backendUrl === 'string' && c.backendUrl.trim() !== ''
            ? normalizeOfficialUrl(c.backendUrl)
            : null,
        clientUrl:
          typeof c.clientUrl === 'string' && c.clientUrl.trim() !== ''
            ? normalizeOfficialUrl(c.clientUrl)
            : null,
        indexers,
        tmdbApiKey: typeof c.tmdbApiKey === 'string' && c.tmdbApiKey.trim() !== '' ? c.tmdbApiKey : null,
        downloadLocation: typeof c.downloadLocation === 'string' && c.downloadLocation.trim() !== '' ? c.downloadLocation : null,
        language: c.language === 'fr' || c.language === 'en' ? c.language : null,
        syncSettings: syncSettings && Object.keys(syncSettings).length > 0 ? syncSettings : null,
        indexerCategories: indexerCategories && Object.keys(indexerCategories).length > 0 ? indexerCategories : null,
        playbackSettings: playbackSettings && Object.keys(playbackSettings).length > 0 ? playbackSettings : null,
        mediaPaths: mediaPaths && (mediaPaths.filmsPath != null || mediaPaths.seriesPath != null || mediaPaths.defaultPath != null) ? mediaPaths : null,
        librarySources: librarySources && librarySources.length > 0 ? librarySources : null,
        flaresolverrOpenUrl: typeof c.flaresolverrOpenUrl === 'string' && c.flaresolverrOpenUrl.trim() !== '' ? c.flaresolverrOpenUrl.trim() : null,
      };
    }

    return null;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      // Timeout / serveur hors ligne : comportement attendu, pas d'erreur en console
      return null;
    }

    // Détecter les erreurs CORS (normales en mode navigateur web)
    const isCorsError = error instanceof Error && (
      error.message.includes('CORS') ||
      error.message.includes('Failed to fetch') ||
      error.message.includes('Access-Control-Allow-Origin') ||
      error.message.includes('blocked by CORS policy')
    );

    if (isCorsError) {
      // En mode navigateur web, CORS bloque l'accès direct - c'est normal
      // La config sera récupérable en Tauri Android/Desktop via native-fetch
      return null;
    }

    // Erreur réseau / connexion : serveur hors ligne, pas d'erreur en console
    const isNetworkError = error instanceof Error && (
      /fetch|network|connection|timeout/i.test(error.message)
    );
    if (!isNetworkError) {
      console.warn('[POPCORN-WEB] Impossible de récupérer la configuration:', error);
    }
    return null;
  }
}

/** Format d'une demande de média sauvegardée dans le cloud (aligné backend) */
export interface CloudMediaRequest {
  id: string;
  tmdb_id: number;
  media_type: string;
  status: number;
  requested_by: string;
  modified_by?: string | null;
  season_numbers?: string | null;
  notes?: string | null;
  created_at: number;
  updated_at: number;
}

/**
 * Récupère les demandes de médias sauvegardées dans le cloud.
 */
export async function getCloudMediaRequests(accessToken?: string): Promise<CloudMediaRequest[] | null> {
  try {
    const token = accessToken ?? TokenManager.getCloudAccessToken() ?? undefined;
    if (!token) return null;
    const apiUrl = `${getPopcornWebApiUrl()}/requests`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } },
      10000
    );
    if (!res.ok || !res.data?.success) return null;
    const list = res.data?.data?.requests;
    return Array.isArray(list) ? (list as CloudMediaRequest[]) : [];
  } catch {
    return null;
  }
}

/**
 * Réponse de GET /api/v1/subscription/me (abonnement + options par compte).
 */
export interface SubscriptionMe {
  subscription: {
    id: string;
    planId: string;
    planName: string;
    planSlug: string;
    storageGb: number;
    status: string;
    flyAppName: string | null;
    flyRegion: string | null;
    currentPeriodEnd: number | null;
    stripeSubscriptionId: string | null;
  } | null;
  backendUrl: string | null;
  streamingTorrent: boolean;
}

/**
 * Récupère l'abonnement et les options du compte (dont streaming torrent).
 */
export async function getSubscriptionMe(accessToken?: string): Promise<SubscriptionMe | null> {
  try {
    const token = accessToken ?? TokenManager.getCloudAccessToken() ?? undefined;
    if (!token) {
      return null;
    }
    const apiUrl = `${getPopcornWebApiUrl()}/subscription/me`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) {
      return null;
    }
    if (!res.data?.success) {
      return null;
    }
    const d = res.data?.data;
    return {
      subscription: d?.subscription ?? null,
      backendUrl: d?.backendUrl ?? null,
      streamingTorrent: d?.streamingTorrent === true,
    };
  } catch {
    // Réseau / CORS / timeout : serveur cloud ou backend hors ligne, pas d'erreur en console
    return null;
  }
}

/**
 * Sauvegarde les demandes de médias dans le cloud (remplace la liste existante).
 */
export async function saveCloudMediaRequests(
  requests: CloudMediaRequest[],
  accessToken?: string
): Promise<{ success: boolean; message?: string }> {
  try {
    const token = accessToken ?? TokenManager.getCloudAccessToken() ?? undefined;
    if (!token) {
      return { success: false, message: 'Token cloud manquant' };
    }
    const apiUrl = `${getPopcornWebApiUrl()}/requests`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requests }),
      },
      10000
    );
    if (!res.ok) return { success: false, message: res.data?.message ?? 'Erreur sauvegarde demandes' };
    return res.data?.success ? { success: true } : { success: false, message: res.data?.message };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : 'Erreur inconnue' };
  }
}

/** Format d'un favori (à regarder plus tard) sauvegardé dans le cloud */
export interface CloudMediaFavorite {
  id: string;
  tmdb_id: number;
  tmdb_type: string;
  category: string;
  created_at: number;
}

/**
 * Récupère les favoris (à regarder plus tard) sauvegardés dans le cloud.
 */
export async function getCloudMediaFavorites(accessToken?: string): Promise<CloudMediaFavorite[] | null> {
  try {
    const token = accessToken ?? TokenManager.getCloudAccessToken() ?? undefined;
    if (!token) return null;
    const apiUrl = `${getPopcornWebApiUrl()}/favorites`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } },
      10000
    );
    if (!res.ok || !res.data?.success) return null;
    const list = res.data?.data?.favorites;
    return Array.isArray(list) ? (list as CloudMediaFavorite[]) : [];
  } catch {
    return null;
  }
}

/**
 * Sauvegarde les favoris (à regarder plus tard) dans le cloud (remplace la liste).
 */
export async function saveCloudMediaFavorites(
  favorites: CloudMediaFavorite[],
  accessToken?: string
): Promise<{ success: boolean; message?: string }> {
  try {
    const token = accessToken ?? TokenManager.getCloudAccessToken() ?? undefined;
    if (!token) return { success: false, message: 'Token cloud manquant' };
    const apiUrl = `${getPopcornWebApiUrl()}/favorites`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ favorites }),
      },
      10000
    );
    if (!res.ok) return { success: false, message: res.data?.message ?? 'Erreur sauvegarde favoris' };
    return res.data?.success ? { success: true } : { success: false, message: res.data?.message };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : 'Erreur inconnue' };
  }
}

/**
 * Interface pour un utilisateur local
 */
export interface LocalUser {
  id: string;
  email: string;
  displayName: string | null;
  isActive: boolean;
  emailVerified: boolean;
  createdAt: number;
  updatedAt: number;
  /** Statut du dernier email d'invitation : 'sent' | 'failed' | 'skipped' (null si inconnu). */
  lastEmailStatus?: string | null;
  lastEmailSentAt?: number | null;
  lastEmailError?: string | null;
  invitationExpiresAt?: number | null;
  /** 'link' : invité arrivé par un lien d'invitation à usage unique ; 'email' sinon. */
  inviteKind?: 'email' | 'link';
  /** Mot de passe défini (sinon : connexion par lien / Quick Connect uniquement). */
  hasPassword?: boolean;
  /** false : identifiant de connexion généré (invité par lien sans email), aucun email possible. */
  hasEmail?: boolean;
}

/** Lien d'invitation à usage unique (pas encore utilisé). */
export interface LocalUserInviteLink {
  id: string;
  url: string;
  createdAt: number;
  expiresAt: number | null;
  expired: boolean;
}

/**
 * Crée un lien d'invitation à usage unique (compte principal uniquement, valable 7 jours).
 */
export async function createLocalUserInviteLink(): Promise<{ success: boolean; link?: LocalUserInviteLink; message?: string }> {
  try {
    const res = await requestWithTokenRefresh(
      `${getPopcornWebApiUrl()}/local-users/invite-links`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      15000
    );
    if (!res.ok || !res.data?.data?.link) {
      return { success: false, message: res.data?.message };
    }
    return { success: true, link: res.data.data.link as LocalUserInviteLink };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : undefined };
  }
}

/**
 * Liens d'invitation à usage unique en attente (null en cas d'erreur).
 */
export async function getLocalUserInviteLinks(): Promise<LocalUserInviteLink[] | null> {
  try {
    const res = await requestWithTokenRefresh(
      `${getPopcornWebApiUrl()}/local-users/invite-links`,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) return null;
    return (res.data?.data?.links as LocalUserInviteLink[]) || [];
  } catch {
    return null;
  }
}

/**
 * Révoque un lien d'invitation pas encore utilisé.
 */
export async function revokeLocalUserInviteLink(linkId: string): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await requestWithTokenRefresh(
      `${getPopcornWebApiUrl()}/local-users/invite-links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) return { success: false, message: res.data?.message };
    return { success: true };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : undefined };
  }
}

/**
 * Invite un utilisateur local par email
 */
export async function inviteLocalUser(email: string, displayName?: string): Promise<{ success: boolean; message?: string; userId?: string; emailSent?: boolean; emailError?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/local-users/invite`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, displayName }),
      },
      // L'envoi SMTP peut prendre jusqu'à ~30 s (repli 587 -> 465) : ne pas couper avant.
      45000
    );

    if (!res.ok) {
      return {
        success: false,
        message: res.data?.message || 'Erreur lors de l\'envoi de l\'invitation',
      };
    }

    return {
      success: true,
      message: res.data?.message || 'Invitation envoyée avec succès',
      userId: res.data?.data?.userId,
      // false : invitation créée mais email non envoyé (service email indisponible).
      emailSent: res.data?.data?.emailSent,
      emailError: res.data?.data?.emailError,
    };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors de l\'invitation:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erreur lors de l\'envoi de l\'invitation',
    };
  }
}

/** Single-flight : évite N POST /auth/refresh en parallèle sur une rafale de 401. */
let cloudRefreshInFlight: Promise<boolean> | null = null;

/**
 * Décode le payload JWT (base64url) sans vérifier la signature — pour lire `exp` / `type`.
 */
function decodeJwtPayloadUnsafe(token: string): { exp?: number; type?: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json =
      typeof atob === 'function'
        ? decodeURIComponent(
            Array.prototype.map
              .call(atob(padded), (c: string) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
              .join('')
          )
        : Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Applique les nouveaux tokens cloud et aligne les tokens locaux s'ils étaient la même session
 * (cas loginCloud / quick-connect : mêmes JWT dans access_token et cloud_access_token).
 */
function applyRefreshedCloudTokens(accessToken: string, refreshToken: string): void {
  const prevCloudRefresh = TokenManager.getCloudRefreshToken();
  const localRefresh = TokenManager.getRefreshToken();
  TokenManager.setCloudTokens(accessToken, refreshToken);
  if (!localRefresh || localRefresh === prevCloudRefresh) {
    TokenManager.setTokens(accessToken, refreshToken);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('popcorn-auth-changed'));
    }
  }
}

function notifyCloudSessionExpired(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('popcorn:cloud-session-expired'));
}

/**
 * Rafraîchit le token cloud d'accès (single-flight).
 * En cas de 401/404 authentique, nettoie les tokens cloud (sans toucher la session backend
 * si les tokens locaux sont distincts) et émet `popcorn:cloud-session-expired`.
 * Les erreurs réseau / 5xx ne clearent pas les tokens (retry possible).
 */
export async function refreshCloudToken(): Promise<boolean> {
  if (cloudRefreshInFlight) return cloudRefreshInFlight;
  cloudRefreshInFlight = doRefreshCloudToken().finally(() => {
    cloudRefreshInFlight = null;
  });
  return cloudRefreshInFlight;
}

async function doRefreshCloudToken(): Promise<boolean> {
  try {
    const refreshToken = TokenManager.getCloudRefreshToken();
    if (!refreshToken) {
      return false;
    }

    const apiUrl = `${getPopcornWebApiUrl()}/auth/refresh`;
    const res = await requestCloudAuthJson(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
      },
      CLOUD_AUTH_TIMEOUT_MS
    );

    if (!res.ok || !res.data?.success) {
      // Uniquement une vraie invalidation auth → clear. Réseau/5xx : garder le refresh pour retry.
      if (res.status === 401 || res.status === 400 || res.status === 404) {
        console.warn('[POPCORN-WEB] Refresh token cloud invalide (session cloud expirée)');
        TokenManager.clearCloudTokens();
        notifyCloudSessionExpired();
      } else {
        console.warn('[POPCORN-WEB] Refresh cloud temporairement indisponible:', res.status);
      }
      return false;
    }

    const { accessToken, refreshToken: newRefreshToken } = res.data.data || {};
    if (accessToken && newRefreshToken) {
      applyRefreshedCloudTokens(accessToken, newRefreshToken);
      return true;
    }

    return false;
  } catch (error) {
    // Erreur réseau : ne pas clear les tokens
    console.warn('[POPCORN-WEB] Erreur réseau lors du rafraîchissement du token cloud:', error);
    return false;
  }
}

/**
 * Rafraîchit le token cloud de façon proactive s'il expire bientôt (évite les rafales 401).
 */
export async function ensureFreshCloudToken(skewSeconds: number = 120): Promise<boolean> {
  const refresh = TokenManager.getCloudRefreshToken();
  if (!refresh) return false;
  const access = TokenManager.getCloudAccessToken();
  if (!access) return refreshCloudToken();
  const payload = decodeJwtPayloadUnsafe(access);
  if (!payload?.exp) return true;
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp > now + skewSeconds) return true;
  return refreshCloudToken();
}

/**
 * Helper pour effectuer une requête avec refresh automatique du token en cas d'erreur 401
 */
async function requestWithTokenRefresh(
  apiUrl: string,
  init: RequestInit,
  timeoutMs: number = 10000
): Promise<JsonResult> {
  await ensureFreshCloudToken();

  let token = TokenManager.getCloudAccessToken();
  if (!token) {
    return { ok: false, status: 401, data: { error: 'Unauthorized', message: 'Token d\'authentification cloud manquant' } };
  }

  // Ajouter le token à l'en-tête Authorization
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  init.headers = headers;

  let res = await requestJson(apiUrl, init, timeoutMs);

  // Si erreur 401, essayer de rafraîchir le token et réessayer (une seule fois, single-flight)
  if (!res.ok && res.status === 401) {
    const refreshed = await refreshCloudToken();
    if (refreshed) {
      token = TokenManager.getCloudAccessToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
        init.headers = headers;
        res = await requestJson(apiUrl, init, timeoutMs);
      }
    }
  }

  return res;
}

/**
 * Récupère la liste des utilisateurs locaux
 */
export async function getLocalUsers(): Promise<LocalUser[] | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/local-users`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      },
      10000
    );

    if (!res.ok) {
      console.warn('[POPCORN-WEB] Impossible de récupérer les utilisateurs locaux:', res.data);
      return null;
    }

    return res.data?.data?.users || [];
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur lors de la récupération des utilisateurs locaux:', error);
    return null;
  }
}

/**
 * Supprime un utilisateur local
 */
export async function deleteLocalUser(userId: string): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/local-users/${userId}`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      },
      10000
    );

    if (!res.ok) {
      return {
        success: false,
        message: res.data?.message || 'Erreur lors de la suppression',
      };
    }

    return {
      success: true,
      message: res.data?.data?.message || 'Utilisateur supprimé avec succès',
    };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors de la suppression:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erreur lors de la suppression',
    };
  }
}

/**
 * Demande à Gemini (via popcorn-web) de proposer des règles d'enrichissement TMDB
 * à partir des échecs agrégés. Les règles sont stockées dans Turso (tmdb_enrichment_overrides)
 * et utilisées au lookup par popcorn-server. Réservé admin.
 */
export async function suggestTmdbEnrichmentRules(): Promise<{
  success: boolean;
  inserted?: number;
  message?: string;
  error?: string;
  status?: number;
}> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/admin/tmdb-enrichment-suggest`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
      120000
    );

    if (!res.ok) {
      return {
        success: false,
        error: res.data?.error || 'Erreur',
        message: res.data?.message || `HTTP ${res.status}`,
        status: res.status,
      };
    }

    const data = res.data?.data ?? res.data;
    return {
      success: true,
      inserted: data?.inserted ?? 0,
      message: data?.message || res.data?.message || 'Règles mises à jour.',
    };
  } catch (error) {
    return {
      success: false,
      error: 'RequestError',
      message: error instanceof Error ? error.message : 'Erreur réseau',
    };
  }
}

/**
 * Réenvoie une invitation pour un utilisateur local
 */
export async function resendLocalUserInvitation(userId: string): Promise<{ success: boolean; message?: string; emailSent?: boolean; emailError?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/local-users/${userId}/resend-invitation`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      },
      45000
    );

    if (!res.ok) {
      return {
        success: false,
        message: res.data?.message || 'Erreur lors du réenvoi de l\'invitation',
      };
    }

    return {
      success: true,
      message: res.data?.data?.message || 'Invitation renvoyée avec succès',
      emailSent: res.data?.data?.emailSent,
      emailError: res.data?.data?.emailError,
    };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors du réenvoi de l\'invitation:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erreur lors du réenvoi de l\'invitation',
    };
  }
}

/**
 * Récupère les informations d'un utilisateur local pour synchronisation vers le backend Rust
 * Inclut le password_hash pour permettre la création dans le backend
 */
export async function getLocalUserForSync(userId: string): Promise<{
  success: boolean;
  data?: {
    id: string;
    cloud_account_id: string;
    email: string;
    password_hash: string;
    display_name: string | null;
  };
  message?: string;
}> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/local-users/sync-to-backend`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId }),
      },
      10000
    );

    if (!res.ok) {
      return {
        success: false,
        message: res.data?.message || 'Erreur lors de la récupération des informations',
      };
    }

    return {
      success: true,
      data: res.data?.data,
    };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors de la récupération des informations:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erreur lors de la récupération des informations',
    };
  }
}

/**
 * ============================
 * Système d'amis (popcorn-web)
 * ============================
 */

export interface Friend {
  friendId: string;
  email: string | null;
  status: string;
  shareType: 'none' | 'all' | 'selected';
  backendUrl: string | null;
  createdAt: number;
}

export interface FriendActivity {
  id: string;
  userId: string;
  friendId: string;
  action: string;
  mediaId: string | null;
  mediaTitle: string | null;
  createdAt: number;
}

export async function getFriends(): Promise<Friend[] | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      10000
    );

    if (!res.ok) {
      console.warn('[POPCORN-WEB] Impossible de récupérer les amis:', res.data);
      return null;
    }

    return res.data?.data?.friends || [];
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur lors de la récupération des amis:', error);
    return null;
  }
}

export async function inviteFriend(email: string, displayName?: string): Promise<{ success: boolean; message?: string; friendId?: string; localUserId?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/invite`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, displayName }),
      },
      10000
    );

    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur lors de l\'invitation' };
    }

    return {
      success: true,
      message: res.data?.data?.message || 'Ami ajouté avec succès',
      friendId: res.data?.data?.friendId,
      localUserId: res.data?.data?.localUserId,
    };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors de l\'invitation ami:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur lors de l\'invitation' };
  }
}

export async function deleteFriend(friendId: string): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/${encodeURIComponent(friendId)}`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      },
      10000
    );

    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur lors de la suppression' };
    }

    return { success: true, message: res.data?.data?.message || 'Ami supprimé' };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur lors de la suppression ami:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur lors de la suppression' };
  }
}

export async function getFriendShare(friendId: string): Promise<{ success: boolean; data?: { shareType: 'none' | 'all' | 'selected'; mediaIds: string[] }; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/${encodeURIComponent(friendId)}/share`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      10000
    );

    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur lors du chargement du partage' };
    }

    return { success: true, data: res.data?.data };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur getFriendShare:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur lors du chargement du partage' };
  }
}

export async function updateFriendShare(
  friendId: string,
  shareType: 'none' | 'all' | 'selected',
  mediaIds?: string[]
): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/${encodeURIComponent(friendId)}/share`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareType, mediaIds }),
      },
      10000
    );

    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur lors de la mise à jour du partage' };
    }

    return { success: true, message: 'Partage mis à jour' };
  } catch (error) {
    console.error('[POPCORN-WEB] Erreur updateFriendShare:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur lors de la mise à jour du partage' };
  }
}

export async function getFriendsActivity(): Promise<FriendActivity[] | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/activity`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      10000
    );

    if (!res.ok) {
      return null;
    }

    return res.data?.data?.activity || [];
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur lors de la récupération activité amis:', error);
    return null;
  }
}

export async function logFriendActivity(params: { ownerId: string; action: string; mediaId?: string; mediaTitle?: string }): Promise<{ success: boolean; message?: string }> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/activity`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      8000
    );

    if (!res.ok) {
      return { success: false, message: res.data?.message || 'Erreur lors de l\'enregistrement de l\'activité' };
    }

    return { success: true, message: res.data?.data?.message || 'Activité enregistrée' };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : 'Erreur lors de l\'enregistrement de l\'activité' };
  }
}

export async function getSharedWithMe(): Promise<Array<{ friendId: string; email: string | null; shareType: 'all' | 'selected'; backendUrl: string | null; localUserId: string | null }> | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/friends/shared-with-me`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) return null;
    return res.data?.data?.shared || [];
  } catch {
    // Timeout / réseau : normal si le cloud ou un serveur est hors ligne
    return null;
  }
}

/**
 * ============================
 * Feedback utilisateur
 * ============================
 */

export interface FeedbackThread {
  id: string;
  userId: string;
  userEmail?: string | null;
  subject: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number;
}

export interface FeedbackMessage {
  id: string;
  threadId: string;
  senderType: 'user' | 'admin';
  senderId: string | null;
  content: string;
  isRead: boolean;
  createdAt: number;
}

export async function getFeedbackThreads(): Promise<FeedbackThread[] | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/feedback`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) return null;
    return res.data?.data?.threads || [];
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur getFeedbackThreads:', error);
    return null;
  }
}

export async function getFeedbackThread(threadId: string): Promise<{ thread: FeedbackThread; messages: FeedbackMessage[] } | null> {
  try {
    const apiUrl = `${getPopcornWebApiUrl()}/feedback/${encodeURIComponent(threadId)}`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      10000
    );
    if (!res.ok) return null;
    return res.data?.data || null;
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur getFeedbackThread:', error);
    return null;
  }
}

export async function sendFeedbackMessage(params: {
  threadId?: string;
  subject?: string;
  content: string;
}): Promise<{ success: boolean; threadId?: string; messageId?: string; message?: string }> {
  try {
    if (params.threadId) {
      const apiUrl = `${getPopcornWebApiUrl()}/feedback/${encodeURIComponent(params.threadId)}/messages`;
      const res = await requestWithTokenRefresh(
        apiUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: params.content }),
        },
        10000
      );
      if (!res.ok) {
        return { success: false, message: res.data?.message || 'Erreur lors de l\'envoi' };
      }
      return { success: true, messageId: res.data?.data?.messageId };
    } else {
      if (!params.subject) {
        return { success: false, message: 'Sujet requis pour un nouveau message' };
      }
      const apiUrl = `${getPopcornWebApiUrl()}/feedback`;
      const res = await requestWithTokenRefresh(
        apiUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subject: params.subject, content: params.content }),
        },
        10000
      );
      if (!res.ok) {
        return { success: false, message: res.data?.message || 'Erreur lors de l\'envoi' };
      }
      return { success: true, threadId: res.data?.data?.threadId };
    }
  } catch (error) {
    console.warn('[POPCORN-WEB] Erreur sendFeedbackMessage:', error);
    return { success: false, message: error instanceof Error ? error.message : 'Erreur réseau' };
  }
}

export async function getFeedbackUnreadCount(): Promise<number | null> {
  try {
    if (!TokenManager.getCloudAccessToken() && !TokenManager.getCloudRefreshToken()) {
      return null;
    }
    const apiUrl = `${getPopcornWebApiUrl()}/feedback/count/unread`;
    const res = await requestWithTokenRefresh(
      apiUrl,
      { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      8000
    );
    if (!res.ok) {
      // Le clear cloud (session vraiment expirée) est centralisé dans refreshCloudToken.
      return null;
    }
    return res.data?.data?.unreadCount ?? 0;
  } catch {
    return null;
  }
}


// ---------------------------------------------------------------------------
// Invité (utilisateur local) : son propre profil sur popcorn-web
// ---------------------------------------------------------------------------

/** Profil de l'invité connecté (GET /api/v1/local-users/me, jeton popcorn-web d'invité). */
export interface LocalUserMe {
  id: string;
  account_id?: string;
  email: string;
  display_name: string | null;
  has_password?: boolean;
}

/** Lit le profil de l'invité avec son jeton popcorn-web (null si jeton invalide ou réseau). */
export async function getLocalUserMe(guestToken: string): Promise<LocalUserMe | null> {
  if (!guestToken) return null;
  try {
    const res = await fetchJsonWithTimeout(
      `${getPopcornWebApiUrl()}/local-users/me`,
      { method: 'GET', headers: { Authorization: `Bearer ${guestToken}` } },
      8000
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const d = json?.data;
    return d && typeof d.id === 'string' ? (d as LocalUserMe) : null;
  } catch {
    return null;
  }
}

/**
 * Nom de profil d'un invité connecté par mot de passe (pas de jeton popcorn-web dans ce cas) :
 * POST /api/v1/local-users/verify-credentials. Null si inconnu / erreur.
 */
export async function getLocalUserDisplayNameByCredentials(
  email: string,
  password: string,
  userId?: string
): Promise<string | null> {
  if (!email || !password) return null;
  try {
    const res = await fetchJsonWithTimeout(
      `${getPopcornWebApiUrl()}/local-users/verify-credentials`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) },
      8000
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const matches: Array<{ id?: string; display_name?: string | null }> = Array.isArray(json?.data) ? json.data : [];
    const match = (userId ? matches.find((m) => m.id === userId) : undefined) ?? (matches.length === 1 ? matches[0] : undefined);
    const name = match?.display_name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

export interface UpdateLocalUserPasswordInput {
  newPassword: string;
  /** Obligatoire si un mot de passe existe déjà (et sans jeton invité). */
  currentPassword?: string;
  /** Jeton popcorn-web de l'invité (connexion par lien / Quick Connect de moins d'une heure). */
  guestToken?: string | null;
  /** Sans jeton : identifiant (email) + mot de passe actuel. */
  email?: string;
  userId?: string;
}

/** Définit ou change le mot de passe de l'invité (PUT /api/v1/local-users/me). */
export async function updateLocalUserPassword(
  input: UpdateLocalUserPasswordInput
): Promise<{ success: boolean; error?: string; message?: string; changed?: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.guestToken) headers.Authorization = `Bearer ${input.guestToken}`;
  const body: Record<string, string> = { newPassword: input.newPassword };
  if (input.currentPassword) body.currentPassword = input.currentPassword;
  if (!input.guestToken && input.email) body.email = input.email;
  if (input.userId) body.userId = input.userId;
  try {
    const res = await fetchJsonWithTimeout(
      `${getPopcornWebApiUrl()}/local-users/me`,
      { method: 'PUT', headers, body: JSON.stringify(body) },
      10000
    );
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.success !== false) {
      return { success: true, changed: json?.data?.changed === true };
    }
    return { success: false, error: json?.error || `HTTP_${res.status}`, message: json?.message };
  } catch (e) {
    return { success: false, error: 'NetworkError', message: e instanceof Error ? e.message : undefined };
  }
}
