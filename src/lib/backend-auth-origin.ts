/**
 * Les identifiants ne doivent être envoyés qu'au serveur actuellement configuré.
 * Comparaison stricte de l'origine (protocole, hôte et port).
 */
export function isConfiguredBackendRequest(
  requestUrl: string,
  configuredBackend: string | null | undefined,
): boolean {
  const configured = (configuredBackend || '').trim();
  if (!configured || !requestUrl) return false;
  try {
    const base =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : undefined;
    const target = new URL(requestUrl, base);
    const expected = new URL(configured, base);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
    if (expected.protocol !== 'http:' && expected.protocol !== 'https:') return false;
    if (target.username || target.password) return false;
    return target.origin === expected.origin;
  } catch {
    return false;
  }
}
