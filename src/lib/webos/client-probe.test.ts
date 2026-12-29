import { describe, expect, it, vi } from 'vitest';
import { probeClientReachable, xhrProbeOutcome } from './client-probe';

describe('xhrProbeOutcome', () => {
  it('ne conclut pas avant readyState 4', () => {
    expect(xhrProbeOutcome({ readyState: 2, status: 0 })).toBeNull();
  });

  it('traite status 0 comme un échec, pas comme un succès', () => {
    expect(xhrProbeOutcome({ readyState: 4, status: 0 })).toBe('unreachable');
  });

  it('traite une réponse HTTP, même en erreur, comme un hôte joignable', () => {
    expect(xhrProbeOutcome({ readyState: 4, status: 200 })).toBe('reachable');
    expect(xhrProbeOutcome({ readyState: 4, status: 404 })).toBe('reachable');
    expect(xhrProbeOutcome({ readyState: 4, status: 500 })).toBe('reachable');
  });
});

describe('probeClientReachable', () => {
  it('réussit dès que fetch aboutit', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({} as Response);
    await expect(probeClientReachable('https://client.example', { fetchImpl, timeoutMs: 200 })).resolves.toBe('reachable');
  });

  it('échoue si fetch rejette', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('network'));
    await expect(probeClientReachable('https://client.example', { fetchImpl, timeoutMs: 200 })).resolves.toBe('unreachable');
  });

  it('échoue si le délai est dépassé', async () => {
    const fetchImpl = vi.fn().mockImplementation(() => new Promise(() => undefined));
    await expect(probeClientReachable('https://client.example', { fetchImpl, timeoutMs: 30 })).resolves.toBe('unreachable');
  });
});
