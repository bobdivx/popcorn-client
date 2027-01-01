import { describe, it, expect } from 'vitest';
import { isConfiguredBackendRequest } from './backend-auth-origin';

describe('isConfiguredBackendRequest', () => {
  const backend = 'https://server.example:3000/popcorn';

  it('autorise uniquement le serveur configuré', () => {
    expect(isConfiguredBackendRequest('https://server.example:3000/popcorn/api/client/health', backend)).toBe(true);
  });

  it('refuse les autres origines', () => {
    for (const url of [
      'https://other.example/api/client/health',
      'http://server.example:3000/api/client/health',
      'https://server.example:3001/api/client/health',
      'https://server.example.evil.test:3000/api/client/health',
      'https://server.example:3000@evil.test/api/client/health',
      'http://10.0.2.2:3000/api/client/health',
      '192.168.1.10:3000/api/client/health',
      '',
    ]) {
      expect(isConfiguredBackendRequest(url, backend)).toBe(false);
    }
    expect(isConfiguredBackendRequest('https://server.example:3000/api', '')).toBe(false);
  });
});
