import { describe, it, expect } from 'vitest';
import {
  hasUsableAuthSession,
  preserveSessionOnServerChange,
} from './preserve-session-on-server-change';

describe('hasUsableAuthSession', () => {
  it('accepte access, cloud ou session serveur', () => {
    expect(hasUsableAuthSession({ accessToken: 'a', cloudAccessToken: null, serverSessionToken: null })).toBe(true);
    expect(hasUsableAuthSession({ accessToken: null, cloudAccessToken: 'c', serverSessionToken: null })).toBe(true);
    expect(hasUsableAuthSession({ accessToken: null, cloudAccessToken: null, serverSessionToken: 'pls1.x' })).toBe(true);
    expect(hasUsableAuthSession({ accessToken: null, cloudAccessToken: null, serverSessionToken: null })).toBe(false);
  });
});

describe('preserveSessionOnServerChange', () => {
  it('réécrit les tokens cloud et retire la session pls1 sans toucher à l’utilisateur', () => {
    let cleared = false;
    let saved: { a: string; r: string } | null = null;
    const ok = preserveSessionOnServerChange({
      clearServerSessionToken: () => {
        cleared = true;
      },
      getCloudAccessToken: () => 'cloud-a',
      getCloudRefreshToken: () => 'cloud-r',
      saveTokens: (a, r) => {
        saved = { a, r };
      },
      getUser: () => ({ id: 'u1' }),
    });
    expect(cleared).toBe(true);
    expect(saved).toEqual({ a: 'cloud-a', r: 'cloud-r' });
    expect(ok).toBe(true);
  });

  it('déconnecte un utilisateur local qui change de serveur', () => {
    let localCleared = false;
    const ok = preserveSessionOnServerChange({
      clearLocalSession: () => {
        localCleared = true;
      },
      clearServerSessionToken: () => {},
      getCloudAccessToken: () => null,
      getCloudRefreshToken: () => null,
      getUser: () => ({ id: 'u1' }),
    });
    expect(localCleared).toBe(true);
    expect(ok).toBe(false);
  });
});
