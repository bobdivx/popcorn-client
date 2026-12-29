import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAndroidTV, isHisenseVidaaTV, isTVPlatform } from './device-detection';

const WINDOWS_WEBVIEW2_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0';
const ANDROID_TV_WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2 Build/STT1.211025.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Safari/537.36';

function setUA(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
}

describe('device-detection — app Tauri 2 sans __TAURI_METADATA__', () => {
  beforeEach(() => {
    (window as any).__TAURI_INTERNALS__ = {};
    delete (window as any).__TAURI_METADATA__;
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-tv-viewport');
  });
  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    sessionStorage.clear();
  });

  it("l'app PC Windows en grand écran n'est pas une TV", () => {
    setUA(WINDOWS_WEBVIEW2_UA);
    setViewport(2560, 1369);
    expect(isAndroidTV()).toBe(false);
    expect(isTVPlatform()).toBe(false);
  });

  it("l'app Android en résolution TV reste détectée comme TV", () => {
    setUA(ANDROID_TV_WEBVIEW_UA);
    setViewport(1920, 1080);
    expect(isAndroidTV()).toBe(true);
  });
});

/**
 * User-agents ci-dessous : EXEMPLES représentatifs (pas des captures d'un appareil du labo).
 * Sources publiques : navigateurs VIDAA / Hisense (Odin, Model/VIDAA-*, VIDAA/x).
 */
const EXAMPLE_UA_VIDAA_HISENSE =
  'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.5563.146 Odin/111.5563.5.1 Safari/537.36 Model/VIDAA-MTK9618 VIDAA/9.0(Hisense;SmartTV;85E75LEVS;MTK9618/V0000.09.09O.P0930;UHD;85E75LE;)';
const EXAMPLE_UA_VIDAA_ONLY =
  'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.5563.146 Odin/111.5563.5.1 Safari/537.36 Model/VIDAA-MT9602 VIDAA/9.0(noblex;SmartTV;43A32ESVI;MTK9602/V0000.09.09R.P1107;FHD;43A3GS;)';
const EXAMPLE_UA_HISENSE_ANDROID =
  'Mozilla/5.0 (Linux; Android 9; Hisense Smart TV Build/PPR1.180610.011) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/67.0.3396.99 Safari/537.36';
const EXAMPLE_UA_DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const EXAMPLE_UA_WEBOS =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
const EXAMPLE_UA_ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

describe('device-detection — Hisense / VIDAA (exemples d’UA)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-tv-platform');
    document.documentElement.removeAttribute('data-hisense');
    document.documentElement.removeAttribute('data-webos');
    document.documentElement.removeAttribute('data-tv-viewport');
    delete (window as any).Hisense_GetDeviceID;
    delete (window as any).__TAURI_INTERNALS__;
  });
  afterEach(() => {
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-hisense');
    delete (window as any).Hisense_GetDeviceID;
  });

  it('exemple UA VIDAA Hisense → TV Hisense', () => {
    setUA(EXAMPLE_UA_VIDAA_HISENSE);
    setViewport(1920, 1080);
    expect(isHisenseVidaaTV()).toBe(true);
    expect(isTVPlatform()).toBe(true);
  });

  it('exemple UA VIDAA sans marque Hisense → TV quand même', () => {
    setUA(EXAMPLE_UA_VIDAA_ONLY);
    expect(isHisenseVidaaTV()).toBe(true);
    expect(isTVPlatform()).toBe(true);
  });

  it('exemple UA Android Hisense → TV Hisense', () => {
    setUA(EXAMPLE_UA_HISENSE_ANDROID);
    setViewport(1920, 1080);
    expect(isHisenseVidaaTV()).toBe(true);
    expect(isTVPlatform()).toBe(true);
  });

  it('API window.Hisense_* sans jeton UA → TV Hisense', () => {
    setUA(EXAMPLE_UA_DESKTOP_CHROME);
    (window as any).Hisense_GetDeviceID = () => 'example-device';
    expect(isHisenseVidaaTV()).toBe(true);
    expect(isTVPlatform()).toBe(true);
  });

  it('exemple UA desktop Chrome : pas une TV Hisense', () => {
    setUA(EXAMPLE_UA_DESKTOP_CHROME);
    setViewport(1366, 768);
    expect(isHisenseVidaaTV()).toBe(false);
    expect(isTVPlatform()).toBe(false);
  });

  it('exemple UA webOS : TV, mais pas Hisense', () => {
    setUA(EXAMPLE_UA_WEBOS);
    expect(isHisenseVidaaTV()).toBe(false);
    expect(isTVPlatform()).toBe(true);
  });

  it('exemple UA téléphone Android : pas Hisense', () => {
    setUA(EXAMPLE_UA_ANDROID_PHONE);
    setViewport(412, 915);
    expect(isHisenseVidaaTV()).toBe(false);
  });
});

