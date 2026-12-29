import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tracker = readFileSync(resolve('public/webos-lite-history.js'), 'utf8');
const launcherHtml = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
const png = readFileSync(resolve('public/apple-touch-icon.png'));

type ClientMode = 'redirect' | 'root' | 'missing';

function clientPage(mode: ClientMode): string {
  if (mode === 'missing') return `<!DOCTYPE html><html><body>absent</body></html>`;
  const redirect = mode === 'redirect'
    ? `if (!window.__popcornWebosReturning && (location.pathname === '/' || location.pathname === '/index.html')) location.href = '/login';`
    : '';
  return `<!DOCTYPE html><html><head>
    <script>${tracker}</script>
  </head><body>
    <p id="path"></p>
    <a id="to-settings" href="/settings">settings</a>
    <a id="to-other" href="/other">other</a>
    <a id="to-register" href="/register">register</a>
    <a id="to-disclaimer" href="/disclaimer">disclaimer</a>
    <button id="spa">spa</button>
    <button id="replace-here">replace</button>
    <button id="return">return</button>
    <button id="tv-back">back</button>
    <script>
      document.getElementById('path').textContent = location.pathname + location.search;
      ${redirect}
      document.getElementById('spa').onclick = function () {
        history.pushState({ spa: true }, '', '/spa');
        document.getElementById('path').textContent = location.pathname;
      };
      document.getElementById('replace-here').onclick = function () {
        if (window.__popcornMarkHistoryReplace) window.__popcornMarkHistoryReplace();
        location.replace('/replaced');
      };
      document.getElementById('return').onclick = function () {
        window.__popcornReturnToLauncher();
      };
      document.getElementById('tv-back').onclick = function () {
        if (window.__popcornWebosFirstEntry && window.__popcornWebosFirstEntry()) {
          window.__popcornReturnToLauncher();
          return;
        }
        history.back();
      };
      window.addEventListener('popstate', function () {
        document.getElementById('path').textContent = location.pathname;
      });
    </script>
  </body></html>`;
}

async function startClient(mode: ClientMode = 'redirect'): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = req.url || '/';
    if (url.indexOf('/apple-touch-icon.png') === 0 || url.indexOf('/popcorn_logo.png') === 0 || url.indexOf('/favicon.svg') === 0) {
      if (mode === 'missing') {
        res.writeHead(404);
        res.end('no');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(clientPage(mode));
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

async function waitForClient(page: import('@playwright/test').Page, path: string) {
  await expect(page.locator('#path')).toHaveText(path, { timeout: 15000 });
  expect(page.url().startsWith('http://127.0.0.1:')).toBe(true);
  expect(page.url()).not.toContain('popcorn_webos_lite');
  expect(page.url()).not.toContain('popcorn_webos_idx');
}

test('un démarrage neuf ouvre le client en plein écran', async ({ page }) => {
  const client = await startClient('root');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/');
    expect(page.url().startsWith('file:')).toBe(false);
  } finally {
    await client.close();
  }
});

test('utilisateur déconnecté : / redirige vers /login puis le retour ramène au lanceur', async ({ page }) => {
  const client = await startClient('redirect');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/login');
    await page.locator('#return').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#btn-open')).toBeVisible();
    await expect(page.locator('#btn-quit')).toBeVisible();
    await expect(page.locator('#client-url')).toBeVisible();
  } finally {
    await client.close();
  }
});

test('navigations plein écran et SPA, puis avant/arrière, puis retour au lanceur', async ({ page }) => {
  const client = await startClient('redirect');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/login');
    await page.locator('#to-settings').click();
    await waitForClient(page, '/settings');
    await page.locator('#to-other').click();
    await waitForClient(page, '/other');
    await page.locator('#spa').click();
    await expect(page.locator('#path')).toHaveText('/spa');
    await page.goBack();
    await expect(page.locator('#path')).toHaveText('/other');
    await page.goForward();
    await expect(page.locator('#path')).toHaveText('/spa');
    await page.goBack();
    await expect(page.locator('#path')).toHaveText('/other');
    await page.locator('#return').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1200);
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#panel')).toHaveClass(/open/);
  } finally {
    await client.close();
  }
});

