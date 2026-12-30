import { afterEach, describe, expect, it, vi } from 'vitest';

describe('loadVersionFile', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('ne fetch VERSION.json qu’une fois pour des appels concurrents', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ client: { version: '1.4.38' } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { loadVersionFile, clientVersionFromFile } = await import('./version-file');
    const [a, b, c] = await Promise.all([loadVersionFile(), loadVersionFile(), loadVersionFile()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(clientVersionFromFile(a)).toBe('1.4.38');
    expect(b).toBe(a);
    expect(c).toBe(a);
    await loadVersionFile();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
