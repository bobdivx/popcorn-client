import { describe, expect, it } from 'vitest';
import { sanitizeAuthReturnTo } from './return-allowlist';

describe('sanitizeAuthReturnTo', () => {
  const origin = 'https://client-popcornn.jeser.app';

  it('accepte le nouveau client, l’ancien client et un chemin relatif', () => {
    expect(sanitizeAuthReturnTo('https://client-popcornn.jeser.app/login', origin)).toBe(
      'https://client-popcornn.jeser.app/login',
    );
    expect(sanitizeAuthReturnTo('https://client.popcornn.app/login', origin)).toContain('client.popcornn.app');
    expect(sanitizeAuthReturnTo('/login', origin)).toBe('/login');
  });

  it('accepte l’origine actuelle d’un NAS', () => {
    const nas = 'http://192.168.1.20:4325';
    expect(sanitizeAuthReturnTo(`${nas}/login`, nas)).toBe(`${nas}/login`);
  });

  it('refuse un hôte hors liste, un jeton et un schéma interdit', () => {
    expect(sanitizeAuthReturnTo('https://evil.example/login', origin)).toBe(`${origin}/login`);
    expect(sanitizeAuthReturnTo('https://foo.client.popcornn.app/login', origin)).toBe(`${origin}/login`);
    expect(sanitizeAuthReturnTo('https://foo.popcornn.jeser.app/login', origin)).toBe(`${origin}/login`);
    expect(sanitizeAuthReturnTo('javascript:alert(1)', origin)).toBe(`${origin}/login`);
    const cleaned = sanitizeAuthReturnTo('https://client-popcornn.jeser.app/login?access_token=abc', origin);
    expect(cleaned).not.toContain('access_token');
    expect(sanitizeAuthReturnTo('https://user:pass@client-popcornn.jeser.app/login', origin)).toBe(`${origin}/login`);
  });
});
