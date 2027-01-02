/**
 * Plan de téléchargement « Tout télécharger » / « Télécharger la saison » (fiche série).
 *
 * Règles :
 * - ignorer les épisodes déjà téléchargés ou en cours ;
 * - préférer un pack saison complet quand il existe (une seule source pour la saison) ;
 * - sinon une source par épisode manquant (dédoublonnée par hash).
 */
import {
  episodeReleaseMatchesTmdbEpisode,
  type EpisodeReleaseMatchOptions,
} from '../../../../lib/utils/episodeReleaseMatch';
import {
  isSeasonPackReleaseName,
  parseSceneSeasonFromName,
  scenePackMatchesTmdbEpisode,
} from '../../../../lib/utils/tmdbSceneSeasonMap';

export interface PlanEpisode {
  season: number;
  episode: number;
  id: string;
  info_hash: string | null;
  file_path?: string | null;
}

export interface PlanSeason {
  season: number;
  episodes: PlanEpisode[];
}

export interface PlanVariant {
  id?: string;
  infoHash?: string | null;
  name?: string;
  cleanTitle?: string;
  seedCount?: number;
  downloadPath?: string | null;
  _externalLink?: string;
  _externalMagnetUri?: string | null;
  quality?: { resolution?: string } | null;
  [key: string]: unknown;
}

export interface SeriesDownloadJob<V extends PlanVariant = PlanVariant> {
  kind: 'pack' | 'episode';
  season: number;
  /** Épisodes manquants couverts par cette source. */
  episodes: number[];
  variant: V;
  /**
   * Sources de repli si `variant` est refusée (ex. quota indexeur épuisé) :
   * autres packs de la saison, puis sources par épisode (une par épisode manquant).
   */
  alternatives: V[];
  /** Repli par épisode quand le pack et les autres packs ont été refusés. */
  episodeFallbacks?: Array<{ episode: number; candidates: V[] }>;
}

export interface SeriesDownloadPlan<V extends PlanVariant = PlanVariant> {
  jobs: SeriesDownloadJob<V>[];
  /** Nombre d'épisodes manquants qui seront couverts. */
  episodesToAdd: number;
  /** Épisodes ignorés car déjà téléchargés ou en cours. */
  skipped: number;
  /** Épisodes manquants sans aucune source. */
  withoutSource: number;
}

const HEX_HASH = /^[a-f0-9]{32}$|^[a-f0-9]{40}$/;

export function variantHash(v: PlanVariant | null | undefined): string {
  if (!v) return '';
  return String(v.infoHash ?? (v as { info_hash?: string }).info_hash ?? '')
    .trim()
    .toLowerCase();
}

export function variantKey(v: PlanVariant): string {
  const h = variantHash(v);
  if (HEX_HASH.test(h)) return `h:${h}`;
  return `id:${String(v.id ?? '')}`;
}

export function variantHasSource(v: PlanVariant | null | undefined): boolean {
  if (!v) return false;
  if (HEX_HASH.test(variantHash(v))) return true;
  if (v._externalLink && String(v._externalLink).trim()) return true;
  if (v._externalMagnetUri && String(v._externalMagnetUri).trim()) return true;
  return false;
}

function variantName(v: PlanVariant): string {
  return String(v.name || v.cleanTitle || '');
}

function resolutionScore(v: PlanVariant): number {
  const r = String(v.quality?.resolution ?? '').toUpperCase();
  if (r.includes('2160') || r.includes('4K')) return 4;
  if (r.includes('1080')) return 3;
  if (r.includes('720')) return 2;
  if (r.includes('480')) return 1;
  return 0;
}

/** Meilleure source : plus de sources (seeders), puis meilleure résolution. */
function pickBest<V extends PlanVariant>(list: V[]): V | null {
  if (!list.length) return null;
  return (
    list
      .slice()
      .sort(
        (a, b) =>
          (b.seedCount ?? 0) - (a.seedCount ?? 0) || resolutionScore(b) - resolutionScore(a),
      )[0] ?? null
  );
}

function isIndexerEpisodeId(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.trim().length > 0 && !id.startsWith('popcorn_tmdb_');
}


function indexerOf(v: PlanVariant): string {
  return String(
    (v as { indexerName?: string | null }).indexerName ??
      (v as { indexer_name?: string | null }).indexer_name ??
      (v as { indexerId?: string | null }).indexerId ??
      '',
  )
    .trim()
    .toLowerCase();
}

