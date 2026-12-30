import { afterEach, describe, expect, it } from 'vitest';
import { setBackendUrl } from './backend-config';
import { clearDashboardCache, readDashboardCache, writeDashboardCache } from './dashboard-cache';

const sample = {
  popularMovies: [{ id: 'a', title: 'A', type: 'movie' as const, poster: 'https://cdn.example/p.jpg?token=secret' }],
  popularSeries: [],
  recentAdditions: [],
  fastTorrents: [],
  continueWatching: [],
};

afterEach(() => {
  localStorage.clear();
  clearDashboardCache();
});

describe('cache accueil scopé', () => {
  it('ne partage pas le cache entre deux utilisateurs', () => {
    setBackendUrl('https://srv.example');
    localStorage.setItem('popcorn_user', JSON.stringify({ id: 'u1', email: 'a@x' }));
    writeDashboardCache('fr', sample as any);
    expect(readDashboardCache('fr')?.popularMovies?.[0]?.id).toBe('a');
    localStorage.setItem('popcorn_user', JSON.stringify({ id: 'u2', email: 'b@x' }));
    expect(readDashboardCache('fr')).toBeNull();
  });

  it('ignore la démo et retire les URL tokenisées', () => {
    setBackendUrl('https://srv.example');
    localStorage.setItem('popcorn_user', JSON.stringify({ id: 'u1', email: 'a@x' }));
    writeDashboardCache('fr', sample as any);
    expect(readDashboardCache('fr')?.popularMovies?.[0]?.poster).toBeUndefined();
    localStorage.setItem('popcorn_demo_mode', '1');
    expect(readDashboardCache('fr')).toBeNull();
  });

  it('clearDashboardCache efface les entrées', () => {
    setBackendUrl('https://srv.example');
    localStorage.setItem('popcorn_user', JSON.stringify({ id: 'u1', email: 'a@x' }));
    writeDashboardCache('fr', sample as any);
    clearDashboardCache();
    expect(readDashboardCache('fr')).toBeNull();
  });
});
