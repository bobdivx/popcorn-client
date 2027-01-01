/**
 * Méthodes Health Check et Setup
 */

import type { ApiResponse, SetupStatus } from './types.js';
import { isServerAdmin } from '../../streaming/mediaToken';
import { PreferencesManager } from '../storage.js';
import { resetGpuCapability, setGpuCapability } from '../../gpu-capability-store.js';

/**
 * Réponse GET /api/client/storage
 */
export interface StorageStatsData {
  used_bytes: number;
  total_bytes?: number;
  available_bytes?: number;
  /** Rétention en jours (suppression auto). Non défini = désactivé. */
  storage_retention_days?: number;
}

/**
 * Interface pour accéder aux méthodes de ServerApiClient
 */
interface ServerApiClientAccess {
  backendRequest<T>(endpoint: string, options?: RequestInit): Promise<ApiResponse<T>>;
  getCurrentUserId(): string | null;
}

export const healthMethods = {
  /**
   * Vérifie la santé du serveur avec détails
   * Retourne des informations détaillées sur l'état de la connexion et la version
   */
  async checkServerHealth(this: ServerApiClientAccess): Promise<ApiResponse<{ status: string; reachable: boolean; latency?: number; version?: string; build?: number; download_dir?: string; ffmpeg_available?: boolean; torrent_client_reachable?: boolean; torrent_client_error?: string; librqbit_version?: string; flaresolverr_configured?: boolean; encoding_hwaccel?: string | null; cuda_decode_available?: boolean; gpu_available?: boolean }>> {
    const startTime = Date.now();
    
    // Unifié : appel direct au backend Rust
    const res = await this.backendRequest<any>('/api/client/health', { method: 'GET' });
    
    const latency = Date.now() - startTime;
    
    if (!res.success) {
      // Détecter le type d'erreur pour fournir un message plus clair
      const isConnectionError = res.error === 'ConnectionError' || res.error === 'Timeout' || res.error === 'NetworkError';
      
      // Message d'erreur amélioré pour Android
      let errorMessage = res.message;
      if (isConnectionError) {
        // Détecter si on est sur Android
        const isAndroid = typeof window !== 'undefined' && /Android/i.test(navigator.userAgent || '');
        if (isAndroid) {
          errorMessage = 'Le backend n\'est pas accessible.\n\nSur Android:\n• Vérifiez que l\'IP est correcte (pas 10.0.2.2 sur appareil physique)\n• Utilisez l\'IP locale de votre machine (ex: http://192.168.1.100:3000)\n• Assurez-vous que votre mobile et votre PC sont sur le même réseau Wi-Fi\n• Vérifiez que le backend Rust est démarré';
        } else {
          errorMessage = 'Le backend n\'est pas accessible. Vérifiez que le serveur est démarré et que l\'URL est correcte.';
        }
      }
      
      resetGpuCapability();
      return {
        success: false,
        error: res.error,
        message: errorMessage,
        data: {
          status: 'error',
          reachable: false,
          latency,
        },
      };
    }
    
    // Extraire la version et le build depuis la réponse du backend
    const backendData = res.data || {};
    const hasGpuFields =
      backendData.gpu_available !== undefined ||
      backendData.cuda_decode_available !== undefined ||
      backendData.encoding_hwaccel !== undefined;
    if (hasGpuFields) {
      setGpuCapability({
        gpu_available: backendData.gpu_available === true,
        encoding_hwaccel: backendData.encoding_hwaccel ?? null,
        cuda_decode_available: backendData.cuda_decode_available === true,
      });
    }
    
    return {
      success: true,
      data: {
        status: backendData.status === 'degraded' ? 'degraded' : 'ok',
        reachable: true,
        latency,
        version: backendData.version,
        build: backendData.build,
        download_dir: backendData.download_dir,
        ffmpeg_available: backendData.ffmpeg_available,
        torrent_client_reachable: backendData.torrent_client_reachable,
        torrent_client_error: backendData.torrent_client_error,
        librqbit_version: backendData.librqbit_version,
        flaresolverr_configured: backendData.flaresolverr_configured,
        encoding_hwaccel: backendData.encoding_hwaccel ?? null,
        cuda_decode_available: backendData.cuda_decode_available === true,
        gpu_available: backendData.gpu_available === true,
      },
    };
  },

  /**
   * Récupère les statistiques de stockage (utilisé / total / disponible).
   */
  async getStorageStats(this: ServerApiClientAccess): Promise<ApiResponse<StorageStatsData>> {
    return this.backendRequest<StorageStatsData>('/api/client/storage', { method: 'GET' });
  },

  /**
   * Met à jour le délai de rétention des torrents (abonnement streaming).
   * @param storageRetentionDays Nombre de jours avant suppression auto, null = garder indéfiniment, 0 = supprimer après lecture.
   */
  async patchStorageRetention(
    this: ServerApiClientAccess,
    storageRetentionDays: number | null
  ): Promise<ApiResponse<StorageStatsData>> {
    return this.backendRequest<StorageStatsData>('/api/client/storage/retention', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storage_retention_days: storageRetentionDays }),
    });
  },

  /**
   * Vérifie rapidement si le backend est accessible (pour le démarrage de l'app)
   * Version optimisée avec timeout court pour éviter les ANR sur Android
   */
  async quickHealthCheck(this: ServerApiClientAccess): Promise<boolean> {
    try {
      const res = await this.backendRequest<any>('/api/client/health', { method: 'GET' });
      return res.success;
    } catch {
      return false;
    }
  },

  /**
   * Récupère le statut du setup
   */
  async getSetupStatus(this: ServerApiClientAccess): Promise<ApiResponse<SetupStatus>> {
    // Unifié : on calcule le statut directement depuis le backend Rust + prefs locales
    // Appeler directement backendRequest pour éviter une référence circulaire
    const healthRes = await this.backendRequest<any>('/api/client/health', { method: 'GET' });
    const backendReachable = healthRes.success;
    if (!backendReachable) {
      return {
        success: true,
        data: {
          needsSetup: false,
          hasUsers: false,
          hasIndexers: false,
          hasBackendConfig: true,
          hasTmdbKey: false,
          hasTorrents: false,
          hasDownloadLocation: false,
          backendReachable: false,
        },
      };
    }

    const userId = this.getCurrentUserId();
    const canReadAdminIndexers = await isServerAdmin().catch(() => false);
    const [usersCount, indexersRes, tmdbRes] = await Promise.all([
      this.backendRequest<number>('/api/client/auth/users/count', { method: 'GET' }),
      canReadAdminIndexers
        ? this.backendRequest<any[]>('/api/client/admin/indexers', { method: 'GET' })
        : Promise.resolve({ success: false, data: [] } as { success: boolean; data?: any[] }),
      userId
        ? this.backendRequest<{ has_key?: boolean }>('/api/tmdb/key', {
            method: 'GET',
            headers: { 'X-User-ID': userId },
          })
        : Promise.resolve({ success: false } as { success: boolean; data?: { has_key?: boolean } }),
    ]);
    const hasUsers = usersCount.success ? (typeof usersCount.data === 'number' ? usersCount.data > 0 : false) : false;

    const hasIndexers = indexersRes.success
      ? (Array.isArray(indexersRes.data) ? indexersRes.data.some((i: any) => i?.is_enabled === 1 || i?.is_enabled === true) : false)
      : false;

    const downloadLocation = PreferencesManager.getDownloadLocation();
    const hasDownloadLocation = !!(downloadLocation && downloadLocation.trim());

    const hasTmdbKey = !!(userId && tmdbRes.success && (tmdbRes.data?.has_key === true || (tmdbRes.data as any)?.has_key === 1));

    // Critère principal pour dire "setup requis" au niveau global :
    // - aucun user sur le backend => vraie première installation (bloquante)
    // Le reste (indexers, TMDB, téléchargement) est géré par le wizard qui
    // affiche ou masque dynamiquement les étapes en fonction de ce qui manque.
    const needsSetup = !hasUsers;

    return {
      success: true,
      data: {
        needsSetup,
        hasUsers,
        hasIndexers,
        hasBackendConfig: true,
        hasTmdbKey,
        hasTorrents: false,
        hasDownloadLocation,
        backendReachable: true,
      },
    };
  },

  /**
   * Teste si FlareSolverr est joigniable et fonctionnel (côté serveur).
   */
  async testFlareSolverr(this: ServerApiClientAccess): Promise<
    ApiResponse<{ reachable: boolean; message?: string }>
  > {
    return this.backendRequest<{ reachable: boolean; message?: string }>(
      '/api/client/flaresolverr/test',
      { method: 'GET' }
    );
  },
};
