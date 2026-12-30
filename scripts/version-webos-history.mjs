/**
 * Copie public/webos-lite-history.js vers un nom versionné par hash de contenu.
 * Les pages construites pointent vers ce fichier ; le chemin sans hash reste servi sans cache.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'public', 'webos-lite-history.js');
const body = readFileSync(source);
const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
const fileName = `webos-lite-history.${hash}.js`;
copyFileSync(source, join(root, 'public', fileName));

const generated = join(root, 'src', 'lib', 'webos', 'history-script-src.ts');
mkdirSync(dirname(generated), { recursive: true });
writeFileSync(
  generated,
  `/** Généré par scripts/version-webos-history.mjs — ne pas modifier. */\nexport const WEBOS_HISTORY_SCRIPT_SRC = '/${fileName}';\n`,
);

console.log(`[webos-history] ${fileName}`);
