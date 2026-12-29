import { describe, expect, it } from 'vitest';
import { clearSwrCache, swrPolicyFor, swrRequest } from './swrCache';

describe('swrPolicyFor', () => {
  it('met en cache le catalogue torrents', () => {
    expect(swrPolicyFor('/api/torrents/list?category=films', 'GET')).not.toBeNull();
  });

  it("déduplique les lectures d'accueil hors catalogue", () => {
    expect(swrPolicyFor('/library', 'GET')?.fresh).toBeGreaterThan(0);
    expect(swrPolicyFor('/api/resume-watching?limit=50', 'GET')?.fresh).toBeGreaterThan(0);
    expect(swrPolicyFor('/api/client/health', 'GET')?.fresh).toBeGreaterThan(0);
    expect(swrPolicyFor('/api/requests?limit=200', 'GET')?.fresh).toBeGreaterThan(0);
  });

  it("n'applique pas le cache aux écritures", () => {
    expect(swrPolicyFor('/library', 'POST')).toBeNull();
  });

  it('déduplique deux lectures concurrentes du même endpoint', async () => {
    clearSwrCache();
    let calls = 0;
    const run = () =>
      new Promise<{ success: true; data: number }>((resolve) => {
        calls += 1;
        setTimeout(() => resolve({ success: true, data: 1 }), 30);
      });
    const policy = { fresh: 10_000, maxAge: 60_000 };
    const [a, b] = await Promise.all([
      swrRequest('k-lib', '/library', policy, run),
      swrRequest('k-lib', '/library', policy, run),
    ]);
    expect(calls).toBe(1);
    expect(a.data).toBe(1);
    expect(b.data).toBe(1);
  });
});
