import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStaleDemoUiFlag, isDemoMode } from '../backend-config';

describe('login après flag démo périmé', () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('une requête de connexion part une fois le flag UI effacé', async () => {
    localStorage.setItem('popcorn_demo_mode', '1');
    localStorage.setItem('popcorn_backend_url', 'https://srv.example');
    Object.defineProperty(window, 'location', {
      value: { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost', href: 'http://localhost/login', pathname: '/login' },
      configurable: true,
    });
    expect(isDemoMode()).toBe(true);
    clearStaleDemoUiFlag();
    expect(isDemoMode()).toBe(false);

    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { user: { id: 'u1', email: 'a@b.c' }, jwt_secret: 's', access_token: 't' } }),
      headers: new Headers(),
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const { serverApi } = await import('./server-api');
    await serverApi.login('a@b.c', 'secret');
    const urls = fetchSpy.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('/api/client/auth/login'))).toBe(true);
  });
});
