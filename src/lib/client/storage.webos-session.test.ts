import { afterEach, describe, expect, it } from 'vitest';
import { clearSessionStoragePreservingWebos, clearStorageAndCookiesForSetup } from './storage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('session LG Lite', () => {
  it('conserve les clés popcorn_webos_* quand le wizard vide le stockage', () => {
    sessionStorage.setItem('popcorn_webos_from_launcher', '1');
    sessionStorage.setItem('popcorn_webos_launcher_index', '1');
    sessionStorage.setItem('popcorn_other', 'drop');
    clearStorageAndCookiesForSetup();
    expect(sessionStorage.getItem('popcorn_webos_from_launcher')).toBe('1');
    expect(sessionStorage.getItem('popcorn_webos_launcher_index')).toBe('1');
    expect(sessionStorage.getItem('popcorn_other')).toBeNull();
  });

  it('clearSessionStoragePreservingWebos retire les autres clés', () => {
    sessionStorage.setItem('popcorn_webos_history_index', '2');
    sessionStorage.setItem('tmp', 'x');
    clearSessionStoragePreservingWebos();
    expect(sessionStorage.getItem('popcorn_webos_history_index')).toBe('2');
    expect(sessionStorage.getItem('tmp')).toBeNull();
  });
});