/** Trie les replis : d'abord un autre indexeur que `primary`, puis seeders / résolution. */
function sortFallbacks<V extends PlanVariant>(list: V[], primary: PlanVariant): V[] {
  const pIdx = indexerOf(primary);
  const seen = new Set<string>([variantKey(primary)]);
  const out: V[] = [];
  for (const v of list) {
    const k = variantKey(v);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out.sort((a, b) => {
    const aOther = pIdx && indexerOf(a) && indexerOf(a) !== pIdx ? 1 : 0;
    const bOther = pIdx && indexerOf(b) && indexerOf(b) !== pIdx ? 1 : 0;
    return (
      bOther - aOther ||
      (b.seedCount ?? 0) - (a.seedCount ?? 0) ||
      resolutionScore(b) - resolutionScore(a)
    );
  });
}

function episodeCandidates<V extends PlanVariant>(
  ep: PlanEpisode,
  variants: V[],
  findVariantById: (id: string | null | undefined) => V | null,
  findVariantByHash: (h: string | null | undefined) => V | null,
  matchOpts?: EpisodeReleaseMatchOptions | null,
): V[] {
  const candidates: V[] = [];
  if (isIndexerEpisodeId(ep.id)) {
    const byId = findVariantById(ep.id);
    if (byId) candidates.push(byId);
  }
  const byHash = findVariantByHash(ep.info_hash);
  if (byHash) candidates.push(byHash);
  for (const v of variants) {
    const name = variantName(v);
    if (!name || isSeasonPackReleaseName(name)) continue;
    if (episodeReleaseMatchesTmdbEpisode(ep.season, ep.episode, name, matchOpts ?? undefined)) {
      candidates.push(v);
    }
  }
  const usable = candidates.filter(
    (v) => variantHasSource(v) && !isSeasonPackReleaseName(variantName(v)),
  );
  const seen = new Set<string>();
  const uniq: V[] = [];
  for (const v of usable) {
    const k = variantKey(v);
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(v);
  }
  return uniq.sort(
    (a, b) => (b.seedCount ?? 0) - (a.seedCount ?? 0) || resolutionScore(b) - resolutionScore(a),
  );
}

export function planSeriesDownloads<V extends PlanVariant>(input: {
  seasons: PlanSeason[];
  variants: V[];
  downloaded: ReadonlySet<string>;
  downloading: Readonly<Record<string, number>> | ReadonlySet<string>;
  /** Limiter à une saison (bouton « Télécharger la saison »). */
  onlySeason?: number | null;
  matchOpts?: EpisodeReleaseMatchOptions | null;
}): SeriesDownloadPlan<V> {
  const { seasons, variants, downloaded, downloading, onlySeason, matchOpts } = input;
  const isDownloading = (key: string) =>
    downloading instanceof Set
      ? downloading.has(key)
      : (downloading as Record<string, number>)[key] !== undefined;

  const jobs: SeriesDownloadJob<V>[] = [];
  const queued = new Set<string>();
  let episodesToAdd = 0;
  let skipped = 0;
  let withoutSource = 0;

  const findVariantById = (id: string | null | undefined) =>
    id ? variants.find((v) => v.id === id) ?? null : null;
  const findVariantByHash = (hash: string | null | undefined) => {
    const h = String(hash ?? '').trim().toLowerCase();
    if (!HEX_HASH.test(h)) return null;
    return variants.find((v) => variantHash(v) === h) ?? null;
  };

  for (const season of seasons) {
    if (onlySeason != null && season.season !== onlySeason) continue;
    const eps = (season.episodes ?? []).filter((e) => e.episode > 0);
    if (!eps.length) continue;

    const missing: PlanEpisode[] = [];
    for (const ep of eps) {
      const key = `${ep.season}:${ep.episode}`;
      if (ep.file_path || downloaded.has(key) || isDownloading(key)) {
        skipped++;
        continue;
      }
      missing.push(ep);
    }
    if (!missing.length) continue;

    // --- Pack saison ---
    const packCandidates: V[] = [];
    const packEp = (season.episodes ?? []).find((e) => e.episode === 0);
    if (packEp) {
      const byId = findVariantById(packEp.id);
      if (byId) packCandidates.push(byId);
      const byHash = findVariantByHash(packEp.info_hash);
      if (byHash && !packCandidates.includes(byHash)) packCandidates.push(byHash);
    }
    const sampleEp = missing[0].episode;
    for (const v of variants) {
      const name = variantName(v);
      if (!name || !isSeasonPackReleaseName(name)) continue;
      let matches = scenePackMatchesTmdbEpisode(season.season, sampleEp, name, matchOpts ?? undefined);
      if (!matches && !matchOpts?.continuous) {
        const ps = parseSceneSeasonFromName(name);
        matches = ps != null && ps === season.season;
      }
      if (matches && !packCandidates.includes(v)) packCandidates.push(v);
    }
    const pack = pickBest(packCandidates.filter(variantHasSource));

    if (pack) {
      const key = variantKey(pack);
      if (!queued.has(key)) {
        queued.add(key);
        const episodeFallbacks = missing
          .map((ep) => ({
            episode: ep.episode,
            candidates: episodeCandidates(ep, variants, findVariantById, findVariantByHash, matchOpts).filter(
              (v) => variantKey(v) !== key,
            ),
          }))
          .filter((f) => f.candidates.length > 0);
        jobs.push({
          kind: 'pack',
          season: season.season,
          episodes: missing.map((e) => e.episode),
          variant: pack,
          alternatives: sortFallbacks(
            packCandidates.filter(variantHasSource),
            pack,
          ),
          episodeFallbacks,
        });
      }
      episodesToAdd += missing.length;
      continue;
    }

    // --- Sinon : une source par épisode manquant ---
    for (const ep of missing) {
      const usable = episodeCandidates(ep, variants, findVariantById, findVariantByHash, matchOpts);
      let chosen = pickBest(usable);

      // Épisode connu seulement par son hash (absent de la liste des variantes) : source minimale.
      if (!chosen && ep.info_hash && HEX_HASH.test(ep.info_hash.trim().toLowerCase())) {
        chosen = {
          id: ep.id,
          infoHash: ep.info_hash.trim().toLowerCase(),
          name: `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
        } as unknown as V;
      }

      if (!chosen) {
        withoutSource++;
        continue;
      }
      const key = variantKey(chosen);
      if (!queued.has(key)) {
        queued.add(key);
        jobs.push({
          kind: 'episode',
          season: season.season,
          episodes: [ep.episode],
          variant: chosen,
          alternatives: sortFallbacks(usable, chosen),
        });
      } else {
        // Même source déjà prévue : rattacher l'épisode.
        const existing = jobs.find((j) => variantKey(j.variant) === key);
        if (existing && existing.season === season.season && !existing.episodes.includes(ep.episode)) {
          existing.episodes.push(ep.episode);
        }
      }
      episodesToAdd++;
    }
  }

  return { jobs, episodesToAdd, skipped, withoutSource };
}
