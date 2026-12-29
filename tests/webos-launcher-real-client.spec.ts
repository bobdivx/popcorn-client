import { expect, test } from '@playwright/test';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = resolve('dist');
const launcherHtml = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendFile(res: ServerResponse, file: string, status = 200) {
  const body = readFileSync(file);
  res.writeHead(status, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(body);
}

function serveDist(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith('/')) pathname += 'index.html';
  const direct = join(dist, pathname);
  if (existsSync(direct) && statSync(direct).isFile()) {
    sendFile(res, direct);
    return;
  }
  const asIndex = join(dist, pathname, 'index.html');
  if (existsSync(asIndex)) {
    sendFile(res, asIndex);
    return;
  }
  const notFound = join(dist, '404.html');
  if (existsSync(notFound)) {
    sendFile(res, notFound, 404);
    return;
  }
  res.writeHead(404);
  res.end('missing');
}

async function startDist(): Promise<{ origin: string; close: () => Promise<void> }> {
  if (!existsSync(join(dist, 'index.html'))) {
    throw new Error('dist/index.html absent : lancer npm run build avant ce test');
  }
  const server = createServer(serveDist);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const port = (server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

async function startSso(clientOrigin: string): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><body>sso<script>location.href=${JSON.stringify(clientOrigin + '/login?sso=1')};</script></body></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const port = (server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function launcherFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'popcorn-launcher-real-'));
  const file = join(dir, 'webos-launcher.html');
  writeFileSync(file, launcherHtml);
  writeFileSync(join(dir, 'launcher-default.js'), 'window.popcornLauncherDefault = {};');
  return pathToFileURL(file).href;
}

async function openClient(page: import('@playwright/test').Page, clientOrigin: string) {
  await page.addInitScript((url) => {
    localStorage.setItem('webos_launcher_choice_done', '1');
    localStorage.setItem('webos_local_client_url', url);
  }, clientOrigin);
  await page.goto(launcherFile());
  await page.waitForURL((url) => url.href.startsWith(clientOrigin), { timeout: 20000 });
  await page.waitForFunction(() => Boolean((window as unknown as { __popcornWebosHistory?: boolean }).__popcornWebosHistory), null, { timeout: 20000 });
  await page.waitForFunction(() => {
    const path = location.pathname.replace(/\/$/, '') || '/';
    return path !== '/';
  }, null, { timeout: 20000 });
  await page.waitForLoadState('domcontentloaded');
}

async function returnToLauncher(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const jump = (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher;
    if (!jump) throw new Error('retour lanceur indisponible');
    jump();
  });
  await page.waitForSelector('#panel.open', { timeout: 12000 });
  expect(page.url().startsWith('file:')).toBe(true);
}

test('client réel : retour, réouverture, puis second retour', async ({ page }) => {
  const client = await startDist();
  try {
    await openClient(page, client.origin);
    await returnToLauncher(page);
    await page.locator('#btn-open').click();
    await page.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 20000 });
    await page.waitForTimeout(1500);
    expect(page.url().startsWith(client.origin)).toBe(true);
    await returnToLauncher(page);
  } finally {
    await client.close();
  }
});

test('client réel : le wizard /setup conserve la session du lanceur', async ({ page }) => {
  const client = await startDist();
  try {
    await openClient(page, client.origin);
    await page.goto(client.origin + '/setup');
    await page.waitForFunction(() => sessionStorage.getItem('popcorn_webos_from_launcher') === '1', null, { timeout: 15000 });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => sessionStorage.getItem('popcorn_webos_from_launcher'))).toBe('1');
    expect(await page.evaluate(() => sessionStorage.getItem('popcorn_webos_launcher_index'))).not.toBeNull();
    await returnToLauncher(page);
  } finally {
    await client.close();
  }
});

test('client réel : une page 404 dans l’historique ne bloque pas le retour', async ({ page }) => {
  const client = await startDist();
  try {
    await openClient(page, client.origin);
    await page.goto(client.origin + '/page-absente-webos');
    await page.waitForFunction(() => Boolean((window as unknown as { __popcornWebosHistory?: boolean }).__popcornWebosHistory), null, { timeout: 15000 });
    expect(page.url()).toContain('/page-absente-webos');
    await returnToLauncher(page);
  } finally {
    await client.close();
  }
});

test('client réel : Retour sur la page d’arrivée revient au lanceur sans boucler', async ({ page }) => {
  const client = await startDist();
  try {
    await openClient(page, client.origin);
    const landing = new URL(page.url()).pathname;
    expect(landing === '/login' || landing === '/setup' || landing.startsWith('/login') || landing.startsWith('/setup')).toBe(true);
    const isRoot = await page.evaluate(() => {
      const first = (window as unknown as { __popcornWebosFirstEntry?: () => boolean }).__popcornWebosFirstEntry;
      return Boolean(first && first());
    });
    expect(isRoot).toBe(true);
    await page.evaluate(() => {
      const first = (window as unknown as { __popcornWebosFirstEntry?: () => boolean }).__popcornWebosFirstEntry;
      const jump = (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher;
      if (first && first() && jump) jump();
      else history.back();
    });
    await page.waitForSelector('#panel.open', { timeout: 12000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1200);
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('client réel : un retour immédiat au démarrage ne revient pas sur /login', async ({ page }) => {
  const client = await startDist();
  try {
    await page.addInitScript((url) => {
      localStorage.setItem('webos_launcher_choice_done', '1');
      localStorage.setItem('webos_local_client_url', url);
    }, client.origin);
    await page.goto(launcherFile());
    await page.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 20000 });
    await page.waitForFunction(() => Boolean((window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher), null, { timeout: 20000 });
    await page.evaluate(() => {
      (window as unknown as { __popcornReturnToLauncher: () => boolean }).__popcornReturnToLauncher();
    });
    await page.waitForSelector('#panel.open', { timeout: 12000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1500);
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#panel')).toHaveClass(/open/);
  } finally {
    await client.close();
  }
});

test('client réel : un aller-retour SSO vers une autre origine revient au lanceur', async ({ page }) => {
  const client = await startDist();
  const sso = await startSso(client.origin);
  try {
    await openClient(page, client.origin);
    await page.goto(sso.origin + '/authorize');
    await page.waitForURL((url) => url.href.startsWith(client.origin) && url.search.includes('sso=1'), { timeout: 15000 });
    await page.waitForFunction(() => Boolean((window as unknown as { __popcornWebosHistory?: boolean }).__popcornWebosHistory), null, { timeout: 15000 });
    await returnToLauncher(page);
  } finally {
    await sso.close();
    await client.close();
  }
});
