/**
 * Gestionnaire de stockage local minimal
 * Stocke uniquement les préférences, le cache et les tokens
 */

import { clearAllBackendStorage } from '../backend-config.js';

export interface UserPreferences {
  /** `auto` = clair de 7 h à 20 h, sombre le reste (heure locale). */
  theme?: 'light' | 'dark' | 'auto';
  /** Langage visuel (bibliothèque de packs). Défaut : classic (app actuelle). */
  uiPack?: 'classic' | 'tesla';
  language?: string;
  autoplay?: boolean;
  quality?: 'auto' | '1080p' | '720p' | '480p';
  showZeroSeedTorrents?: boolean;
  torrentsInitialLimit?: number;
  torrentsLoadMoreLimit?: number;
  torrentsRecentLimit?: number;
  mediaLanguages?: string[];
  minQuality?: string;
  /** Autoriser torrents 3D (SBS/HOU…). Défaut false. */
  allow3dTorrents?: boolean;
  [key: string]: any;
}

export interface CacheEntry<T = any> {
  data: T;
  timestamp: number;
  expiresAt?: number;
}

class LocalStorage {
  private static readonly PREFIX = 'popcorn_client_';

  /**
   * Stocke une valeur
   */
  static setItem(key: string, value: any): void {
    if (typeof window === 'undefined') return;
    
    try {
      const serialized = JSON.stringify(value);
      localStorage.setItem(`${this.PREFIX}${key}`, serialized);
    } catch (error) {
      console.error(`Erreur lors du stockage de ${key}:`, error);
    }
  }

  /**
   * Récupère une valeur
   */
  static getItem<T = any>(key: string): T | null {
    if (typeof window === 'undefined') return null;
    
    try {
      const item = localStorage.getItem(`${this.PREFIX}${key}`);
      return item ? JSON.parse(item) : null;
    } catch (error) {
      console.error(`Erreur lors de la récupération de ${key}:`, error);
      return null;
    }
  }

  /**
   * Supprime une valeur
   */
  static removeItem(key: string): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(`${this.PREFIX}${key}`);
  }

  /**
   * Vide tout le stockage
   */
  static clear(): void {
    if (typeof window === 'undefined') return;
    
    const keys = Object.keys(localStorage);
    keys.forEach(key => {
      if (key.startsWith(this.PREFIX)) {
        localStorage.removeItem(key);
      }
    });
  }
}

/**
 * Gestionnaire de préférences utilisateur
 */
export class PreferencesManager {
  private static readonly KEY = 'user_preferences';

  /**
   * Récupère les préférences utilisateur
   */
  static getPreferences(): UserPreferences {
    return LocalStorage.getItem<UserPreferences>(this.KEY) || {
      theme: 'auto',
      uiPack: 'tesla',
      language: 'fr',
      autoplay: false,
      quality: 'auto',
      showZeroSeedTorrents: true,
      torrentsInitialLimit: 40,
      torrentsLoadMoreLimit: 50,
      torrentsRecentLimit: 50,
      mediaLanguages: [],
      minQuality: '',
      allow3dTorrents: false,
    };
  }

  /**
   * Met à jour les préférences utilisateur
   */
  static updatePreferences(preferences: Partial<UserPreferences>): void {
    const current = this.getPreferences();
    const updated = { ...current, ...preferences };
    LocalStorage.setItem(this.KEY, updated);
  }

  /**
   * Réinitialise les préférences
   */
  static resetPreferences(): void {
    LocalStorage.removeItem(this.KEY);
  }

  /**
   * Définit l'emplacement de téléchargement
   */
  static setDownloadLocation(path: string): void {
    LocalStorage.setItem('download_location', path);
  }

  /**
   * Récupère l'emplacement de téléchargement
   */
  static getDownloadLocation(): string | null {
    return LocalStorage.getItem<string>('download_location');
  }
}

/**
 * Gestionnaire de cache
 */
export class CacheManager {
  private static readonly PREFIX = 'cache_';
  private static readonly DEFAULT_TTL = 60 * 60 * 1000; // 1 heure

