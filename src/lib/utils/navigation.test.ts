import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceWebosAware } from '../webos/mark-history-replace';
import { redirectTo } from './navigation';

vi.mock('../webos/mark-history-replace', () => ({
  replaceWebosAware: vi.fn(),
  markWebosHistoryReplace: vi.fn(),
}));

describe('redirectTo', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    vi.mocked(replaceWebosAware).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  it('en session Lite, la redirection de démarrage depuis / remplace l’entrée', () => {
    sessionStorage.setItem('popcorn_webos_from_launcher', '1');
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        protocol: 'http:',
        pathname: '/',
        origin: 'http://127.0.0.1:4325',
        href: 'http://127.0.0.1:4325/',
        replace: vi.fn(),
      },
    });

    expect(() => redirectTo('/login')).not.toThrow();
    expect(replaceWebosAware).toHaveBeenCalledWith('http://127.0.0.1:4325/login');
  });

  it('sous file://, la redirection appelle replaceWebosAware', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        protocol: 'file:',
        pathname: '/app/index.html',
        origin: 'file://',
        href: 'file:///app/index.html',
        replace: vi.fn(),
      },
    });
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });

    expect(() => redirectTo('/setup')).not.toThrow();
    vi.advanceTimersByTime(100);
    expect(replaceWebosAware).toHaveBeenCalledWith('./setup.html');
  });
});
