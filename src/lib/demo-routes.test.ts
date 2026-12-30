import { describe, expect, it } from 'vitest';
import { isDemoRouteAllowed, normalizeDemoPath } from './demo-routes';

describe('allowlist démo', () => {
  it('autorise l’accueil, la démo et le catalogue', () => {
    expect(isDemoRouteAllowed('/')).toBe(true);
    expect(isDemoRouteAllowed('/demo')).toBe(true);
    expect(isDemoRouteAllowed('/dashboard')).toBe(true);
    expect(isDemoRouteAllowed('/films/')).toBe(true);
    expect(isDemoRouteAllowed('/series')).toBe(true);
    expect(isDemoRouteAllowed('/player')).toBe(true);
    expect(isDemoRouteAllowed('/search')).toBe(true);
  });

  it('refuse les routes hors démo', () => {
    expect(isDemoRouteAllowed('/platforms/')).toBe(false);
    expect(isDemoRouteAllowed('/plateformes/')).toBe(false);
    expect(isDemoRouteAllowed('/torrents/')).toBe(false);
    expect(isDemoRouteAllowed('/settings')).toBe(false);
    expect(isDemoRouteAllowed('/setup')).toBe(false);
    expect(isDemoRouteAllowed('/downloads')).toBe(false);
  });

  it('autorise une fiche média démo avec identifiant', () => {
    expect(isDemoRouteAllowed('/torrents', '?slug=big-buck-bunny')).toBe(true);
  });

  it('normalise les chemins fichier webOS', () => {
    expect(normalizeDemoPath('/dashboard.html')).toBe('/dashboard');
    expect(isDemoRouteAllowed('/dashboard.html')).toBe(true);
  });
});
