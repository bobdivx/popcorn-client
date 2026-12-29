import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('lanceur webOS', () => {
  it('garde webos/webos-launcher.html identique à la source Lite', () => {
    const source = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
    const copy = readFileSync(resolve('webos/webos-launcher.html'), 'utf8');
    expect(copy).toBe(source);
  });

  it('charge launcher-default.js avant le script du lanceur', () => {
    const source = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
    const scriptAt = source.indexOf('<script src="launcher-default.js"></script>');
    const mainAt = source.indexOf('<script>\n  (function () {');
    expect(scriptAt).toBeGreaterThan(-1);
    expect(mainAt).toBeGreaterThan(scriptAt);
    expect(readFileSync(resolve('webos-lite/launcher-default.js'), 'utf8')).toContain('window.popcornLauncherDefault = {}');
  });
});