  /**
   * Stocke une entrée dans le cache
   */
  static set<T>(key: string, data: T, ttl?: number): void {
    const expiresAt = Date.now() + (ttl || this.DEFAULT_TTL);
    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      expiresAt,
    };
    LocalStorage.setItem(`${this.PREFIX}${key}`, entry);
  }

  /**
   * Récupère une entrée du cache
   */
  static get<T>(key: string): T | null {
    const entry = LocalStorage.getItem<CacheEntry<T>>(`${this.PREFIX}${key}`);
    
    if (!entry) return null;

    // Vérifier l'expiration
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.delete(key);
      return null;
    }

    return entry.data;
  }

  /**
   * Supprime une entrée du cache
   */
  static delete(key: string): void {
    LocalStorage.removeItem(`${this.PREFIX}${key}`);
  }

  /**
   * Vide tout le cache
   */
  static clear(): void {
    if (typeof window === 'undefined') return;
    
    const keys = Object.keys(localStorage);
    keys.forEach(key => {
      if (key.startsWith(LocalStorage['PREFIX'] + CacheManager.PREFIX)) {
        localStorage.removeItem(key);
      }
    });
  }

  /**
   * Nettoie le cache expiré
   */
  static cleanup(): void {
    if (typeof window === 'undefined') return;
    
    const keys = Object.keys(localStorage);
    const prefix = LocalStorage['PREFIX'] + this.PREFIX;
    
    keys.forEach(key => {
      if (key.startsWith(prefix)) {
        const entry = LocalStorage.getItem<CacheEntry>(key.replace(prefix, ''));
        if (entry?.expiresAt && Date.now() > entry.expiresAt) {
          localStorage.removeItem(key);
        }
      }
    });
  }
}

/**
 * Gestionnaire de tokens d'authentification
 */
export class TokenManager {
  private static readonly ACCESS_TOKEN_KEY = 'access_token';
  private static readonly REFRESH_TOKEN_KEY = 'refresh_token';
  private static readonly CLOUD_ACCESS_TOKEN_KEY = 'cloud_access_token';
  private static readonly CLOUD_REFRESH_TOKEN_KEY = 'cloud_refresh_token';
  private static readonly JWT_SECRET_KEY = 'jwt_secret';
  /** Session délivrée par le serveur Popcornn aux utilisateurs locaux (invités sans compte cloud). */
  private static readonly SERVER_SESSION_TOKEN_KEY = 'server_session_token';

