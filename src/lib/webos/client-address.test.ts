import { describe, expect, it } from 'vitest';
import { parseClientAddress } from './client-address';

describe('parseClientAddress', () => {
  it('accepte un domaine HTTPS, une URL LAN et une IP nue', () => {
    expect(parseClientAddress('https://tv.example.fr')).toEqual({ ok: true, url: 'https://tv.example.fr' });
    expect(parseClientAddress('http://192.168.1.20:4325')).toEqual({ ok: true, url: 'http://192.168.1.20:4325' });
    expect(parseClientAddress('192.168.1.20')).toEqual({ ok: true, url: 'http://192.168.1.20:4325' });
    expect(parseClientAddress('192.168.1.20:4325')).toEqual({ ok: true, url: 'http://192.168.1.20:4325' });
    expect(parseClientAddress('nas.local:4325')).toEqual({ ok: true, url: 'http://nas.local:4325' });
    expect(parseClientAddress('monnas:4325')).toEqual({ ok: true, url: 'http://monnas:4325' });
    expect(parseClientAddress('nas.local')).toEqual({ ok: true, url: 'http://nas.local:4325' });
  });

  it('refuse un schéma interdit, un identifiant ou un jeton', () => {
    expect(parseClientAddress('javascript:alert(1)').ok).toBe(false);
    expect(parseClientAddress('ftp://nas.local').ok).toBe(false);
    expect(parseClientAddress('https://user:pass@nas.local').ok).toBe(false);
    expect(parseClientAddress('https://nas.local/?access_token=abc').ok).toBe(false);
  });
});
