/**
 * Routes autorisées en mode démo. Toute autre URL revient à l'accueil démo
 * (/dashboard) au lieu de rester sur « Chargement » ou une page vide.
 */

const DEMO_ALLOWED_PREFIXES = [
  '/demo',
  '/dashboard',
  '/films',
  '/series',
  '/movies',
  '/search',
  '/media',
  '/player',
  '/discover',
  '/disclaimer',
  '/403',
  '/404',
  '/500',
] as const;

export function normalizeDemoPath(pathname: string): string {
  let p = (pathname || '/').split('?')[0].split('#')[0];
  const html = p.match(/\/([^/]+)\.html?$/i);
  if (html) p = html[1].toLowerCase() === 'index' ? '/' : '/' + html[1].toLowerCase();
  p = p.replace(/\/+$/, '') || '/';
  return p;
}

export function isDemoRouteAllowed(pathname: string, search = ''): boolean {
  const p = normalizeDemoPath(pathname);
  if (p === '/' || p === '/index') return true;
  if (p === '/torrents') {
    const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    return !!(q.get('slug') || q.get('id') || q.get('contentId'));
  }
  return DEMO_ALLOWED_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
}

export function demoHomePath(protocol?: string): string {
  return protocol === 'file:' ? './dashboard.html' : '/dashboard';
}
