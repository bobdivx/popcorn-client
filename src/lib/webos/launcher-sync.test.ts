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

  it('sert le script d’historique sans cache sur le chemin non versionné', () => {
    const nginx = readFileSync(resolve('docker/nginx.conf'), 'utf8');
    const exact = nginx.indexOf('location = /webos-lite-history.js');
    const assets = nginx.indexOf('location ~* \\.(js|css');
    expect(exact).toBeGreaterThan(-1);
    expect(assets).toBeGreaterThan(exact);
    expect(nginx.slice(exact, assets)).toContain('no-store, no-cache, must-revalidate');
    expect(nginx).toContain('try_files $uri $uri/index.html $uri.html /index.html');
    expect(nginx).toMatch(/location \/ \{[\s\S]*Cache-Control "no-cache"/);
    const vercel = readFileSync(resolve('vercel.json'), 'utf8');
    expect(vercel).toContain('/webos-lite-history.js');
    expect(vercel).toContain('no-store, no-cache, must-revalidate');
  });

  it('garde le repli meta refresh des anciennes redirections', () => {
    const page = readFileSync(resolve('src/pages/settings/ratio.astro'), 'utf8');
    expect(page).toContain('http-equiv="refresh"');
    expect(page).toContain('try {');
    expect(page).toContain('sessionStorage.getItem');
  });
});
