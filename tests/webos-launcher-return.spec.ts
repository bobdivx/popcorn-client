import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function startServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const launcher = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
  const client = `<!DOCTYPE html><html><body>
    <p id="client">client</p>
    <button id="back">back</button>
    <script>
      document.getElementById('back').onclick = function () {
        window.name = JSON.stringify({
          source: 'popcorn-webos-client',
          clientUrl: 'http://192.168.1.20:4325',
          configure: true
        });
        history.back();
      };
    </script>
  </body></html>`;

  const server = createServer((req, res) => {
    if (req.url && req.url.indexOf('/client') === 0) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(client);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(launcher);
  });

  return new Promise((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolvePromise({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

test('le client distant revient au lanceur et lui remet l’adresse', async ({ page }) => {
  const server = await startServer();
  try {
    await page.goto(`${server.url}/?configure=1`);
    await page.waitForSelector('#panel.open');
    await page.evaluate((clientUrl) => {
      window.name = 'popcorn-webos-launcher';
      window.location.assign(clientUrl);
    }, `${server.url}/client`);
    await page.waitForSelector('#client');
    await page.click('#back');
    await page.waitForSelector('#panel.open');
    await expect(page.locator('#current-url')).toContainText('http://192.168.1.20:4325');
    await expect(page.locator('#status')).toContainText('Adresse mise à jour');
  } finally {
    await server.close();
  }
});

test('une sonde annulée ne navigue plus après coup', async ({ page }) => {
  const launcher = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
  const hang = createServer(() => {
    /* Ne répond jamais : la sonde reste en cours. */
  });
  await new Promise<void>((resolvePromise) => hang.listen(0, '127.0.0.1', () => resolvePromise()));
  const hangPort = (hang.address() as { port: number }).port;
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(launcher);
  });
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', () => resolvePromise()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    await page.addInitScript((clientUrl) => {
      localStorage.setItem('webos_launcher_choice_done', '1');
      localStorage.setItem('webos_local_client_url', clientUrl);
    }, `http://127.0.0.1:${hangPort}`);
    await page.goto(`${base}/`);
    await page.waitForSelector('#splash', { state: 'visible' });
    await page.keyboard.press('Enter');
    await page.waitForSelector('#panel.open');
    await page.waitForTimeout(5500);
    await expect(page.locator('#panel')).toHaveClass(/open/);
    expect(page.url().startsWith(base)).toBe(true);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    hang.close();
  }
});
