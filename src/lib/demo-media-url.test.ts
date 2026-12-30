import { afterEach, describe, expect, it, vi } from 'vitest';

describe('URL du média de démonstration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('le client hébergé lit le fichier sur popcornn.jeser.app', async () => {
    vi.stubEnv('PUBLIC_WEB_APP_URL', '');
    vi.stubEnv('PUBLIC_POPCORN_WEB_URL', '');
    vi.stubGlobal('window', { location: { hostname: 'client-popcornn.jeser.app' } });
    const { getDemoWebBaseUrl } = await import('./client/server-api-demo');
    expect(getDemoWebBaseUrl()).toBe('https://popcornn.jeser.app');
    expect(`${getDemoWebBaseUrl()}/media/films/Big-Buck/video.mp4`).toBe(
      'https://popcornn.jeser.app/media/films/Big-Buck/video.mp4',
    );
  });
});
