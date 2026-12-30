import { expect, test } from '@playwright/test';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = resolve('dist');
const launcherHtml = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
const HOSTED_HOST = 'client-popcornn.jeser.app';
const WEBOS_UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36 WebAppManager';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

function sendFile(res: ServerResponse, file: string, status = 200) {
  res.writeHead(status, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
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

async function startDist(): Promise<{ port: number; origin: string; close: () => Promise<void> }> {
  if (!existsSync(join(dist, 'index.html'))) {
    throw new Error('dist/index.html absent : lancer npm run build avant ce test');
  }
  const server = createServer(serveDist);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    origin: `http://${HOSTED_HOST}:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function launcherFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'popcorn-launcher-demo-'));
  writeFileSync(join(dir, 'webos-launcher.html'), launcherHtml);
  writeFileSync(join(dir, 'launcher-default.js'), 'window.popcornLauncherDefault = {};');
  return pathToFileURL(join(dir, 'webos-launcher.html')).href;
}

async function focusedInfo(page: import('@playwright/test').Page): Promise<{ tag: string; text: string; href: string; demoExit: boolean }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const tag = (el?.tagName || '').toLowerCase();
    const text = (el && el !== document.body && el !== document.documentElement
      ? (el.innerText || el.textContent || el.getAttribute('aria-label') || '')
      : ''
    ).replace(/\s+/g, ' ').trim();
    return {
      tag,
      text,
      href: el?.getAttribute('href') || '',
      demoExit: el?.hasAttribute('data-demo-exit') === true,
    };
  });
}

async function moveUntil(
  page: import('@playwright/test').Page,
  match: (info: { tag: string; text: string; href: string; demoExit: boolean }) => boolean,
  keys: Array<'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft'> = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'],
) {
  for (let i = 0; i < 48; i++) {
    const info = await focusedInfo(page);
    if (match(info)) return info;
    await page.keyboard.press(keys[i % keys.length]);
    await page.waitForTimeout(90);
  }
  throw new Error(`Focus introuvable (dernier: ${JSON.stringify(await focusedInfo(page))})`);
}

test.use({
  viewport: { width: 1920, height: 1080 },
  userAgent: WEBOS_UA,
  launchOptions: {
    args: [`--host-resolver-rules=MAP ${HOSTED_HOST} 127.0.0.1`],
  },
});

test('LG Lite 1920x1080 : flèches, Entrée et Retour jusqu’à la démo puis le lanceur', async ({ page }) => {
  test.setTimeout(120000);
  const client = await startDist();
  try {
    await page.addInitScript((url) => {
      localStorage.setItem('webos_launcher_choice_done', '1');
      localStorage.setItem('webos_local_client_url', url);
      localStorage.setItem('popcorn_intro_skipped', '1');
    }, client.origin);

    await page.goto(launcherFile());
    await page.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 25000 });
    await page.waitForFunction(() => {
      const path = location.pathname.replace(/\/$/, '') || '/';
      return path !== '/';
    }, null, { timeout: 25000 });

    const landing = new URL(page.url()).pathname;
    expect(landing === '/setup' || landing.startsWith('/setup') || landing === '/login' || landing.startsWith('/login')).toBe(true);

    const demo = page.locator('[data-hosted-demo-entry] a');
    await expect(demo).toBeVisible({ timeout: 20000 });
    const box = await demo.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.y + box!.height).toBeLessThanOrEqual(1080);
    expect(box!.y).toBeGreaterThanOrEqual(0);

    if (landing.startsWith('/setup')) {
      await expect(page.getByText('Indexers', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Téléchargement', { exact: true })).toHaveCount(0);
    }

    await moveUntil(page, (info) => info.href === '/demo' || /essayer le mode démo|try demo mode/i.test(info.text));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => localStorage.getItem('popcorn_demo_mode') === '1', null, { timeout: 25000 });
    await page.waitForURL((url) => /\/dashboard\/?$/.test(url.pathname) || url.pathname.startsWith('/demo'), { timeout: 25000 });

    await expect(page.locator('[data-demo-exit]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-demo-exit-bar]')).toBeHidden();
    const exitBox = await page.locator('[data-demo-exit]').boundingBox();
    expect(exitBox).toBeTruthy();
    expect(exitBox!.height).toBeLessThan(80);

    for (let i = 0; i < 8; i++) {
      const info = await focusedInfo(page);
      if (info.demoExit || /quitter le mode démo|exit demo mode/i.test(info.text)) break;
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(90);
    }
    await moveUntil(
      page,
      (info) => info.demoExit || /quitter le mode démo|exit demo mode/i.test(info.text),
      ['ArrowRight'],
    );
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => localStorage.getItem('popcorn_demo_mode') !== '1', null, { timeout: 20000 });

    await page.waitForFunction(() => {
      const path = location.pathname.replace(/\/$/, '') || '/';
      const landing = path === '/setup' || path.startsWith('/setup') || path === '/login' || path.startsWith('/login');
      const first = (window as unknown as { __popcornWebosFirstEntry?: () => boolean }).__popcornWebosFirstEntry;
      return landing && typeof first === 'function' && first();
    }, null, { timeout: 20000 });
    expect(page.url()).not.toMatch(/\/dashboard/);

    await page.keyboard.press('Escape');
    await page.waitForSelector('#panel.open', { timeout: 15000 });
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('démo : paramètres, fiche, recherche, Retour, puis sortie même avec flag périmé', async ({ page }) => {
  test.setTimeout(120000);
  const client = await startDist();
  try {
    await page.addInitScript(() => {
      localStorage.setItem('popcorn_intro_skipped', '1');
      if (sessionStorage.getItem('popcorn_demo_test_seeded') !== '1') {
        localStorage.setItem('popcorn_demo_mode', '1');
        sessionStorage.setItem('popcorn_demo_test_seeded', '1');
      }
    });

    await page.goto(`${client.origin}/settings/`);
    await page.waitForFunction(() => /\/settings\/?$/.test(location.pathname), null, { timeout: 20000 });
    expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/settings');

    await page.goto(`${client.origin}/dashboard/`);
    await expect(page.getByText(/BIG BUCK BUNNY/i).first()).toBeVisible({ timeout: 20000 });

    await page.goto(`${client.origin}/films/`);
    await page.waitForFunction(() => /\/films\/?$/.test(location.pathname), null, { timeout: 15000 });

    await page.goto(`${client.origin}/torrents/?slug=big-buck-bunny`);
    await page.waitForFunction(() => location.pathname.indexOf('/torrents') === 0, null, { timeout: 15000 });
    await expect(page.getByText(/BIG BUCK BUNNY|Big Buck Bunny/i).first()).toBeVisible({ timeout: 20000 });

    await page.goto(`${client.origin}/search/`);
    await page.waitForFunction(() => /\/search\/?$/.test(location.pathname), null, { timeout: 15000 });

    await page.goBack();
    await page.waitForTimeout(400);
    expect(page.url()).toContain(client.origin);

    await page.goto(`${client.origin}/login/`);
    await page.waitForFunction(() => /\/login\/?$/.test(location.pathname), null, { timeout: 15000 });

    await page.goto(`${client.origin}/setup/`);
    await page.waitForFunction(() => /\/setup\/?$/.test(location.pathname), null, { timeout: 15000 });

    await page.goto(`${client.origin}/dashboard/?exitDemo=1`);
    await page.waitForFunction(() => localStorage.getItem('popcorn_demo_mode') !== '1', null, { timeout: 15000 });
  } finally {
    await client.close();
  }
});
