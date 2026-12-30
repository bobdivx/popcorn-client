/**
 * Client API démo : renvoie des données simulées pour une expérience identique
 * sans backend (sync, paramètres, torrents, etc. simulés).
 */

import type {
  ApiResponse,
  SetupStatus,
  DashboardData,
  ContentItem,
  FilmData,
  SeriesData,
  Indexer,
} from './server-api/types.js';
import { isDemoAccountMode } from '../backend-config.js';
import { getDemoLibraryMedia } from '../demo-library.js';
import { POPCORNN_WEB_ORIGIN } from '../domains.js';

const DEMO_USER_ID = 'demo-user-id';
const DEMO_EMAIL = 'demo@popcorn.local';

function success<T>(data: T): ApiResponse<T> {
  return { success: true, data };
}

function mockContentItem(overrides: Partial<ContentItem> & { id: string; title: string; type: 'movie' | 'tv' }): ContentItem {
  return {
    id: overrides.id,
    title: overrides.title,
    type: overrides.type,
    poster: overrides.poster,
    backdrop: overrides.backdrop,
    overview: overrides.overview,
    rating: overrides.rating,
    releaseDate: overrides.releaseDate,
    tmdbId: overrides.tmdbId ?? null,
    seeds: overrides.seeds,
    peers: overrides.peers,
    quality: overrides.quality,
    codec: overrides.codec,
  };
}

// Torrents gratuits WebTorrent (https://webtorrent.io/free-torrents) — Public Domain / Creative Commons
// Affiches : placeholder générique (évite les hotlink 400 de Wikimedia)
const WEBTORRENT_POSTERS = {
  bigBuckBunny: '/media-generic.svg',
  sintel: '/media-generic.svg',
  tearsOfSteel: '/media-generic.svg',
  cosmosLaundromat: '/media-generic.svg',
} as const;

/**
 * Base URL du site popcorn-web (média démo : Big Buck Bunny dans public/media).
 * Le client hébergé est servi sur client-popcornn.jeser.app : le fichier n'y est pas,
 * il est sur https://popcornn.jeser.app. localhost seulement en dev local.
 */
export function getDemoWebBaseUrl(): string {
  const env = (import.meta.env.PUBLIC_WEB_APP_URL || import.meta.env.PUBLIC_POPCORN_WEB_URL || '')
    .trim()
    .replace(/\/$/, '');
  if (env) return env;
  if (typeof window !== 'undefined') {
    const host = (window.location?.hostname || '').toLowerCase();
    if (import.meta.env.DEV && (host === 'localhost' || host === '127.0.0.1')) {
      return 'http://localhost:4321';
    }
  }
  return POPCORNN_WEB_ORIGIN;
}

/** Chemin relatif du MP4 démo sur popcorn-web (public/media/films/Big-Buck/video.mp4). */
const DEMO_LIBRARY_VIDEO_PATH = '/media/films/Big-Buck/video.mp4';

const MOCK_HERO: ContentItem = mockContentItem({
  id: 'big-buck-bunny',
  title: 'Big Buck Bunny',
  type: 'movie',
  poster: WEBTORRENT_POSTERS.bigBuckBunny,
  backdrop: WEBTORRENT_POSTERS.bigBuckBunny,
  overview:
    "Court métrage d'animation open source (Blender Foundation, 2008). Un lapin géant se venge des bullies qui harcèlent les petits animaux. Domaine public.",
  rating: 7.5,
  releaseDate: '2008-04-10',
  tmdbId: null,
  seeds: 100,
  peers: 50,
  quality: '1080p',
  codec: 'x264',
});

