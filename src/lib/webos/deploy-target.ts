/**
 * Normalise le couple « nom d'appareil / IP TV » du formulaire de déploiement webOS.
 *
 * Le serveur attend un alias ares (`lgtv`) et une IPv4 séparée. En pratique :
 * - l'IP est souvent collée dans le premier champ (celui du nom, prérempli `lgtv`) ;
 * - les champs sont parfois inversés ;
 * - l'IP arrive avec un port (`:9922`), un schéma, ou des espaces (clavier TV).
 *
 * Un alias ares accepte les points : une IPv4 y serait enregistrée comme nom d'appareil,
 * puis « Relancer » ciblerait le mauvais alias. On refuse donc une IPv4 comme nom.
 */

const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const ALIAS_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface WebosDeployInput {
  device?: string;
  ip?: string;
  passphrase?: string;
}

export interface WebosDeployTarget {
  device: string;
  ip: string;
  passphrase: string;
  ipValid: boolean;
  deviceValid: boolean;
  /** Les deux champs ont été interprétés dans l'autre sens. */
  swapped: boolean;
  /** L'IP venait du champ nom. */
  ipFromDeviceField: boolean;
}

export function extractWebosIpv4(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '');
  s = s.replace(/\/.*$/, '');
  s = s.replace(/\s+/g, '');
  const hostPort = s.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?$/);
  // Pas de \b : « lgtv192.168.1.50 » (saisie collée) doit quand même livrer l'IP.
  const candidate = hostPort ? hostPort[1] : (s.match(/(\d{1,3}(?:\.\d{1,3}){3})/) || [])[1];
  if (!candidate) return null;
  const parts = candidate.split('.').map((p) => String(Number(p)));
  if (parts.some((p) => p === 'NaN')) return null;
  const ip = parts.join('.');
  return IPV4_RE.test(ip) ? ip : null;
}

export function sanitizeWebosDeviceAlias(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, 64);
  return cleaned;
}

export function normalizeWebosDeployTarget(input: WebosDeployInput): WebosDeployTarget {
  const deviceRaw = String(input.device || '').trim();
  const ipRaw = String(input.ip || '').trim();
  const passphrase = String(input.passphrase || '').trim().replace(/\s+/g, '');

  const deviceAsIp = extractWebosIpv4(deviceRaw);
  const ipAsIp = extractWebosIpv4(ipRaw);
  const ipLooksLikeAlias = !!ipRaw && !ipAsIp && ALIAS_RE.test(sanitizeWebosDeviceAlias(ipRaw));

  let device = deviceRaw;
  let ip = ipAsIp || '';
  let swapped = false;
  let ipFromDeviceField = false;

  if (deviceAsIp && !ipAsIp) {
    ip = deviceAsIp;
    ipFromDeviceField = true;
    device = ipLooksLikeAlias ? ipRaw : 'lgtv';
    swapped = ipLooksLikeAlias;
  } else if (deviceAsIp && ipAsIp) {
    // Les deux champs portent une IP : garder le champ IP, alias par défaut.
    ip = ipAsIp;
    device = 'lgtv';
    ipFromDeviceField = true;
  } else if (!deviceAsIp && ipLooksLikeAlias && !ipAsIp && extractWebosIpv4(deviceRaw)) {
    swapped = true;
  }

  if (extractWebosIpv4(device)) device = 'lgtv';
  device = sanitizeWebosDeviceAlias(device) || 'lgtv';

  return {
    device,
    ip,
    passphrase,
    ipValid: !!ip,
    deviceValid: ALIAS_RE.test(device) && !extractWebosIpv4(device),
    swapped,
    ipFromDeviceField,
  };
}

const STORAGE_KEY = 'popcorn_webos_deploy_target';

export function readStoredWebosDeployTarget(): { device: string; ip: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { device?: string; ip?: string };
    const normalized = normalizeWebosDeployTarget(parsed);
    if (!normalized.device) return null;
    return { device: normalized.device, ip: normalized.ip };
  } catch {
    return null;
  }
}

export function storeWebosDeployTarget(device: string, ip: string): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeWebosDeployTarget({ device, ip });
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ device: normalized.device, ip: normalized.ip }));
  } catch {
    // ignore
  }
}
