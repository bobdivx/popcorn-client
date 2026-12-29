import { useState, useEffect, useCallback } from 'preact/hooks';
import { clientApi } from '../../../lib/client/api';
import type { ContentItem, ClientTorrentStats } from '../../../lib/client/types';
import { isTorrentModuleAvailable } from '../../../lib/distribution';

export function useActiveDownloads() {
  const [activeItems, setActiveItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadActiveTorrents = useCallback(async () => {
    // Moteur torrent absent du serveur (media center) : pas d'appel (404 toutes les 5 s sinon).
    if (!isTorrentModuleAvailable()) {
      setActiveItems([]);
      setLoading(false);
      return 0;
    }
    try {
      const torrents = await clientApi.listTorrentsEnriched();
      // ClientTorrentStats.progress est une fraction 0–1
      const active = torrents.filter(
        (t) =>
          t.state === 'downloading' ||
          t.state === 'checking' ||
          (t.state === 'queued' && (t.progress ?? 0) < 1)
      );

      const items: ContentItem[] = active.map((t) => {
        const raw = typeof t.progress === 'number' ? t.progress : 0;
        const progressPct = raw <= 1 ? raw * 100 : raw;
        return {
          id: t.slug || `torrent-${t.info_hash}`,
          title: t.tmdb_title || t.name,
          type: t.tmdb_type || 'movie',
          poster: t.poster_url || undefined,
          backdrop: t.hero_image_url || undefined,
          progress: progressPct,
          isDownloading: true,
          infoHash: t.info_hash,
          downloadSpeed: t.download_speed,
          seeds: t.seeders,
          peers: t.peers_connected,
          tmdbId: t.tmdb_id,
        };
      });

      setActiveItems(items);
      return items.length;
    } catch (e) {
      console.error('Failed to fetch active downloads:', e);
      return 0;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const activeCount = await loadActiveTorrents();
      if (cancelled) return;
      // Au repos, interroger moins souvent : l'accueil TV n'a pas besoin d'un poll à 5 s.
      timer = setTimeout(tick, activeCount > 0 ? 5000 : 20000);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [loadActiveTorrents]);

  return { activeDownloads: activeItems, loading };
}
