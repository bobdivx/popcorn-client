import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./capabilities', () => ({
  getCachedCapabilities: () => null,
  isCapabilityAvailable: () => true,
}));

describe('modules en mode démo', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('masque indexeurs, torrents, découverte et plateformes', async () => {
    vi.stubGlobal('window', {
      location: { pathname: '/dashboard' },
    });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'popcorn_demo_mode' ? '1' : null),
    });
    const distribution = await import('./distribution');
    expect(distribution.isIndexersModuleAvailable()).toBe(false);
    expect(distribution.isTorrentModuleAvailable()).toBe(false);
    expect(distribution.isRequestsAvailable()).toBe(false);
    expect(distribution.missingCapabilityForRoute('/plateformes/')).not.toBeNull();
    expect(distribution.missingCapabilityForRoute('/discover')).not.toBeNull();
    expect(distribution.missingCapabilityForRoute('/search')).toBeNull();
    expect(distribution.missingCapabilityForRoute('/films')).toBeNull();
  });
});
