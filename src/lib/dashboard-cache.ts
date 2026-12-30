/**
 * Cache local de la phase 1 de l'accueil. Clé scopée : serveur, utilisateur,
 * profil, langue, préférences d'affichage. Jamais en démo, jamais de jetons.
 */
import { getBackendUrl, isDemoMode } from './backend-config';
import { TokenManager } from './client/storage';
import { getLocalProfile } from './client/profile';
import { getLibraryDisplayConfig } from './utils/library-display-config';
import type { DashboardData } from './client/types';

const PREFIX = 'popcorn_dashboard_phase1_v2:';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

let memoKey = '';
let memoRaw: string | null = null;
let memoValue: DashboardData | null = null;

function scopeKey(language: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    if (isDemoMode()) return null;
  } catch {
    return null;
  }
  const server = (getBackendUrl() || '').trim().replace(/\/$/, '');
  if (!server) return null;
  const user = TokenManager.getUser?.();
  const userId = typeof user?.id === 'string' ? user.id : '';
  if (!userId) return null;
  const profile = getLocalProfile();
  const prefs = getLibraryDisplayConfig();
  const prefPart = [
    prefs.showZeroSeedTorrents ? '1' : '0',
    String(prefs.torrentsInitialLimit || ''),
    String(prefs.torrentsRecentLimit || ''),
    (prefs.mediaLanguages || []).join(','),
    prefs.minQuality || '',
  ].join('|');
  return `${PREFIX}${server}|${userId}|${profile.displayName || ''}|${language}|${prefPart}`;
}

function stripTokenized(value: unknown): unknown {
  if (typeof value === 'string') {
    if (/[?&](token|access_token|sig|signature|X-Amz-Signature)=/i.test(value)) return undefined;
    return value;
  }
  if (Array.isArray(value)) return value.map(stripTokenized);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|authorization|password|secret/i.test(k)) continue;
      const cleaned = stripTokenized(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

export function readDashboardCache(language: string): DashboardData | null {
  const key = scopeKey(language);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (memoKey === key && memoRaw === raw) return memoValue;
    memoKey = key;
    memoRaw = raw;
    memoValue = null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: DashboardData };
    if (!parsed?.data || !parsed.at || Date.now() - parsed.at > MAX_AGE_MS) return null;
    memoValue = parsed.data;
    return memoValue;
  } catch {
    return null;
  }
}

export function writeDashboardCache(language: string, data: DashboardData): void {
  const key = scopeKey(language);
  if (!key) return;
  try {
    const cleaned = stripTokenized(data) as DashboardData;
    const raw = JSON.stringify({ at: Date.now(), data: cleaned });
    localStorage.setItem(key, raw);
    memoKey = key;
    memoRaw = raw;
    memoValue = cleaned;
  } catch {
    // quota
  }
}

export function clearDashboardCache(): void {
  memoKey = '';
  memoRaw = null;
  memoValue = null;
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(PREFIX) || k === 'popcorn_dashboard_phase1_v1')) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
