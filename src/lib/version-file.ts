/**
 * Lecture unique de /VERSION.json (identité client, badge, update-checker).
 * Plusieurs îlots le demandaient chacun de leur côté à chaque page.
 */

export interface VersionFile {
  client?: { version?: string; build?: number; gitSha?: string; builtAt?: string; channel?: string };
  server?: { version?: string; build?: number };
  version?: string;
  VERSION?: string;
}

let inflight: Promise<VersionFile | null> | null = null;
let cached: VersionFile | null = null;

function versionUrl(): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'file:') return './VERSION.json';
  return '/VERSION.json';
}

export function peekVersionFile(): VersionFile | null {
  return cached;
}

export function loadVersionFile(): Promise<VersionFile | null> {
  if (cached) return Promise.resolve(cached);
  if (inflight) return inflight;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  inflight = fetch(versionUrl(), { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      cached = json && typeof json === 'object' ? (json as VersionFile) : null;
      return cached;
    })
    .catch(() => null)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function clientVersionFromFile(file: VersionFile | null): string | null {
  if (!file) return null;
  const v = file.client?.version || file.version || file.VERSION || null;
  return typeof v === 'string' && v ? v : null;
}
