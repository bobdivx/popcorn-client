import { afterEach, describe, expect, it, vi } from 'vitest';

describe('proxy démo', () => {
  afterEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('laisse les helpers synchrones du client réel', async () => {
    localStorage.setItem('popcorn_demo_mode', '1');
    const { serverApi } = await import('./server-api');
    expect(typeof serverApi.isAuthenticated()).toBe('boolean');
    expect(typeof serverApi.getServerUrl()).toBe('string');
    expect(serverApi.getAccessToken() === null || typeof serverApi.getAccessToken() === 'string').toBe(true);
  });
});
