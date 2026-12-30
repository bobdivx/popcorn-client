import { describe, expect, it } from 'vitest';
import { shouldForceLogin, shouldRetryUnreachable } from './background-boot';

describe('contrôle de démarrage', () => {
  it('ne renvoie pas au login sur une erreur réseau transitoire', () => {
    expect(shouldForceLogin({ success: false, error: 'NetworkError' })).toBe(false);
    expect(shouldForceLogin({ success: false, error: 'Timeout' })).toBe(false);
    expect(shouldForceLogin({ success: false, error: 'ConnectionError' })).toBe(false);
  });

  it('renvoie au login si la session est refusée', () => {
    expect(shouldForceLogin({ success: false, error: 'Unauthorized' })).toBe(true);
    expect(shouldForceLogin({ success: true })).toBe(false);
  });

  it('réessaie avant de déclarer le serveur injoignable', () => {
    expect(shouldRetryUnreachable(1)).toBe(true);
    expect(shouldRetryUnreachable(10)).toBe(false);
  });
});
