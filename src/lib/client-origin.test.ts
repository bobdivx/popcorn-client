import { afterEach, describe, expect, it } from 'vitest';
import { isCloudClient } from './client-origin';

function setHost(hostname: string) {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { hostname, origin: `https://${hostname}`, protocol: 'https:' },
  });
}

afterEach(() => {
  setHost('localhost');
});

describe('isCloudClient', () => {
  it('reconnaît le nouveau et l’ancien client hébergé', () => {
    setHost('client-popcornn.jeser.app');
    expect(isCloudClient()).toBe(true);
    setHost('client.popcornn.app');
    expect(isCloudClient()).toBe(true);
  });

  it('traite un client NAS comme local', () => {
    setHost('192.168.1.20');
    expect(isCloudClient()).toBe(false);
  });
});