  /**
   * Stocke les tokens locaux
   */
  static setTokens(accessToken: string, refreshToken: string): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem(this.ACCESS_TOKEN_KEY, accessToken);
    localStorage.setItem(this.REFRESH_TOKEN_KEY, refreshToken);
  }

  /**
   * Stocke les tokens cloud (de popcorn-web)
   */
  static setCloudTokens(accessToken: string, refreshToken: string): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem(this.CLOUD_ACCESS_TOKEN_KEY, accessToken);
    localStorage.setItem(this.CLOUD_REFRESH_TOKEN_KEY, refreshToken);
  }

  /**
   * Récupère le token d'accès local
   */
  static getAccessToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.ACCESS_TOKEN_KEY);
  }

  /**
   * Récupère le token d'accès cloud (pour les appels à popcorn-web)
   */
  static getCloudAccessToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.CLOUD_ACCESS_TOKEN_KEY);
  }

  /**
   * Stocke la session serveur d'un utilisateur local (invité) : jeton `pls1.…` signé par le serveur.
   */
  static setServerSessionToken(token: string): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem(this.SERVER_SESSION_TOKEN_KEY, token);
  }

  /**
   * Récupère la session serveur d'un utilisateur local (null si absente).
   */
  static getServerSessionToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.SERVER_SESSION_TOKEN_KEY);
  }

  /**
   * Supprime la session serveur d'un utilisateur local.
   */
  static clearServerSessionToken(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(this.SERVER_SESSION_TOKEN_KEY);
  }

  /**
   * Token à joindre aux appels vers le serveur Popcornn : token cloud (compte principal / membres
   * cloud) ou, à défaut, session serveur d'un utilisateur local invité.
   * Ne jamais l'envoyer à popcorn-web (utiliser getCloudAccessToken pour le cloud).
   */
  static getServerAuthToken(): string | null {
    return this.getCloudAccessToken() || this.getServerSessionToken();
  }

  /**
   * Récupère le token de rafraîchissement local
   */
  static getRefreshToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.REFRESH_TOKEN_KEY);
  }

  /**
   * Récupère le token de rafraîchissement cloud
   */
  static getCloudRefreshToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.CLOUD_REFRESH_TOKEN_KEY);
  }

  /**
   * Stocke le secret JWT de l'utilisateur
   */
  static setJWTSecret(jwtSecret: string): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem(this.JWT_SECRET_KEY, jwtSecret);
  }

  /**
   * Récupère le secret JWT de l'utilisateur
   */
  static getJWTSecret(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.JWT_SECRET_KEY);
  }

  /**
   * Supprime tous les tokens (locaux et cloud) et le secret JWT
   */
  static clearTokens(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(this.ACCESS_TOKEN_KEY);
    localStorage.removeItem(this.REFRESH_TOKEN_KEY);
    localStorage.removeItem(this.CLOUD_ACCESS_TOKEN_KEY);
    localStorage.removeItem(this.CLOUD_REFRESH_TOKEN_KEY);
    localStorage.removeItem(this.JWT_SECRET_KEY);
    localStorage.removeItem(this.SERVER_SESSION_TOKEN_KEY);
    // Jeton popcorn-web d'invité (lib/client/guest-web-session.ts).
    localStorage.removeItem('popcornn_guest_web_session');
  }

  /**
   * Supprime uniquement les tokens cloud (pour arrêter le polling feedback après 401 sans déconnecter le backend).
   */
  static clearCloudTokens(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(this.CLOUD_ACCESS_TOKEN_KEY);
    localStorage.removeItem(this.CLOUD_REFRESH_TOKEN_KEY);
  }

  /**
   * Récupère les informations utilisateur stockées dans localStorage
   * (même clé que ServerApiClient.STORAGE_USER_KEY = 'popcorn_user')
   */
  static getUser(): any | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('popcorn_user');
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      console.error('Erreur lors de la récupération de l\'utilisateur:', error);
      return null;
    }
  }
}

/** Efface sessionStorage en conservant les clés popcorn_webos_* du lanceur LG. */
export function clearSessionStoragePreservingWebos(): void {
  if (typeof window === 'undefined') return;
  try {
    const kept: Record<string, string> = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key || key.indexOf('popcorn_webos_') !== 0) continue;
      const value = sessionStorage.getItem(key);
      if (value != null) kept[key] = value;
    }
    sessionStorage.clear();
    for (const key of Object.keys(kept)) sessionStorage.setItem(key, kept[key]);
  } catch {
    // ignore
  }
}

/**
 * Vide le localStorage (préfixe popcorn_client_), les tokens, l'utilisateur et la config backend,
 * puis supprime les cookies du domaine. À appeler à l'entrée du wizard setup pour repartir de zéro.
 */
export function clearStorageAndCookiesForSetup(): void {
  if (typeof window === 'undefined') return;

  LocalStorage.clear();
  TokenManager.clearTokens();
  try {
    localStorage.removeItem('popcorn_user');
  } catch {
    // ignore
  }

  clearAllBackendStorage();

  clearSessionStoragePreservingWebos();

  // Cookies : expire chaque cookie lisible pour le domaine actuel
  try {
    const cookies = document.cookie.split(';');
    for (const cookie of cookies) {
      const eq = cookie.indexOf('=');
      const name = eq > 0 ? cookie.slice(0, eq).trim() : cookie.trim();
      if (name) {
        document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
      }
    }
  } catch (e) {
    console.warn('[storage] clearStorageAndCookiesForSetup: clear cookies failed', e);
  }
}
