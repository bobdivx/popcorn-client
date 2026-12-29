import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tracker = readFileSync(resolve('public/webos-lite-history.js'), 'utf8');
const launcherHtml = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
const png = readFileSync(resolve('public/apple-touch-icon.png'));

function clientPage(kind: 'app' | 'missing'): string {
  if (kind === 'missing') return `<!DOCTYPE html><html><body>absent</body></html>`;
  return `<!DOCTYPE html><html><head>
    <script>${tracker}</script>
  </head><body>
    <p id="path"></p>
    <a id="to-settings" href="/settings">settings</a>
    <a id="to-other" href="/other">other</a>
    <button id="save">save</button>
    <button id="tv-back">back</button>
    <script>
      document.getElementById('path').textContent = location.pathname;
      if (location.pathname === '/' || location.pathname === '/index.html') {
        location.href = '/login';
      }
      document.getElementById('save').onclick = function () {
        window.__popcornReturnToLauncher(location.origin);
      };
      document.getElementById('tv-back').onclick = function () {
        var path = location.pathname.replace(/\\/$/, '') || '/';
        if (path === '/' || path === '/login') window.__popcornShowLauncher();
        else history.back();
      };
    </script>
  </body></html>`;
}

async function startClient(kind: 'app' | 'missing' = 'app'): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = req.url || '/';
    if (url.indexOf('/apple-touch-icon.png') === 0 || url.indexOf('/popcorn_logo.png') === 0 || url.indexOf('/favicon.svg') === 0) {
      if (kind === 'missing') {
        res.writeHead(404);
        res.end('no');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(clientPage(kind));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const port = (server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function launcherFile(defaultJs = 'window.popcornLauncherDefault = {};'): string {
  const dir = mkdtempSync(join(tmpdir(), 'popcorn-launcher-'));
  const file = join(dir, 'webos-launcher.html');
  writeFileSync(file, launcherHtml);
  writeFileSync(join(dir, 'launcher-default.js'), defaultJs);
  return pathToFileURL(file).href;
}

async function openConfiguredLauncher(page: import('@playwright/test').Page, clientOrigin: string) {
  await page.addInitScript((url) => {
    localStorage.setItem('webos_launcher_choice_done', '1');
    localStorage.setItem('webos_local_client_url', url);
  }, clientOrigin);
  await page.goto(launcherFile());
}

function clientFrame(page: import('@playwright/test').Page) {
  return page.frameLocator('#client-frame');
}

test('utilisateur déconnecté : / redirige vers /login puis l’enregistrement revient au lanceur', async ({ page }) => {
  const client = await startClient('app');
  try {
    await openConfiguredLauncher(page, client.origin);
    await clientFrame(page).locator('#path').waitFor({ timeout: 15000 });
    await expect(clientFrame(page).locator('#path')).toHaveText('/login');
    await clientFrame(page).locator('#save').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#status')).toContainText('Adresse mise à jour');
  } finally {
    await client.close();
  }
});

test('navigation sur plusieurs pages puis enregistrement revient au lanceur', async ({ page }) => {
  const client = await startClient('app');
  try {
    await openConfiguredLauncher(page, client.origin);
    await expect(clientFrame(page).locator('#path')).toHaveText('/login', { timeout: 15000 });
    await clientFrame(page).locator('#to-settings').click();
    await expect(clientFrame(page).locator('#path')).toHaveText('/settings');
    await clientFrame(page).locator('#to-other').click();
    await expect(clientFrame(page).locator('#path')).toHaveText('/other');
    await clientFrame(page).locator('#save').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('après navigation puis Retour, l’enregistrement revient au lanceur', async ({ page }) => {
  const client = await startClient('app');
  try {
    await openConfiguredLauncher(page, client.origin);
    await expect(clientFrame(page).locator('#path')).toHaveText('/login', { timeout: 15000 });
    await clientFrame(page).locator('#to-settings').click();
    await expect(clientFrame(page).locator('#path')).toHaveText('/settings');
    await clientFrame(page).locator('#tv-back').click();
    await expect(clientFrame(page).locator('#path')).toHaveText('/login');
    await clientFrame(page).locator('#save').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('Retour depuis la première page client affiche le lanceur sans rouvrir le client', async ({ page }) => {
  const client = await startClient('app');
  try {
    await openConfiguredLauncher(page, client.origin);
    await expect(clientFrame(page).locator('#path')).toHaveText('/login', { timeout: 15000 });
    await clientFrame(page).locator('#tv-back').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1200);
    await expect(page.locator('#client-frame')).not.toHaveClass(/open/);
    await expect(page.locator('#btn-quit')).toBeVisible();
  } finally {
    await client.close();
  }
});

test('la préconfiguration launcher-default.js est proposée tant que l’utilisateur n’a pas choisi', async ({ page }) => {
  const client = await startClient('app');
  try {
    await page.goto(launcherFile(`window.popcornLauncherDefault = {"clientUrl":"${client.origin}"};`));
    await page.waitForSelector('#panel.open');
    await expect(page.locator('#client-url')).toHaveValue(client.origin);
    await expect(page.locator('#status')).toContainText('proposée par le serveur');
  } finally {
    await client.close();
  }
});

test('un hôte en 404 n’est pas considéré comme un client joignable', async ({ page }) => {
  const client = await startClient('missing');
  try {
    await openConfiguredLauncher(page, client.origin);
    await page.waitForSelector('#panel.open', { timeout: 15000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#status')).toContainText('ne répond pas');
  } finally {
    await client.close();
  }
});

test('le retour au lanceur ne dépend pas de window.name', async ({ page }) => {
  const client = await startClient('app');
  try {
    await openConfiguredLauncher(page, client.origin);
    await expect(clientFrame(page).locator('#path')).toHaveText('/login', { timeout: 15000 });
    await page.evaluate(() => { window.name = ''; });
    await clientFrame(page).locator('#tv-back').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#client-frame')).not.toHaveClass(/open/);
  } finally {
    await client.close();
  }
});
