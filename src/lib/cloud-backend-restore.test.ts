import { describe, it, expect, afterEach } from 'vitest';
import { shouldApplyCloudBackendUrl } from './cloud-backend-restore';

afterEach(() => {
  localStorage.clear();
});

describe('shouldApplyCloudBackendUrl', () => {
  it('applique l’URL cloud sur le client hébergé sans serveur enregistré', () => {
    expect(
      shouldApplyCloudBackendUrl('https://popcornn-server.jeser.app', {
        pageHostname: 'client-popcornn.jeser.app',
        hasStoredBackend: false,
        deploymentBackend: false,
        cloudClient: true,
        nativeApp: false,
      }),
    ).toBe(true);
  });

  it('remplace un fallback 127.0.0.1 resté en localStorage sur le client hébergé', () => {
    expect(
      shouldApplyCloudBackendUrl('https://popcornn-server.jeser.app', {
        pageHostname: 'client-popcornn.jeser.app',
        hasStoredBackend: true,
        storedBackendUrl: 'http://127.0.0.1:3000',
        deploymentBackend: false,
        cloudClient: true,
        nativeApp: false,
      }),
    ).toBe(true);
  });

  it('ne remplace pas une URL serveur déjà valide sur le client hébergé', () => {
    expect(
      shouldApplyCloudBackendUrl('https://popcornn-server.jeser.app', {
        pageHostname: 'client-popcornn.jeser.app',
        hasStoredBackend: true,
        storedBackendUrl: 'https://other-server.example',
        deploymentBackend: false,
        cloudClient: true,
        nativeApp: false,
      }),
    ).toBe(false);
  });

  it('refuse si le déploiement fixe déjà le backend', () => {
    expect(
      shouldApplyCloudBackendUrl('https://popcornn-server.jeser.app', {
        pageHostname: 'client-popcornn.jeser.app',
        hasStoredBackend: false,
        deploymentBackend: true,
        cloudClient: true,
      }),
    ).toBe(false);
  });

  it('accepte le même hôte que la page', () => {
    expect(
      shouldApplyCloudBackendUrl('https://nas.local:3000', {
        pageHostname: 'nas.local',
        hasStoredBackend: true,
        storedBackendUrl: 'https://nas.local:3000',
        deploymentBackend: false,
        cloudClient: false,
        nativeApp: false,
      }),
    ).toBe(true);
  });
});
