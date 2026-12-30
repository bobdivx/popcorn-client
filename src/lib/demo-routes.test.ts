import { describe, expect, it } from 'vitest';
import { demoRouteGuardSource, isDemoRouteAllowed, normalizeDemoPath } from './demo-routes';

describe('allowlist démo', () => {
  it('autorise le parcours démo et les paramètres', () => {
    expect(isDemoRouteAllowed('/')).toBe(true);
    expect(isDemoRouteAllowed('/demo')).toBe(true);
    expect(isDemoRouteAllowed('/dashboard')).toBe(true);
    expect(isDemoRouteAllowed('/films/')).toBe(true);
    expect(isDemoRouteAllowed('/series')).toBe(true);
    expect(isDemoRouteAllowed('/search')).toBe(true);
    expect(isDemoRouteAllowed('/settings')).toBe(true);
    expect(isDemoRouteAllowed('/settings/account')).toBe(true);
    expect(isDemoRouteAllowed('/settings/server')).toBe(true);
    expect(isDemoRouteAllowed('/plateformes/')).toBe(true);
  });

  it('laisse setup, login, register et le lanceur joignables', () => {
    expect(isDemoRouteAllowed('/setup')).toBe(true);
    expect(isDemoRouteAllowed('/login')).toBe(true);
    expect(isDemoRouteAllowed('/register')).toBe(true);
    expect(isDemoRouteAllowed('/webos-launcher')).toBe(true);
  });

  it('autorise la fiche média en query et en chemin', () => {
    expect(isDemoRouteAllowed('/torrents', '?slug=big-buck-bunny')).toBe(true);
    expect(isDemoRouteAllowed('/torrents/big-buck-bunny')).toBe(true);
    expect(isDemoRouteAllowed('/torrents/')).toBe(false);
  });

  it('refuse les routes hors démo', () => {
    expect(isDemoRouteAllowed('/platforms/')).toBe(false);
    expect(isDemoRouteAllowed('/downloads')).toBe(false);
    expect(isDemoRouteAllowed('/demandes')).toBe(false);
  });

  it('ne aplati pas les chemins imbriqués ni les .html webOS', () => {
    expect(normalizeDemoPath('/settings/account.html')).toBe('/settings/account');
    expect(normalizeDemoPath('/media/films/foo.html')).toBe('/media/films/foo');
    expect(isDemoRouteAllowed('/settings/account.html')).toBe(true);
    expect(normalizeDemoPath('/dashboard.html')).toBe('/dashboard');
  });

  it('sérialise la même liste pour le script inline', () => {
    const src = demoRouteGuardSource();
    expect(src).toContain('/settings');
    expect(src).toContain('/setup');
    expect(src).toContain('/webos-launcher');
    expect(src).toContain('/torrents/');
  });
});
