import { describe, expect, it } from 'vitest';
import { extractWebosIpv4, normalizeWebosDeployTarget } from './deploy-target';

describe('webOS deploy target — nom TV et adresse IP', () => {
  it('accepte un alias et une IPv4 déjà séparés', () => {
    const t = normalizeWebosDeployTarget({ device: 'lgtv', ip: '192.168.1.50', passphrase: '886695' });
    expect(t.device).toBe('lgtv');
    expect(t.ip).toBe('192.168.1.50');
    expect(t.ipValid).toBe(true);
    expect(t.deviceValid).toBe(true);
    expect(t.swapped).toBe(false);
  });

  it("récupère l'IP collée dans le champ nom (prérempli lgtv écrasé)", () => {
    const t = normalizeWebosDeployTarget({ device: '192.168.1.50', ip: '' });
    expect(t.ip).toBe('192.168.1.50');
    expect(t.device).toBe('lgtv');
    expect(t.ipFromDeviceField).toBe(true);
    expect(t.ipValid).toBe(true);
  });

  it('échange les champs quand le nom est une IP et l’IP un alias', () => {
    const t = normalizeWebosDeployTarget({ device: '10.0.0.12', ip: 'salon' });
    expect(t.ip).toBe('10.0.0.12');
    expect(t.device).toBe('salon');
    expect(t.swapped).toBe(true);
  });

  it('retire le port Developer Mode, le schéma et les espaces', () => {
    expect(extractWebosIpv4(' 192.168.1.50:9922 ')).toBe('192.168.1.50');
    expect(extractWebosIpv4('http://192.168.1.50:9922/')).toBe('192.168.1.50');
    expect(extractWebosIpv4('192.168.001.050')).toBe('192.168.1.50');
    expect(extractWebosIpv4('lgtv192.168.1.50')).toBe('192.168.1.50');
  });

  it("n'utilise jamais une IPv4 comme alias ares", () => {
    const t = normalizeWebosDeployTarget({ device: '192.168.1.50', ip: '192.168.1.50' });
    expect(t.device).toBe('lgtv');
    expect(t.ip).toBe('192.168.1.50');
  });

  it('refuse une IP absente ou invalide', () => {
    expect(normalizeWebosDeployTarget({ device: 'lgtv', ip: '' }).ipValid).toBe(false);
    expect(normalizeWebosDeployTarget({ device: 'lgtv', ip: 'salon-tv' }).ipValid).toBe(false);
    expect(extractWebosIpv4('999.1.1.1')).toBeNull();
  });

  it('nettoie la passphrase (espaces du clavier TV)', () => {
    const t = normalizeWebosDeployTarget({ device: 'lgtv', ip: '192.168.1.8', passphrase: ' 886 695 ' });
    expect(t.passphrase).toBe('886695');
  });
});
