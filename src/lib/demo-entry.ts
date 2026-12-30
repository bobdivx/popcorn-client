/**
 * Entrée visible du mode démonstration (sans compte).
 *
 * Uniquement sur le client hébergé officiel, hors versions store.
 * Les installations auto-hébergées, Play et Microsoft Store n'affichent pas l'entrée.
 */

import { isCloudClientHost } from './domains';
import { IS_STORE_BUILD } from './distribution';

export function shouldShowHostedDemoEntry(
  hostname: string | null | undefined,
  storeBuild: boolean = IS_STORE_BUILD,
): boolean {
  if (storeBuild) return false;
  return isCloudClientHost(hostname);
}

export function shouldShowHostedDemoEntryNow(): boolean {
  if (typeof window === 'undefined') return false;
  return shouldShowHostedDemoEntry(window.location.hostname);
}