test('Retour à la racine affiche le panneau et ne rouvre pas le client', async ({ page }) => {
  const client = await startClient('root');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/');
    await page.locator('#tv-back').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1500);
    expect(page.url().startsWith('file:')).toBe(true);
    await expect(page.locator('#btn-quit')).toBeVisible();
    await expect(page.locator('#panel')).toHaveClass(/open/);
  } finally {
    await client.close();
  }
});

test('Retour plus loin dans l’app reste dans le client', async ({ page }) => {
  const client = await startClient('root');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/');
    await page.locator('#to-settings').click();
    await waitForClient(page, '/settings');
    await page.locator('#tv-back').click();
    await waitForClient(page, '/');
    expect(page.url().startsWith('http://127.0.0.1:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('la préconfiguration launcher-default.js est proposée tant que l’utilisateur n’a pas choisi', async ({ page }) => {
  const client = await startClient('root');
  try {
    await page.goto(launcherFile(`window.popcornLauncherDefault = {"clientUrl":"${client.origin}"};`));
    await page.waitForSelector('#panel.open');
    await expect(page.locator('#client-url')).toHaveValue(client.origin);
    await expect(page.locator('#status')).toContainText('proposée par le serveur');
  } finally {
    await client.close();
  }
});

test('Ouvrir sans enregistrer conserve l’adresse injectée au lancement suivant', async ({ page, context }) => {
  const client = await startClient('root');
  try {
    const launcher = launcherFile(`window.popcornLauncherDefault = {"clientUrl":"${client.origin}"};`);
    await page.goto(launcher);
    await page.waitForSelector('#panel.open');
    await expect(page.locator('#client-url')).toHaveValue(client.origin);
    await page.locator('#btn-open').click();
    await page.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 15000 });

    const relaunch = await context.newPage();
    await relaunch.goto(launcher);
    await relaunch.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 15000 });
    expect(relaunch.url().startsWith(client.origin)).toBe(true);
    await relaunch.close();
  } finally {
    await client.close();
  }
});

test('une installation déjà utilisée sans adresse enregistrée reprend l’adresse injectée', async ({ page }) => {
  const client = await startClient('root');
  try {
    await page.addInitScript(() => {
      localStorage.setItem('webos_launcher_choice_done', '1');
      localStorage.removeItem('webos_local_client_url');
    });
    await page.goto(launcherFile(`window.popcornLauncherDefault = {"clientUrl":"${client.origin}"};`));
    await page.waitForURL((url) => url.href.startsWith(client.origin), { timeout: 15000 });
    expect(page.url().startsWith(client.origin)).toBe(true);
  } finally {
    await client.close();
  }
});

test('après un retour, rouvrir le client ne renvoie pas au lanceur', async ({ page }) => {
  const client = await startClient('root');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/');
    await page.locator('#return').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    await page.locator('#btn-open').click();
    await waitForClient(page, '/');
    await page.waitForTimeout(1200);
    expect(page.url().startsWith('http://127.0.0.1:')).toBe(true);
    await page.locator('#return').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('après Retour puis location.replace, le saut ne dépasse pas le lanceur', async ({ page }) => {
  const client = await startClient('root');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/');
    await page.locator('#to-settings').click();
    await waitForClient(page, '/settings');
    await page.locator('#to-other').click();
    await waitForClient(page, '/other');
    await page.goBack();
    await waitForClient(page, '/settings');
    await page.locator('#replace-here').click();
    await waitForClient(page, '/replaced');
    await page.locator('#return').click();
    await page.waitForSelector('#panel.open', { timeout: 10000 });
    expect(page.url().startsWith('file:')).toBe(true);
    await page.waitForTimeout(1000);
    expect(page.url().startsWith('file:')).toBe(true);
  } finally {
    await client.close();
  }
});

test('après Retour puis une nouvelle page, Retour revient à la page précédente', async ({ page }) => {
  const client = await startClient('redirect');
  try {
    await openConfiguredLauncher(page, client.origin);
    await waitForClient(page, '/login');
    await page.locator('#to-register').click();
    await waitForClient(page, '/register');
    await page.goBack();
    await waitForClient(page, '/login');
    await page.locator('#to-disclaimer').click();
    await waitForClient(page, '/disclaimer');
    await page.locator('#tv-back').click();
    await waitForClient(page, '/login');
    expect(page.url().startsWith('http://127.0.0.1:')).toBe(true);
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
