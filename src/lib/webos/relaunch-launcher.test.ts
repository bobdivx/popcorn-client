import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WEBOS_HANDOFF_SOURCE,
  WEBOS_LAUNCHER_WINDOW_NAME,
  buildLauncherHandoff,
  handoffClientAddressToLauncher,
} from './relaunch-launcher';

afterEach(() => {
  window.name = '';
  sessionStorage.clear();
});

describe('handoff vers le lanceur', () => {
  it('prépare une charge utile validée, sans jeton', () => {
    expect(buildLauncherHandoff('192.168.1.20')).toEqual({
      source: WEBOS_HANDOFF_SOURCE,
      clientUrl: 'http://192.168.1.20:4325',
      configure: true,
    });
    expect(buildLauncherHandoff('javascript:alert(1)')).toBeNull();
  });

  it('hors iframe, un retour qui reste sur le client est un échec et le handoff est effacé', async () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    window.history.replaceState({ popcornWebosIdx: 2 }, '', window.location.href);
    await expect(handoffClientAddressToLauncher('http://nas.local:4325')).resolves.toBe(false);
    expect(go).toHaveBeenCalledWith(-2);
    expect(window.name).toBe(WEBOS_LAUNCHER_WINDOW_NAME);
    go.mockRestore();
  });

  it('refuse une adresse invalide sans toucher à l’historique', async () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    window.name = WEBOS_LAUNCHER_WINDOW_NAME;
    await expect(handoffClientAddressToLauncher('ftp://nas.local')).resolves.toBe(false);
    expect(window.name).toBe(WEBOS_LAUNCHER_WINDOW_NAME);
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });
});
