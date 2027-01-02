import { describe, expect, it } from 'vitest';
import { planSeriesDownloads, type PlanSeason, type PlanVariant } from './planSeriesDownloads';

const h = (n: number) => n.toString(16).padStart(40, '0');

function season(num: number, count: number, extra: Partial<PlanSeason['episodes'][number]>[] = []): PlanSeason {
  const episodes = Array.from({ length: count }, (_, i) => ({
    season: num,
    episode: i + 1,
    id: `popcorn_tmdb_${num}_${i + 1}`,
    info_hash: null,
    ...(extra[i] ?? {}),
  }));
  return { season: num, episodes };
}

const v = (id: string, name: string, hash: number, seedCount = 10): PlanVariant => ({
  id,
  name,
  infoHash: h(hash),
  seedCount,
});

describe('planSeriesDownloads', () => {
  it('préfère le pack saison quand il existe', () => {
    const s1 = season(1, 3);
    s1.episodes.unshift({ season: 1, episode: 0, id: 'pack1', info_hash: h(100) });
    const variants = [
      v('pack1', 'Dexter Resurrection S01 MULTi 1080p', 100, 5),
      v('e1', 'Dexter Resurrection S01E01 1080p', 1, 50),
    ];
    const plan = planSeriesDownloads({ seasons: [s1], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs).toHaveLength(1);
    expect(plan.jobs[0].kind).toBe('pack');
    expect(plan.jobs[0].variant.id).toBe('pack1');
    expect(plan.episodesToAdd).toBe(3);
  });

  it('détecte un pack par son nom même sans épisode 0', () => {
    const variants = [
      v('pack2', 'Show.S02.COMPLETE.1080p', 200),
      v('e1', 'Show S02E01', 21),
      v('e2', 'Show S02E02', 22),
    ];
    const plan = planSeriesDownloads({ seasons: [season(2, 2)], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs.map((j) => j.kind)).toEqual(['pack']);
    expect(plan.jobs[0].variant.id).toBe('pack2');
  });

  it('sans pack : une source par épisode manquant', () => {
    const variants = [v('e1', 'Show S01E01', 1), v('e2', 'Show S01E02', 2), v('e3', 'Show S01E03', 3)];
    const plan = planSeriesDownloads({ seasons: [season(1, 3)], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs).toHaveLength(3);
    expect(plan.jobs.every((j) => j.kind === 'episode')).toBe(true);
    expect(plan.episodesToAdd).toBe(3);
  });

  it('ignore les épisodes déjà téléchargés ou en cours', () => {
    const s = season(1, 4, [{}, {}, { file_path: '/media/x.mkv' }]);
    const variants = [v('e1', 'Show S01E01', 1), v('e2', 'Show S01E02', 2), v('e3', 'Show S01E03', 3), v('e4', 'Show S01E04', 4)];
    const plan = planSeriesDownloads({
      seasons: [s],
      variants,
      downloaded: new Set(['1:1']),
      downloading: { '1:2': 40 },
    });
    expect(plan.skipped).toBe(3);
    expect(plan.jobs.map((j) => j.variant.id)).toEqual(['e4']);
  });

  it('toute la série : un pack par saison, sinon épisodes', () => {
    const s1 = season(1, 2);
    const s2 = season(2, 2);
    const variants = [
      v('p1', 'Show S01 COMPLETE', 100),
      v('e21', 'Show S02E01', 21),
      v('e22', 'Show S02E02', 22),
    ];
    const plan = planSeriesDownloads({ seasons: [s1, s2], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs.map((j) => `${j.kind}:${j.season}`)).toEqual(['pack:1', 'episode:2', 'episode:2']);
    expect(plan.episodesToAdd).toBe(4);
  });

  it('onlySeason limite à une saison', () => {
    const variants = [v('e11', 'Show S01E01', 11), v('e21', 'Show S02E01', 21)];
    const plan = planSeriesDownloads({
      seasons: [season(1, 1), season(2, 1)],
      variants,
      downloaded: new Set(),
      downloading: {},
      onlySeason: 2,
    });
    expect(plan.jobs.map((j) => j.variant.id)).toEqual(['e21']);
  });

  it('propose des replis : autre indexeur en premier, puis épisodes si pack refusé', () => {
    const s1 = season(1, 2);
    const variants: PlanVariant[] = [
      { ...v('p1', 'Show S01 COMPLETE', 100, 50), indexerName: 'C411' },
      { ...v('p2', 'Show S01 INTEGRALE', 101, 5), indexerName: 'Autre' },
      { ...v('p3', 'Show S01 COMPLETE 720p', 102, 40), indexerName: 'C411' },
      { ...v('e1', 'Show S01E01', 1, 10), indexerName: 'Autre' },
      { ...v('e2', 'Show S01E02', 2, 10), indexerName: 'C411' },
    ];
    const plan = planSeriesDownloads({ seasons: [s1], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs).toHaveLength(1);
    const job = plan.jobs[0];
    expect(job.variant.id).toBe('p1');
    expect(job.alternatives.map((a) => a.id)).toEqual(['p2', 'p3']);
    expect(job.episodeFallbacks?.map((f) => f.episode)).toEqual([1, 2]);
  });

  it('épisode : autres sources du même épisode en repli', () => {
    const variants: PlanVariant[] = [
      { ...v('a', 'Show S01E01 1080p', 1, 30), indexerName: 'C411' },
      { ...v('b', 'Show S01E01 720p', 2, 10), indexerName: 'Autre' },
    ];
    const plan = planSeriesDownloads({ seasons: [season(1, 1)], variants, downloaded: new Set(), downloading: {} });
    expect(plan.jobs[0].variant.id).toBe('a');
    expect(plan.jobs[0].alternatives.map((a) => a.id)).toEqual(['b']);
  });

  it('compte les épisodes sans source', () => {
    const plan = planSeriesDownloads({ seasons: [season(1, 2)], variants: [], downloaded: new Set(), downloading: {} });
    expect(plan.jobs).toHaveLength(0);
    expect(plan.withoutSource).toBe(2);
  });

  it('saison entièrement disponible : rien à ajouter', () => {
    const variants = [v('p1', 'Show S01 COMPLETE', 100)];
    const plan = planSeriesDownloads({
      seasons: [season(1, 2)],
      variants,
      downloaded: new Set(['1:1', '1:2']),
      downloading: {},
    });
    expect(plan.jobs).toHaveLength(0);
    expect(plan.skipped).toBe(2);
  });
});
