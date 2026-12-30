import { useState, useEffect, useRef } from 'preact/hooks';
import { useI18n } from '../../lib/i18n/useI18n';
import { isTauri } from '../../lib/utils/tauri';
import { getBackendUrl, getMyBackendUrl, hasBackendUrl } from '../../lib/backend-config';
import { getBackendConnectionStore, subscribeBackendConnectionStore, setBackendConnectionDegraded, setBackendConnectionOnline, setBackendConnectionOffline } from '../../lib/backend-connection-store';
import { serverApi } from '../../lib/client/server-api';
import { checkDockerUpdates, type DockerUpdateCheckResult } from '../../lib/services/docker-update-checker';
import { resetGpuCapability } from '../../lib/gpu-capability-store';

/** True si l'URL backend courante est celle d'un ami (pas « mon serveur »). Ne pas health-check ni afficher d'erreur dans ce cas. */
function isFriendBackend(): boolean {
  const myUrl = getMyBackendUrl();
  const current = getBackendUrl();
  if (!myUrl || !current) return false;
  return current.trim().replace(/\/$/, '') !== myUrl.trim().replace(/\/$/, '');
}

type BackendStatus = 'ok' | 'error' | 'checking' | 'unknown';

// Contrôles (démarrer/arrêter/redémarrer) uniquement sur desktop : builds qui embarquent client + serveur.
// Pas sur Android ni web : le serveur est en Docker ou distant, on ne peut pas le lancer depuis l’app.
// (Une API côté serveur ou une intégration Docker pourrait permettre un contrôle à distance plus tard.)
const DESKTOP_PLATFORMS = ['win32', 'linux', 'darwin'];

type BackendStatusBadgeProps = {
  /** headless : surveillance santé seule (store « Hors ligne », GPU), aucun rendu. */
  variant?: 'standalone' | 'avatar' | 'inline' | 'quiet' | 'headless';
  accountHref?: string;
  accountLabel?: string;
  children?: preact.ComponentChildren;
  menuAlign?: 'left' | 'right';
};

