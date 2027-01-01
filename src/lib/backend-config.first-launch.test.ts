import { describe, it, expect, afterEach } from 'vitest';
import { canGuessDefaultBackend, clearStaleDemoUiFlag, getBackendUrl, getNetworkBackendUrl, hasBackendUrl, hasDeploymentBackend, isDemoMode, isUsableCloudBackendUrl, setBackendUrl } from './backend-config';

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/129.0 Safari/537.36';

function setUA(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setUA(DESKTOP_UA);
  Object.defineProperty(window, 'location', {
    value: { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost:3000', href: 'http://localhost:3000/' },
    configurable: true,
  });
});

describe('premier lancement : aucune URL serveur', () => {
  it("stockage vide → ni URL configurée ni backend de déploiement (IndexRedirect va sur /setup)", () => {
    expect(hasBackendUrl()).toBe(false);
    expect(hasDeploymentBackend()).toBe(false);
  });

  it('URL enregistrée (Quick Connect / config.json) → configurée', () => {
    setBackendUrl('https://popcorn.example.org');
    expect(hasBackendUrl()).toBe(true);
  });
});

describe('isUsableCloudBackendUrl', () => {
  it('accepte une URL publique ou LAN, partout', () => {
    setUA(ANDROID_UA);
    expect(isUsableCloudBackendUrl('https://popcorn.example.org')).toBe(true);
    expect(isUsableCloudBackendUrl('http://192.168.1.20:3000')).toBe(true);
  });

  it('refuse une adresse de bouclage sur Android (serveur embarqué d’un PC)', () => {
    setUA(ANDROID_UA);
    expect(isUsableCloudBackendUrl('http://127.0.0.1:3000')).toBe(false);
    expect(isUsableCloudBackendUrl('http://localhost:3000')).toBe(false);
    expect(isUsableCloudBackendUrl('http://0.0.0.0:3000')).toBe(false);
  });

  it('garde le bouclage hors Android (desktop / web local)', () => {
    setUA(DESKTOP_UA);
    expect(isUsableCloudBackendUrl('http://127.0.0.1:3000')).toBe(true);
  });

  it('refuse vide / invalide', () => {
    expect(isUsableCloudBackendUrl('')).toBe(false);
    expect(isUsableCloudBackendUrl(null)).toBe(false);
    expect(isUsableCloudBackendUrl('ftp://x.org')).toBe(false);
  });
});

describe('défaut backend deviné', () => {
  it('téléphone Android sans URL : pas de 10.0.2.2', () => {
    setUA(ANDROID_UA);
    expect(canGuessDefaultBackend()).toBe(false);
    expect(getBackendUrl()).toBe('');
  });

  it('navigateur local desktop : 127.0.0.1 reste le défaut', () => {
    setUA(DESKTOP_UA);
    expect(canGuessDefaultBackend()).toBe(true);
    expect(getBackendUrl()).toBe('http://127.0.0.1:3000');
  });

  it('client hébergé sans URL : pas de fallback 127.0.0.1 / 10.0.2.2', () => {
    setUA(DESKTOP_UA);
    Object.defineProperty(window, 'location', {
      value: {
        hostname: 'client-popcornn.jeser.app',
        protocol: 'https:',
        origin: 'https://client-popcornn.jeser.app',
        href: 'https://client-popcornn.jeser.app/',
      },
      configurable: true,
    });
    expect(canGuessDefaultBackend()).toBe(false);
    expect(getBackendUrl()).toBe('');
  });

  it('client Docker sur IP LAN : défaut 127.0.0.1, pas le même hôte', () => {
    setUA(DESKTOP_UA);
    Object.defineProperty(window, 'location', {
      value: { hostname: '192.168.1.20', protocol: 'http:', origin: 'http://192.168.1.20:8080', href: 'http://192.168.1.20:8080/' },
      configurable: true,
    });
    expect(canGuessDefaultBackend()).toBe(true);
    expect(getBackendUrl()).toBe('http://127.0.0.1:3000');
    expect(hasDeploymentBackend()).toBe(false);
  });

  it('efface le flag démo UI sur /login sans toucher au compte revue', () => {
    localStorage.setItem('popcorn_demo_mode', '1');
    Object.defineProperty(window, 'location', {
      value: { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost', href: 'http://localhost/login', pathname: '/login' },
      configurable: true,
    });
    clearStaleDemoUiFlag();
    expect(localStorage.getItem('popcorn_demo_mode')).toBeNull();
    expect(isDemoMode()).toBe(false);

    localStorage.setItem('popcorn_backend_url', 'https://demo.popcornn.app');
    localStorage.setItem('popcorn_demo_mode', '1');
    clearStaleDemoUiFlag();
    expect(localStorage.getItem('popcorn_demo_mode')).toBe('1');
  });

  it('getNetworkBackendUrl suit getBackendUrl hors démo', () => {
    setUA(DESKTOP_UA);
    setBackendUrl('https://srv.example');
    expect(getNetworkBackendUrl()).toBe(getBackendUrl());
  });
});
