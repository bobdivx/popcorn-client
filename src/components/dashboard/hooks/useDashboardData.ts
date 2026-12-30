import { useState, useEffect, useCallback } from 'preact/hooks';
import { serverApi } from '../../../lib/client/server-api';
import type { DashboardData } from '../../../lib/client/types';
import { useI18n } from '../../../lib/i18n/useI18n';
import { getLibraryDisplayConfig } from '../../../lib/utils/library-display-config';
import { onSwrUpdate } from '../../../lib/client/server-api/swrCache';

const DASHBOARD_CACHE_KEY = 'popcorn_dashboard_phase1_v1';

function readDashboardCache(): DashboardData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: DashboardData };
    if (!parsed?.data || !parsed.at || Date.now() - parsed.at > 24 * 60 * 60 * 1000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeDashboardCache(data: DashboardData): void {
  try {
    localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // quota
  }
}

export function useDashboardData() {
  const { language } = useI18n();
  const cached = readDashboardCache();
  const [data, setData] = useState<DashboardData | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent && !readDashboardCache()) setLoading(true);
      setError(null);
      const prefs = getLibraryDisplayConfig();
      const opts = {
        minSeeds: prefs.showZeroSeedTorrents ? 0 : 1,
        popularLimit: Math.min(prefs.torrentsInitialLimit || 250, 500),
        recentLimit: prefs.torrentsRecentLimit,
        mediaLanguages: prefs.mediaLanguages,
        minQuality: prefs.minQuality,
      };

      // Phase 1 : films + séries populaires — affichée tout de suite (hero + premières rangées).
      const phase1 = await serverApi.getDashboardDataPhase1(language, opts);
      if (!phase1.success || !phase1.data) {
        setError(phase1.message || 'Erreur lors du chargement des données');
        return;
      }
      setData(phase1.data);
      writeDashboardCache(phase1.data);
      if (!silent) setLoading(false);

      // Phase 2 : ajouts récents + torrents rapides, fusionnés dès réception.
      const popularMovieIds = phase1.data.popularMovies?.map((m) => m.id) ?? [];
      const popularSeriesIds = phase1.data.popularSeries?.map((s) => s.id) ?? [];
      const phase2 = await serverApi.getDashboardDataPhase2(language, {
        ...opts,
        popularMovieIds,
        popularSeriesIds,
      });

      const merged: DashboardData = {
        ...phase1.data,
        recentAdditions: phase2.success && phase2.data ? phase2.data.recentAdditions : phase1.data.recentAdditions,
        recentMovies: phase2.success && phase2.data ? phase2.data.recentMovies : [],
        recentSeries: phase2.success && phase2.data ? phase2.data.recentSeries : [],
        freshMovies: phase2.success && phase2.data ? phase2.data.freshMovies : [],
        freshSeries: phase2.success && phase2.data ? phase2.data.freshSeries : [],
        fastTorrents: phase2.success && phase2.data ? phase2.data.fastTorrents : phase1.data.fastTorrents,
      };
      setData(merged);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur inconnue');
    } finally {
      setLoading(false);
    }
  }, [language]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Données servies depuis le cache (navigation / relance instantanée) puis revalidées : on se met à jour
  // en silence si le catalogue a changé.
  useEffect(
    () => onSwrUpdate((ep) => ep.startsWith('/api/torrents/'), () => void loadData(true), 600),
    [loadData]
  );

  const reload = useCallback(() => loadData(false), [loadData]);
  const reloadSilent = useCallback(() => loadData(true), [loadData]);

  return {
    data,
    loading,
    error,
    reload,
    /** Recharge en arrière-plan sans spinner : les nouveaux contenus apparaissent au fur et à mesure. */
    reloadSilent,
  };
}
