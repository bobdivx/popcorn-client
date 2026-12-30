import { describe, expect, it } from 'vitest';
import {
  DEMO_LIBRARY_BACKEND_URL,
  isCloudClientHost,
  isCloudWebHost,
  normalizeOfficialUrl,
  POPCORNN_CLIENT_HOST,
  POPCORNN_CLIENT_ORIGIN,
  POPCORNN_SERVER_ORIGIN,
  POPCORNN_WEB_ORIGIN,
} from './domains';

describe('isCloudClientHost', () => {
  it('reconnaît le client hébergé actuel et l’ancien hôte', () => {
    expect(isCloudClientHost(POPCORNN_CLIENT_HOST)).toBe(true);
    expect(isCloudClientHost('client.popcornn.app')).toBe(true);
    expect(isCloudClientHost('foo.client.popcornn.app')).toBe(true);
  });

  it('ne traite pas un NAS ou un domaine personnel comme client cloud', () => {
    expect(isCloudClientHost('192.168.1.20')).toBe(false);
    expect(isCloudClientHost('nas.local')).toBe(false);
    expect(isCloudClientHost('client.example.com')).toBe(false);
    expect(isCloudClientHost('popcornn.jeser.app')).toBe(false);
  });
});

describe('normalizeOfficialUrl', () => {
  it('réécrit les anciennes URL officielles', () => {
    expect(normalizeOfficialUrl('https://popcornn.app')).toBe(POPCORNN_WEB_ORIGIN);
    expect(normalizeOfficialUrl('https://www.popcornn.app/downloads')).toBe(`${POPCORNN_WEB_ORIGIN}/downloads`);
    expect(normalizeOfficialUrl('https://client.popcornn.app/')).toBe(POPCORNN_CLIENT_ORIGIN);
    expect(normalizeOfficialUrl('https://popcornn-server-4e52.popcornn.app')).toBe(POPCORNN_SERVER_ORIGIN);
  });

  it('conserve demo.popcornn.app et les domaines personnels', () => {
    expect(normalizeOfficialUrl(DEMO_LIBRARY_BACKEND_URL)).toBe(DEMO_LIBRARY_BACKEND_URL);
    expect(normalizeOfficialUrl('https://media.example.org:8443')).toBe('https://media.example.org:8443');
    expect(normalizeOfficialUrl('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
  });
});

describe('isCloudWebHost', () => {
  it('reconnaît le site actuel et les anciens hôtes, hors demo', () => {
    expect(isCloudWebHost('popcornn.jeser.app')).toBe(true);
    expect(isCloudWebHost('popcornn.app')).toBe(true);
    expect(isCloudWebHost('demo.popcornn.app')).toBe(false);
  });
});