const MOCK_MOVIES: ContentItem[] = [
  mockContentItem({
    id: 'big-buck-bunny',
    title: 'Big Buck Bunny',
    type: 'movie',
    poster: WEBTORRENT_POSTERS.bigBuckBunny,
    backdrop: WEBTORRENT_POSTERS.bigBuckBunny,
    overview: "Court métrage Blender Foundation (2008). Domaine public — torrent de test WebTorrent.",
    rating: 7.5,
    releaseDate: '2008-04-10',
    quality: '1080p',
    codec: 'x264',
    seeds: 100,
    peers: 50,
  }),
  mockContentItem({
    id: 'sintel',
    title: 'Sintel',
    type: 'movie',
    poster: WEBTORRENT_POSTERS.sintel,
    backdrop: WEBTORRENT_POSTERS.sintel,
    overview: "Court métrage Blender Foundation (2010). Une jeune femme part à la recherche d'un dragon. CC BY — WebTorrent.",
    rating: 8.0,
    releaseDate: '2010-09-27',
    quality: '1080p',
    codec: 'x264',
    seeds: 80,
    peers: 20,
  }),
  mockContentItem({
    id: 'tears-of-steel',
    title: 'Tears of Steel',
    type: 'movie',
    poster: WEBTORRENT_POSTERS.tearsOfSteel,
    backdrop: WEBTORRENT_POSTERS.tearsOfSteel,
    overview: "Court métrage Blender Foundation (2012). Science-fiction, mélange prises réelles et 3D. CC BY — WebTorrent.",
    rating: 7.2,
    releaseDate: '2012-09-26',
    quality: '1080p',
    codec: 'x264',
    seeds: 60,
    peers: 15,
  }),
  mockContentItem({
    id: 'cosmos-laundromat',
    title: 'Cosmos Laundromat',
    type: 'movie',
    poster: WEBTORRENT_POSTERS.cosmosLaundromat,
    backdrop: WEBTORRENT_POSTERS.cosmosLaundromat,
    overview: "Court métrage Blender Institute (2015). Franck, un mouton dépressif, rencontre un vendeur mystérieux. CC BY — WebTorrent.",
    rating: 7.8,
    releaseDate: '2015-08-10',
    quality: '1080p',
    codec: 'x265',
    seeds: 45,
    peers: 10,
  }),
];

const MOCK_SERIES: ContentItem[] = [
  mockContentItem({
    id: 'cosmos-laundromat',
    title: 'Cosmos Laundromat',
    type: 'tv',
    poster: WEBTORRENT_POSTERS.cosmosLaundromat,
    backdrop: WEBTORRENT_POSTERS.cosmosLaundromat,
    overview: "Court métrage Blender Institute (2015). CC BY — WebTorrent.",
    rating: 7.8,
    releaseDate: '2015-08-10',
    quality: '1080p',
    seeds: 45,
    peers: 10,
  }),
];

/**
 * Objet qui simule le client API pour le mode démo.
 * Même interface que ServerApiClient pour les méthodes utilisées par l'UI.
 */
