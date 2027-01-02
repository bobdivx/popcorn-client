import { describe, expect, it } from 'vitest';
import { readableDownloadError } from './readableDownloadError';

describe('readableDownloadError', () => {
  it('remplace Failed to fetch par un message français', () => {
    expect(readableDownloadError(new TypeError('Failed to fetch'))).toMatch(/Impossible de démarrer/);
  });
  it('garde un message serveur déjà lisible', () => {
    expect(readableDownloadError(new Error('Épisode introuvable dans ce pack.'))).toBe('Épisode introuvable dans ce pack.');
  });
});