export default function BackendStatusBadge({
  variant = 'standalone',
  accountHref,
  accountLabel,
  children,
  menuAlign = 'right',
}: BackendStatusBadgeProps) {
  const { t } = useI18n();
  const [showBadge, setShowBadge] = useState(true);
  const [canControlServer, setCanControlServer] = useState(false);
  const [status, setStatus] = useState<BackendStatus>('checking');
  const [backendVersion, setBackendVersion] = useState<string | null>(null);
  const [clientVersion, setClientVersion] = useState<string | null>(null);
  const [updateCheck, setUpdateCheck] = useState<DockerUpdateCheckResult | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState<'start' | 'stop' | 'restart' | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const offlineConfirmTimerRef = useRef<number | null>(null);
  const healthInFlightRef = useRef(false);

  // Charger la version client depuis VERSION.json (public/)
  useEffect(() => {
    let cancelled = false;
    import('../../lib/version-file')
      .then(({ loadVersionFile, clientVersionFromFile }) => loadVersionFile().then((data) => {
        const v = clientVersionFromFile(data);
        if (!cancelled && v) setClientVersion(v);
      }))
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Vérifier les mises à jour (Docker) quand le menu s'ouvre
  useEffect(() => {
    if (!menuOpen || !backendVersion || !clientVersion) return;
    let cancelled = false;
    checkDockerUpdates({
      client: { version: clientVersion },
      backend: { version: backendVersion },
    })
      .then((result) => {
        if (!cancelled && (result.clientUpdate || result.serverUpdate)) setUpdateCheck(result);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [menuOpen, backendVersion, clientVersion]);

  // Afficher les boutons Démarrer/Arrêter/Redémarrer seulement sur Windows, Linux, macOS (Tauri desktop).
  // Sur Android / web : pastille informative uniquement (serveur Docker ou distant).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!isTauri()) {
        setCanControlServer(false);
        return;
      }
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const platform = await invoke<string>('get_platform').catch(() => '');
        if (cancelled) return;
        setCanControlServer(DESKTOP_PLATFORMS.includes(platform));
      } catch {
        if (!cancelled) setCanControlServer(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const checkHealth = async (options?: { silent?: boolean }) => {
    if (healthInFlightRef.current) return;
    healthInFlightRef.current = true;
    const silent = options?.silent === true;
    try {
      if (isFriendBackend()) {
        // Backend d'un ami : ne jamais provoquer d'erreur ni de health check (séparation fiable).
        setStatus('unknown');
        setLastError(null);
        setBackendVersion(null);
        resetGpuCapability();
        return;
      }
      const url = getBackendUrl()?.trim().replace(/\/$/, '');
      if (!url || !url.startsWith('http')) {
        setStatus('unknown');
        return;
      }
      if (!silent) {
        setStatus('checking');
      }
      setLastError(null);
      setBackendVersion(null);
      const res = await serverApi.checkServerHealth();
      if (res.success && res.data) {
        const torrentOk = res.data.torrent_client_reachable !== false;
        setStatus(res.data.reachable ? (torrentOk ? 'ok' : 'error') : 'error');
        setBackendVersion(res.data.version ?? null);
        if (res.data.reachable && !torrentOk) {
          const detail =
            (res.data as { torrent_client_error?: string }).torrent_client_error
              ?? t('settingsMenu.overviewCard.serverDegraded');
          setLastError(detail);
          setBackendConnectionDegraded(detail);
        } else if (res.data.reachable) {
          setLastError(null);
          setBackendConnectionOnline();
        } else {
          setBackendConnectionOffline();
        }
      } else {
        setStatus('error');
        setBackendConnectionOffline((res as { message?: string }).message);
      }
    } catch {
      setStatus('error');
      setBackendConnectionOffline();
    } finally {
      healthInFlightRef.current = false;
    }
  };

  useEffect(() => {
    // Ne pas mettre [status] en dépendance : checkHealth() fait setStatus(), ce qui relancerait l'effet en boucle.
    // Quand c'est le backend d'un ami : ne pas health-check (évite erreurs et requêtes inutiles).
    const initialStore = getBackendConnectionStore();

    if (isFriendBackend()) {
      setStatus('unknown');
      resetGpuCapability();
      const interval = setInterval(() => {
        if (isFriendBackend()) return;
        // Backend d'un ami : on ne force pas le store global, mais on peut vérifier périodiquement
        // pour mettre à jour l'UI si le serveur redevient joignable.
        checkHealth();
      }, 20_000);
      return () => clearInterval(interval);
    }

    // S'abonner au store : seulement au passage vers "online" (après une requête réussie).
    // Ne pas relancer un check tant que le statut reste online : checkHealth rappelle
    // setBackendConnectionOnline et reboucle (instantané en mode démo).
    const prevStatusRef = { current: initialStore.status };
    const unsub = subscribeBackendConnectionStore((storeState) => {
      const becameOnline = storeState.status === 'online' && prevStatusRef.current !== 'online';
      prevStatusRef.current = storeState.status;
      if (becameOnline) {
        if (offlineConfirmTimerRef.current != null) {
          window.clearTimeout(offlineConfirmTimerRef.current);
          offlineConfirmTimerRef.current = null;
        }
        checkHealth({ silent: true });
      } else if (storeState.status === 'degraded') {
        if (offlineConfirmTimerRef.current != null) {
          window.clearTimeout(offlineConfirmTimerRef.current);
          offlineConfirmTimerRef.current = null;
        }
        setStatus('error');
        setLastError(storeState.lastError);
      } else if (storeState.status === 'offline') {
        // Evite le clignotement: confirmer "offline" via un health-check court.
        if (offlineConfirmTimerRef.current != null) {
          window.clearTimeout(offlineConfirmTimerRef.current);
        }
        offlineConfirmTimerRef.current = window.setTimeout(() => {
          void checkHealth({ silent: true });
          offlineConfirmTimerRef.current = null;
        }, 700);
      }
    });

    // Si le store indique déjà offline au montage, refléter l'état et lancer tout de suite un check.
    if (initialStore.status !== 'offline') {
      checkHealth({ silent: true });
    } else {
      setStatus('error');
      checkHealth({ silent: true }); // Vérifier tout de suite au cas où le serveur est déjà revenu
    }

    const interval = setInterval(() => {
      if (isFriendBackend()) return;
      setTimeout(() => {
        void checkHealth({ silent: true });
      }, 0);
    }, 20_000);
    return () => {
      if (offlineConfirmTimerRef.current != null) {
        window.clearTimeout(offlineConfirmTimerRef.current);
        offlineConfirmTimerRef.current = null;
      }
      unsub();
      clearInterval(interval);
    };
  }, []);

  // Fermer le menu au clic extérieur
  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [menuOpen]);

  const runAction = async (action: 'start' | 'stop' | 'restart') => {
    if (actionLoading) return;
    setActionLoading(action);
    setLastError(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (action === 'stop' || action === 'restart') {
        await invoke('stop_server');
        await new Promise((r) => setTimeout(r, 800));
      }
      if (action === 'start' || action === 'restart') {
        await invoke('start_server');
        await new Promise((r) => setTimeout(r, 1500));
      }
      await checkHealth();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setLastError(msg);
      setStatus('error');
    } finally {
      setActionLoading(null);
    }
  };

  const isOk = status === 'ok';
  const isError = status === 'error' || status === 'unknown';
  const statusOnlineLabel = isOk ? t('backend.statusOnline') : isError ? t('backend.statusOffline') : t('backend.statusChecking');
  const hasServerUpdate = !!updateCheck?.serverUpdate;
  const hasClientUpdate = !!updateCheck?.clientUpdate;

  const serverBlock = (
    <>
      <div className="px-3 py-2.5 border-b border-[var(--ds-border)] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ds-text-primary)]">{t('backend.menuTitle')}</span>
          <span className="flex items-center gap-1.5 text-xs text-[var(--ds-text-secondary)] shrink-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isOk ? 'bg-emerald-400' : isError ? 'bg-red-400' : 'bg-amber-400 animate-pulse'
              }`}
              aria-hidden
            />
            <span>{statusOnlineLabel}</span>
          </span>
        </div>
        {hasBackendUrl() && (() => {
          const url = getBackendUrl();
          return url ? (
            <p className="text-[11px] text-[var(--ds-text-tertiary)] truncate" title={url}>
              {url.replace(/^https?:\/\//, '')}
            </p>
          ) : null;
        })()}
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[var(--ds-text-secondary)] w-12 shrink-0">{t('backend.versionServer')}</span>
            <span className="font-mono text-[var(--ds-text-primary)] truncate min-w-0">
              {backendVersion ? `v${backendVersion}` : '—'}
            </span>
            {hasServerUpdate && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0" title={updateCheck?.serverUpdate?.latest}>
                {t('versionInfo.updateBadge', { version: updateCheck!.serverUpdate!.latest })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[var(--ds-text-secondary)] w-12 shrink-0">{t('backend.versionClient')}</span>
            <span className="font-mono text-[var(--ds-text-primary)] truncate min-w-0">
              {clientVersion ? `v${clientVersion}` : '—'}
            </span>
            {hasClientUpdate && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0" title={updateCheck?.clientUpdate?.latest}>
                {t('versionInfo.updateBadge', { version: updateCheck!.clientUpdate!.latest })}
              </span>
            )}
          </div>
        </div>
        {lastError && (
          <p className="text-[11px] text-red-400 truncate pt-0.5" title={lastError}>{lastError}</p>
        )}
      </div>
      {canControlServer ? (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('start')}
            disabled={actionLoading !== null}
            className="w-full px-3 py-2 text-left text-sm text-[var(--ds-text-primary)] hover:bg-[var(--ds-surface-overlay)] disabled:opacity-50 flex items-center gap-2"
            data-focusable
            tabIndex={0}
          >
            {actionLoading === 'start' ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <span className="w-4 text-green-400">▶</span>
            )}
            {t('backend.startServer')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('stop')}
            disabled={actionLoading !== null}
            className="w-full px-3 py-2 text-left text-sm text-[var(--ds-text-primary)] hover:bg-[var(--ds-surface-overlay)] disabled:opacity-50 flex items-center gap-2"
            data-focusable
            tabIndex={0}
          >
            {actionLoading === 'stop' ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <span className="w-4 text-red-400">■</span>
            )}
            {t('backend.stopServer')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('restart')}
            disabled={actionLoading !== null}
            className="w-full px-3 py-2 text-left text-sm text-[var(--ds-text-primary)] hover:bg-[var(--ds-surface-overlay)] disabled:opacity-50 flex items-center gap-2"
            data-focusable
            tabIndex={0}
          >
            {actionLoading === 'restart' ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <span className="w-4 text-amber-400">↻</span>
            )}
            {t('backend.restartServer')}
          </button>
        </>
      ) : null}
    </>
  );

  if (variant === 'headless') return null;

  if (variant === 'inline') {
    return <div className="w-full" role="region" aria-label={t('backend.menuTitle')}>{serverBlock}</div>;
  }

  const statusRingClass =
    variant === 'avatar'
      ? `ring-2 rounded-full p-0.5 ${
          isOk ? 'ring-green-500' : isError ? 'ring-red-500' : 'ring-white/50'
        }`
      : '';

  const trigger =
    variant === 'avatar' && children ? (
      <span className={`inline-flex shrink-0 ${statusRingClass}`}>{children}</span>
    ) : (
      <>
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            isOk ? 'bg-emerald-400' : isError ? 'bg-red-400' : 'bg-white/70 animate-pulse'
          }`}
        />
        <span className="hidden sm:inline">
          {status === 'checking' ? t('backend.statusChecking') : isOk ? t('backend.statusOk') : t('backend.statusError')}
        </span>
      </>
    );

  const isQuiet = variant === 'quiet';
  const buttonClass =
    variant === 'avatar'
      ? 'rounded-full p-0 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-[#121212] cursor-pointer'
      : isQuiet
        ? 'flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-white/80 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded-full'
        : `flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-all focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-[#121212] ${
          isOk
            ? 'bg-green-600/90 text-white hover:bg-green-500'
            : isError
              ? 'bg-red-600/90 text-white hover:bg-red-500'
              : 'bg-white/20 text-white/90 hover:bg-white/30'
        }`;

  return (
    <div className="relative flex items-center" ref={menuRef}>
      <button
        type="button"
        onClick={() => setMenuOpen(!menuOpen)}
        className={buttonClass}
        title={isOk ? t('backend.badgeTitleOk') : isError ? t('backend.badgeTitleError') : t('backend.badgeTitleChecking')}
        aria-label={variant === 'avatar' && accountLabel ? accountLabel : isOk ? t('backend.badgeTitleOk') : isError ? t('backend.badgeTitleError') : t('backend.badgeTitleChecking')}
        aria-expanded={menuOpen}
        aria-haspopup="true"
      >
        {trigger}
      </button>

      {menuOpen && (
        <div
          className={`ds-popover absolute top-full mt-2 min-w-[13rem] max-w-[18rem] w-56 rounded-xl py-2 z-[100] ${
            menuAlign === 'left' ? 'left-0' : 'right-0'
          }`}
          role="menu"
        >
          {variant === 'avatar' && accountHref && accountLabel && (
            <>
              <a
                href={accountHref}
                className="block px-3 py-2.5 text-sm text-[var(--ds-text-primary)] hover:bg-[var(--ds-surface-overlay)] rounded-t-xl"
                role="menuitem"
                data-focusable
                tabIndex={0}
              >
                {accountLabel}
              </a>
              <div className="border-b border-[var(--ds-border)] my-1" aria-hidden />
            </>
          )}
          {serverBlock}
        </div>
      )}
    </div>
  );
}