export function createDemoServerApi(): Record<string, unknown> {
  return {
    isAuthenticated(): boolean {
      return true;
    },
    getAccessToken(): string | null {
      return 'demo-token';
    },
    getCurrentUserId(): string | null {
      return DEMO_USER_ID;
    },
    getServerUrl(): string {
      return 'http://demo.local';
    },

    async getSetupStatus(): Promise<ApiResponse<SetupStatus>> {
      return success({
        needsSetup: false,
        hasUsers: true,
        hasIndexers: false,
        hasBackendConfig: true,
        hasTmdbKey: false,
        hasTorrents: false,
        hasDownloadLocation: false,
        backendReachable: true,
      });
    },
    async getMe(): Promise<ApiResponse<{ id: string; email: string }>> {
      return success({ id: DEMO_USER_ID, email: DEMO_EMAIL });
    },
    async checkServerHealth(): Promise<ApiResponse<{ status: string; reachable: boolean }>> {
      return success({ status: 'ok', reachable: true });
    },

    async logPlaybackEvent(): Promise<ApiResponse<void>> {
      return success(undefined as unknown as void);
    },
    async listResumeWatching(): Promise<ApiResponse<unknown[]>> {
      return success([]);
    },
    async discoverHighlights(): Promise<ApiResponse<{ results: unknown[] }>> {
      return success({ results: [] });
    },

    async getDashboardDataPhase1(): Promise<ApiResponse<DashboardData>> {
      return success({
        hero: {
          id: MOCK_HERO.id,
          title: MOCK_HERO.title,
          overview: MOCK_HERO.overview,
          poster: MOCK_HERO.poster,
          backdrop: MOCK_HERO.backdrop,
          type: MOCK_HERO.type,
          releaseDate: MOCK_HERO.releaseDate,
          rating: MOCK_HERO.rating,
        },
        continueWatching: [],
        popularMovies: MOCK_MOVIES,
        popularSeries: MOCK_SERIES,
        recentAdditions: [],
        fastTorrents: [],
      });
    },
    async getDashboardDataPhase2(): Promise<
      ApiResponse<{
        recentAdditions: ContentItem[];
        recentMovies: ContentItem[];
        recentSeries: ContentItem[];
        freshMovies: ContentItem[];
        freshSeries: ContentItem[];
        fastTorrents: ContentItem[];
      }>
    > {
      return success({
        recentAdditions: [],
        recentMovies: [],
        recentSeries: [],
        freshMovies: [],
        freshSeries: [],
        fastTorrents: [],
      });
    },
    async getDashboardData(): Promise<ApiResponse<DashboardData>> {
      return success({
        hero: {
          id: MOCK_HERO.id,
          title: MOCK_HERO.title,
          overview: MOCK_HERO.overview,
          poster: MOCK_HERO.poster,
          backdrop: MOCK_HERO.backdrop,
          type: MOCK_HERO.type,
          releaseDate: MOCK_HERO.releaseDate,
          rating: MOCK_HERO.rating,
        },
        continueWatching: [],
        popularMovies: MOCK_MOVIES,
        popularSeries: MOCK_SERIES,
        recentAdditions: [],
        fastTorrents: [],
      });
    },
    async getFilmsData(): Promise<ApiResponse<FilmData[]>> {
      const films: FilmData[] = MOCK_MOVIES.map((m) => ({
        ...m,
        firstAirDate: undefined,
      })) as FilmData[];
      return success(films);
    },
    async getSeriesData(): Promise<ApiResponse<SeriesData[]>> {
      const series: SeriesData[] = MOCK_SERIES.map((s) => ({
        ...s,
        firstAirDate: s.releaseDate,
      })) as SeriesData[];
      return success(series);
    },
    async getFilmsDataPaginated(): Promise<ApiResponse<FilmData[]>> {
      return success(MOCK_MOVIES as FilmData[]);
    },
    async getSeriesDataPaginated(): Promise<ApiResponse<SeriesData[]>> {
      return success(MOCK_SERIES as SeriesData[]);
    },

    async getSyncStatus(): Promise<ApiResponse<unknown>> {
      return success({
        is_syncing: false,
        progress: null,
        stats: { films: 0, series: 0 },
      });
    },
    async startSync(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async stopSync(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async getSyncSettings(): Promise<ApiResponse<unknown>> {
      return success({
        sync_frequency_minutes: 60,
        is_enabled: true,
        max_torrents_per_category: 0,
      });
    },
    async updateSyncSettings(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async clearSyncTorrents(): Promise<ApiResponse<number>> {
      return success(0);
    },
    async downloadSyncLog(): Promise<ApiResponse<void>> {
      return success(undefined);
    },

    async getIndexers(): Promise<ApiResponse<Indexer[]>> {
      return success([]);
    },
    async getTmdbKey(): Promise<ApiResponse<{ apiKey: string | null; hasKey: boolean }>> {
      return success({ apiKey: null, hasKey: false });
    },
    async getTmdbKeyExport(): Promise<ApiResponse<{ apiKey: string | null; hasKey: boolean }>> {
      return success({ apiKey: null, hasKey: false });
    },
    async saveTmdbKey(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async deleteTmdbKey(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async testTmdbKey(): Promise<ApiResponse<{ valid: boolean; message?: string }>> {
      return success({ valid: true });
    },
    async getClientTorrentConfig(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async updateClientTorrentListenPort(port: number): Promise<ApiResponse<{ listen_port: number }>> {
      return success({ listen_port: port });
    },
    async getRatioConfig(): Promise<ApiResponse<{ mode_enabled: boolean; source: string }>> {
      return success({ mode_enabled: false, source: 'config' });
    },
    async getSeedingDiagnostic(): Promise<
      ApiResponse<{
        upnp_enabled: boolean;
        ratio_mode_enabled: boolean;
        librqbit_ok: boolean;
        listen_port: number | null;
        warnings?: string[];
      }>
    > {
      return success({ upnp_enabled: true, ratio_mode_enabled: false, librqbit_ok: true, listen_port: 51413, warnings: [] });
    },
    async updateRatioConfig(_mode_enabled: boolean): Promise<ApiResponse<{ mode_enabled: boolean; source: string }>> {
      return success({ mode_enabled: false, source: 'env' });
    },
    async getRatioStats(): Promise<ApiResponse<{
      total_uploaded_bytes: number;
      total_downloaded_bytes: number;
      ratio: number;
      torrent_count: number;
      seeding_count: number;
      torrents: Array<{ info_hash: string; name: string; state: string; progress: number; uploaded_bytes: number; downloaded_bytes: number; ratio: number }>;
    }>> {
      return success({
        total_uploaded_bytes: 0,
        total_downloaded_bytes: 0,
        ratio: 0,
        torrent_count: 0,
        seeding_count: 0,
        torrents: [],
      });
    },
    async getRatioTorrentTrackers(_infoHash: string): Promise<ApiResponse<{ tracker_urls: string[] }>> {
      return success({ tracker_urls: [] });
    },
    async postRatioTest(): Promise<ApiResponse<{ mode_enabled: boolean; librqbit_ok: boolean; torrent_count: number; message: string }>> {
      return success({ mode_enabled: false, librqbit_ok: true, torrent_count: 0, message: 'Connexion librqbit OK' });
    },
    async getMediaPaths(): Promise<ApiResponse<{ download_dir_root: string; films_path: string | null; series_path: string | null; default_path: string | null; films_root: string; series_root: string }>> {
      return success({
        download_dir_root: '/data/downloads',
        films_path: 'media/films',
        series_path: 'media/series',
        default_path: null,
        films_root: '/data/downloads/media/films',
        series_root: '/data/downloads/media/series',
      });
    },
    async putMediaPaths(): Promise<ApiResponse<{ download_dir_root: string; films_path: string | null; series_path: string | null; default_path: string | null; films_root: string; series_root: string }>> {
      return this.getMediaPaths!();
    },
    async listExplorerFiles(): Promise<ApiResponse<Array<{ name: string; path: string; is_directory: boolean; size?: number; modified?: number }>>> {
      return success([
        { name: 'media', path: 'media', is_directory: true },
        { name: 'downloads', path: 'downloads', is_directory: true },
      ]);
    },

    async getTorrentGroup(slug?: string): Promise<ApiResponse<unknown>> {
      const item = [...MOCK_MOVIES, ...MOCK_SERIES, MOCK_HERO].find((m) => m.id === slug) || MOCK_HERO;
      const variant = {
        id: item.id,
        slug: item.id,
        name: item.title,
        cleanTitle: item.title,
        title: item.title,
        category: item.type === 'tv' ? 'SERIES' : 'FILMS',
        tmdbType: item.type,
        tmdb_type: item.type,
        imageUrl: item.poster,
        heroImageUrl: item.backdrop,
        synopsis: item.overview,
        vote_average: item.rating,
        releaseDate: item.releaseDate,
      };
      return success({
        slug: item.id,
        main_title: item.title,
        title: item.title,
        variants: [variant],
        torrents: [variant],
      });
    },
    async getTorrentGroupByTmdbId(): Promise<ApiResponse<unknown>> {
      return this.getTorrentGroup(MOCK_HERO.id);
    },
    async getTorrentById(id?: string): Promise<ApiResponse<unknown>> {
      const item = [...MOCK_MOVIES, ...MOCK_SERIES, MOCK_HERO].find((m) => m.id === id) || MOCK_HERO;
      return success({
        id: item.id,
        slug: item.id,
        name: item.title,
        cleanTitle: item.title,
        title: item.title,
        category: item.type === 'tv' ? 'series' : 'films',
        tmdbType: item.type,
        imageUrl: item.poster,
        synopsis: item.overview,
      });
    },
    async search(): Promise<ApiResponse<unknown[]>> {
      return success([...MOCK_MOVIES, ...MOCK_SERIES]);
    },
    async getStream(): Promise<ApiResponse<unknown>> {
      return success({ url: '', type: 'hls' });
    },

    async getLibrary(): Promise<ApiResponse<unknown[]>> {
      // Compte de démonstration (ex. revue Google Play) : catalogue libre de droits (CC BY / domaine public).
      if (isDemoAccountMode()) {
        return success(getDemoLibraryMedia());
      }
      // Un seul média en démo : Big Buck Bunny (fichier dans popcorn-web public/media/films/Big-Buck/)
      const demoItem = {
        info_hash: 'local_demo_big_buck_bunny',
        name: 'Big Buck Bunny',
        download_path: '/media/films/Big-Buck/video.mp4',
        file_size: null,
        exists: true,
        is_file: true,
        is_directory: false,
        slug: 'demo-big-buck-bunny',
        category: 'films',
        tmdb_id: null,
        tmdb_type: 'movie',
        poster_url: WEBTORRENT_POSTERS.bigBuckBunny,
        hero_image_url: WEBTORRENT_POSTERS.bigBuckBunny,
        synopsis: "Court métrage Blender Foundation (2008). Domaine public — démo.",
        release_date: '2008-04-10',
        genres: null,
        vote_average: 7.5,
        runtime: null,
        quality: '1080p',
        resolution: '1080p',
        video_codec: null,
        audio_codec: null,
        language: null,
        source_format: null,
        is_local_only: true,
        demo_stream_url: `${getDemoWebBaseUrl()}${DEMO_LIBRARY_VIDEO_PATH}`,
      };
      return success([demoItem]);
    },
    async addToLibrary(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async removeFromLibrary(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async getFavorites(): Promise<ApiResponse<unknown[]>> {
      return success([]);
    },
    async addFavorite(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async removeFavorite(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async scanLocalMedia(): Promise<ApiResponse<string>> {
      return success('ok');
    },
    async getLocalMediaTmdbGaps(): Promise<
      ApiResponse<{ missing_tmdb_count: number; sample: Array<{ file_path: string; file_name: string }> }>
    > {
      return success({ missing_tmdb_count: 0, sample: [] });
    },

    async getIndexerTypes(): Promise<ApiResponse<unknown[]>> {
      return success([]);
    },
    async createIndexer(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async updateIndexer(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async deleteIndexer(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async getIndexerCategories(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async updateIndexerCategories(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async getIndexerAvailableCategories(): Promise<ApiResponse<unknown[]>> {
      return success([]);
    },
    async getTmdbGenres(): Promise<ApiResponse<unknown>> {
      return success({ movies: [], tv: [] });
    },
    async testIndexer(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async testIndexerStream(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async getBulkTorrentZipPreferences(): Promise<ApiResponse<{ sourceUrl?: string | null; selectedRelativePaths: string[] }>> {
      return success({ sourceUrl: null, selectedRelativePaths: [] });
    },
    async putBulkTorrentZipPreferences(): Promise<ApiResponse<{ sourceUrl?: string | null; selectedRelativePaths: string[] }>> {
      return success({ sourceUrl: null, selectedRelativePaths: [] });
    },
    async previewBulkTorrentZipFromFile(): Promise<ApiResponse<unknown>> {
      return { success: false, error: 'DemoMode', message: 'Non disponible en démo.' };
    },
    async previewBulkTorrentZipFromUrl(): Promise<ApiResponse<unknown>> {
      return { success: false, error: 'DemoMode', message: 'Non disponible en démo.' };
    },
    async importBulkTorrentZip(): Promise<ApiResponse<unknown>> {
      return { success: false, error: 'DemoMode', message: 'Non disponible en démo.' };
    },

    async resetBackendDatabase(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async forceCacheCleanup(): Promise<ApiResponse<{ cleaned_count: number }>> {
      return success({ cleaned_count: 0 });
    },
    async repairDatabase(): Promise<ApiResponse<import('./server-api/system.js').RepairDatabaseResponse>> {
      return success({
        dry_run: true,
        preview: { table_counts: {}, total_rows: 0 },
        run_result: null,
        scanned_local_media: null,
      });
    },
    async getTranscodingConfig(): Promise<ApiResponse<{ max_concurrent_transcodings: number }>> {
      return success({ max_concurrent_transcodings: 2 });
    },
    async updateTranscodingConfig(_body: {
      max_concurrent_transcodings: number;
    }): Promise<ApiResponse<{ max_concurrent_transcodings: number }>> {
      return success({ max_concurrent_transcodings: _body.max_concurrent_transcodings });
    },
    async getSystemResources(): Promise<
      ApiResponse<{
        process_memory_mb: number;
        process_cpu_usage_percent: number;
        system_memory_total_mb: number | null;
        system_memory_used_mb: number | null;
        gpu_available: boolean;
        hwaccels: string[];
        encoding_hwaccel?: string | null;
        cuda_decode_available?: boolean;
      }>
    > {
      return success({
        process_memory_mb: 128.5,
        process_cpu_usage_percent: 2.1,
        system_memory_total_mb: 16384,
        system_memory_used_mb: 8192,
        gpu_available: false,
        hwaccels: [],
        encoding_hwaccel: null,
        cuda_decode_available: false,
      });
    },

    async discoverMovies(): Promise<ApiResponse<unknown>> {
      return success({ results: MOCK_MOVIES });
    },
    async discoverTv(): Promise<ApiResponse<unknown>> {
      return success({ results: MOCK_SERIES });
    },

    logout(): void {
      // no-op en démo
    },
    async getTwoFactorStatus(): Promise<ApiResponse<{ enabled: boolean }>> {
      return success({ enabled: false });
    },
    async enableTwoFactor(): Promise<ApiResponse<{ message: string }>> {
      return success({ message: 'ok' });
    },
    async disableTwoFactor(): Promise<ApiResponse<{ message: string }>> {
      return success({ message: 'ok' });
    },
    async sendTwoFactorCode(): Promise<ApiResponse<{ message: string }>> {
      return success({ message: 'ok' });
    },
    async verifyTwoFactorCode(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async initQuickConnect(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async authorizeQuickConnect(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async getQuickConnectStatus(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async connectQuickConnect(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async createLocalUser(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async listLocalUsers(): Promise<ApiResponse<unknown[]>> {
      return success([]);
    },
    async getLocalUser(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async updateLocalUser(): Promise<ApiResponse<unknown>> {
      return success({});
    },
    async deleteLocalUser(): Promise<ApiResponse<void>> {
      return success(undefined);
    },
    async syncFriendShares(): Promise<ApiResponse<string>> {
      return success('ok');
    },
    async checkTorrentDownload(): Promise<ApiResponse<unknown>> {
      return success({ downloadable: false, status_code: 200, message: 'demo' });
    },
    async listStreamingPlatforms(): Promise<ApiResponse<{ region: string; platforms: unknown[] }>> {
      return success({ region: 'FR', platforms: [] });
    },
    async getStreamingPlatform(): Promise<ApiResponse<unknown>> {
      return { success: false, error: 'demo' };
    },
  };
}

let demoApiInstance: ReturnType<typeof createDemoServerApi> | null = null;

export function getDemoServerApi(): ReturnType<typeof createDemoServerApi> {
  if (!demoApiInstance) {
    demoApiInstance = createDemoServerApi();
  }
  return demoApiInstance;
}
