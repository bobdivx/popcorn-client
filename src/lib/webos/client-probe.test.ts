import { describe, expect, it, vi } from 'vitest';
import { probeClientReachable } from './client-probe';

describe('probeClientReachable', () => {
  it('réussit si une image du client se charge', async () => {
    const imageLoader = vi.fn().mockResolvedValue(true);
    await expect(probeClientReachable('https://client.example', { imageLoader, timeoutMs: 200 })).resolves.toBe('reachable');
    expect(imageLoader.mock.calls[0][0]).toContain('/apple-touch-icon.png');
  });

  it('échoue si aucune image du client ne se charge, y compris un 404', async () => {
    const imageLoader = vi.fn().mockResolvedValue(false);
    await expect(probeClientReachable('https://client.example', { imageLoader, timeoutMs: 200 })).resolves.toBe('unreachable');
    expect(imageLoader).toHaveBeenCalledTimes(3);
  });
});
