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

  it('écrit window.name puis revient dans l’historique', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    Object.defineProperty(window.history, 'length', { configurable: true, value: 4 });
    sessionStorage.setItem('popcorn_webos_entry_history_len', '3');
    expect(handoffClientAddressToLauncher('http://nas.local:4325')).toBe(true);
    expect(JSON.parse(window.name)).toMatchObject({
      source: WEBOS_HANDOFF_SOURCE,
      clientUrl: 'http://nas.local:4325',
    });
    expect(go).toHaveBeenCalledWith(-2);
    go.mockRestore();
  });

  it('refuse une adresse invalide sans toucher à l’historique', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    window.name = WEBOS_LAUNCHER_WINDOW_NAME;
    expect(handoffClientAddressToLauncher('ftp://nas.local')).toBe(false);
    expect(window.name).toBe(WEBOS_LAUNCHER_WINDOW_NAME);
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });
});
