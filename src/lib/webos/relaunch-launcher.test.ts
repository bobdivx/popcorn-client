import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWebOSLiteRuntime, returnToWebOSLauncher, stampWebOSLauncherSession } from './relaunch-launcher';

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('runtime LG Lite', () => {
  it('exige le marqueur du lanceur et un user-agent webOS', () => {
    sessionStorage.setItem('popcorn_webos_from_launcher', '1');
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    expect(isWebOSLiteRuntime()).toBe(false);

    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' });
    expect(isWebOSLiteRuntime()).toBe(true);
  });

  it('enregistre le marqueur présent dans l’URL', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('popcorn_webos_lite', '1');
    window.history.replaceState({}, '', url.pathname + url.search);
    stampWebOSLauncherSession();
    expect(sessionStorage.getItem('popcorn_webos_from_launcher')).toBe('1');
  });

  it('délègue le retour au script d’historique', () => {
    const walk = vi.fn(() => true);
    (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher = walk;
    expect(returnToWebOSLauncher()).toBe(true);
    expect(walk).toHaveBeenCalledTimes(1);
    delete (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher;
  });
});
