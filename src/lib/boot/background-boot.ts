/** Décisions du contrôle de démarrage en arrière-plan. */
export function shouldForceLogin(me: { success: boolean; error?: string }): boolean {
  if (me.success) return false;
  const err = (me.error || '').toLowerCase();
  if (err.includes('network') || err.includes('timeout') || err.includes('connection')) return false;
  return err.includes('unauthorized') || err.includes('forbidden');
}

export function shouldRetryUnreachable(attempt: number, maxAttempts = 10): boolean {
  return attempt < maxAttempts;
}
