import { describe, expect, it } from 'vitest';
import {
  isTrackerRatioBlockedError,
  isTrackerRatioBlockedPayload,
  pickAlternateEpisodeSource,
  TRACKER_RATIO_BLOCKED_MESSAGE,
} from './trackerRatioFallback';

describe('trackerRatioFallback', () => {
  it('reconnaît le code serveur TRACKER_RATIO_BLOCKED', () => {
    expect(isTrackerRatioBlockedPayload({ code: 'TRACKER_RATIO_BLOCKED', error: 'x' })).toBe(true);
    expect(isTrackerRatioBlockedPayload({ error: 'nope' })).toBe(false);
    expect(isTrackerRatioBlockedError(new Error('TRACKER_RATIO_BLOCKED'))).toBe(true);
  });

  it('expose le message français demandé', () => {
    expect(TRACKER_RATIO_BLOCKED_MESSAGE).toContain('marge de téléchargement');
    expect(TRACKER_RATIO_BLOCKED_MESSAGE).toContain('autre source');
  });

  it('choisit une source d’un autre hash pour le même épisode', () => {
    const a = { id: 'a', infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Show S01E06 C411' };
    const b = { id: 'b', infoHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'Show S01E06 Other' };
    const picked = pickAlternateEpisodeSource([a, b], a.infoHash, (v) => /E06/.test(v.name));
    expect(picked?.id).toBe('b');
  });
});
