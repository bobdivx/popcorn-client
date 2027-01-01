import { describe, it, expect } from 'vitest';
import { resolveDisplayMediaTime } from './resolveDisplayMediaTime';

describe('resolveDisplayMediaTime', () => {
  it('pendant le chargement d’un seek : affiche la cible', () => {
    expect(
      resolveDisplayMediaTime({
        mediaCurrentTime: 2,
        pendingSeekSeconds: 1800,
        isLoading: true,
      }),
    ).toBe(1800);
  });

  it('corrige currentTime relatif après un seek absolu', () => {
    expect(
      resolveDisplayMediaTime({
        mediaCurrentTime: 12,
        lastSeekTargetSeconds: 1800,
        seekableStart: 0,
        isLoading: false,
      }),
    ).toBe(1812);
  });

  it('suit le média une fois aligné sur la cible', () => {
    expect(
      resolveDisplayMediaTime({
        mediaCurrentTime: 1801.5,
        lastSeekTargetSeconds: 1800,
        seekableStart: 0,
        isLoading: false,
      }),
    ).toBe(1801.5);
  });

  it('suit le média sur une image clé juste avant la cible', () => {
    expect(
      resolveDisplayMediaTime({
        mediaCurrentTime: 1790,
        lastSeekTargetSeconds: 1800,
        isLoading: false,
      }),
    ).toBe(1790);
  });

  it('sans seek : renvoie currentTime', () => {
    expect(resolveDisplayMediaTime({ mediaCurrentTime: 90 })).toBe(90);
  });
});
