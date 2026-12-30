/**
 * Routes autorisées en mode démo. Source unique : Layout.astro sérialise
 * DEMO_ROUTE_GUARD pour le script inline (pas de seconde liste).
 *
 * Inclut le parcours démo (accueil, films, séries, fiche, lecture, recherche,
 * paramètres — revue LG) et les écrans qui doivent rester joignables même
 * avec un flag popcorn_demo_mode périmé : setup, login, register, lanceur, sortie.
 */

export const DEMO_ALLOWED_PREFIXES = [
  '/demo',
  '/dashboard',
  '/films',
  '/series',
  '/movies',
  '/search',
  '/media',
  '/player',
  '/discover',
  '/plateformes',
  '/settings',
  '/setup',
  '/login',
  '/register',
  '/webos-launcher',
  '/disclaimer',
  '/403',
  '/404',
  '/500',
] as const;

/** Fiche média : /torrents?slug=… et /torrents/<slug>. La liste nue reste hors démo. */
export const DEMO_DETAIL_PREFIX = '/torrents';

export function normalizeDemoPath(pathname: string): string {
  let p = (pathname || '/').split('?')[0].split('#')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    // garder le chemin brut
  }
  p = p.replace(/\\/g, '/');
  // file:// …/settings/account.html → on retire seulement le suffixe .html du dernier segment
  p = p.replace(/\.html?$/i, '');
  const parts = p.split('/').filter(Boolean);
  if (parts.length && parts[parts.length - 1].toLowerCase() === 'index') parts.pop();
  // Chemins fichier webOS : retrouver le premier segment de route connu.
  const roots = new Set<string>([
    ...DEMO_ALLOWED_PREFIXES.map((x) => x.slice(1)),
    'torrents',
    'platforms',
    'plateformes',
    'downloads',
    'demandes',
  ]);
  const idx = parts.findIndex((part) => roots.has(part.toLowerCase()));
  if (idx >= 0) return '/' + parts.slice(idx).join('/').toLowerCase();
  if (parts.length === 0) return '/';
  return '/' + parts.join('/').toLowerCase();
}

export function isDemoRouteAllowed(pathname: string, search = ''): boolean {
  const p = normalizeDemoPath(pathname);
  if (p === '/' || p === '/index') return true;
  if (p === DEMO_DETAIL_PREFIX) {
    const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    return !!(q.get('slug') || q.get('id') || q.get('contentId') || q.get('tmdbId'));
  }
  if (p.startsWith(DEMO_DETAIL_PREFIX + '/')) {
    const slug = p.slice(DEMO_DETAIL_PREFIX.length + 1);
    return slug.length > 0 && slug !== 'index';
  }
  return DEMO_ALLOWED_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
}

export function demoHomePath(protocol?: string): string {
  return protocol === 'file:' ? './dashboard.html' : '/dashboard';
}

/**
 * Script ES5 injecté dans Layout. Doit rester aligné sur isDemoRouteAllowed.
 * Les préfixes sont injectés depuis ce module pour éviter une seconde liste.
 */
export function demoRouteGuardSource(): string {
  return `function popcornDemoPath(pathname){
  var p=String(pathname||'/').split('?')[0].split('#')[0];
  try{p=decodeURIComponent(p);}catch(e){}
  p=p.replace(/\\\\/g,'/').replace(/\\.html?$/i,'');
  var parts=p.split('/').filter(Boolean);
  if(parts.length&&String(parts[parts.length-1]).toLowerCase()==='index')parts.pop();
  var roots=${JSON.stringify([
    ...DEMO_ALLOWED_PREFIXES.map((x) => x.slice(1)),
    'torrents',
    'platforms',
    'plateformes',
    'downloads',
    'demandes',
  ])};
  var idx=-1;
  for(var i=0;i<parts.length;i++){if(roots.indexOf(String(parts[i]).toLowerCase())>=0){idx=i;break;}}
  if(idx>=0)return '/'+parts.slice(idx).join('/').toLowerCase();
  if(!parts.length)return '/';
  return '/'+parts.join('/').toLowerCase();
}
function popcornDemoAllowed(pathname,search){
  var p=popcornDemoPath(pathname);
  if(p==='/'||p==='/index')return true;
  if(p==='/torrents'){
    var q=new URLSearchParams(String(search||'').replace(/^\\?',''));
    return !!(q.get('slug')||q.get('id')||q.get('contentId')||q.get('tmdbId'));
  }
  if(p.indexOf('/torrents/')===0){
    var slug=p.slice('/torrents/'.length);
    return !!slug&&slug!=='index';
  }
  var allowed=${JSON.stringify(DEMO_ALLOWED_PREFIXES)};
  for(var j=0;j<allowed.length;j++){
    var prefix=allowed[j];
    if(p===prefix||p.indexOf(prefix+'/')===0)return true;
  }
  return false;
}`;
}
