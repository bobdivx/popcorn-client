import { useState, useEffect } from 'preact/hooks';
import { serverApi } from '../lib/client/server-api';
import { redirectTo, getPathHref } from '../lib/utils/navigation.js';
import { QuickConnectDisplay } from './ui/QuickConnectDisplay';
import { useI18n } from '../lib/i18n/useI18n';
import { registerCloudDevice, getOidcStatus } from '../lib/api/popcorn-web';
import { isTauri } from '../lib/utils/tauri';
import { isTVPlatform } from '../lib/utils/device-detection';
import PocketIdButton from './PocketIdButton';
import { initNativeSsoListener, takeSsoReturn } from '../lib/auth/native-sso';
import { hasBackendUrl, hasDeploymentBackend, hasNetworkBackend } from '../lib/backend-config.js';
import { applyCloudBackendUrlIfUsable } from '../lib/cloud-backend-restore.js';
import { getUserConfig } from '../lib/api/popcorn-web.js';
import GuestMagicLink from './auth/GuestMagicLink';

/**
 * Lien de connexion d'un profil invité (assistant d'accueil, email « lien de connexion ») :
 * https://client-popcornn.jeser.app/login#qc=<secret à usage unique>. Le secret est lu puis retiré
 * de l'URL immédiatement.
 */
function takeGuestHandoffSecret(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  if (!hash.startsWith('#')) return null;
  const secret = new URLSearchParams(hash.slice(1)).get('qc');
  if (!secret) return null;
  try {
    window.history.replaceState(window.history.state ?? {}, '', window.location.pathname + window.location.search);
  } catch {
    // ignore
  }
  return secret;
}

export default function LoginForm() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'login' | 'quick-connect'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [checkingUsers, setCheckingUsers] = useState(true);
  const [ssoRequired, setSsoRequired] = useState(false);
  const [ssoCompleting, setSsoCompleting] = useState(false);
  const [guestHandoff] = useState<string | null>(() => takeGuestHandoffSecret());
  const [guestConnecting, setGuestConnecting] = useState<boolean>(() => guestHandoff !== null);

  // Détection TV pour adapter la taille de la carte de login
  const isTV = typeof window !== 'undefined' ? isTVPlatform() : false;

  // Signaler que l'app a rendu (masquer l'écran de chargement initial, évite écran noir webOS)
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event('popcorn-app-ready')), 100);
    return () => clearTimeout(t);
  }, []);

  // Afficher le message "session expirée" si redirection après 401
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('reason') === 'session_expired') {
      setSessionExpiredMessage(true);
      const url = new URL(window.location.href);
      url.searchParams.delete('reason');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
    // Apps Tauri : écouter le retour Pocket ID (deep link) dès l'affichage de la connexion.
    initNativeSsoListener();
    const ssoReturn = takeSsoReturn();
    if (ssoReturn?.error) {
      setError(ssoReturn.error);
    }
    const ticket = ssoReturn?.ticket;
    if (ticket) {
      setSsoCompleting(true);
      serverApi.completeCloudSso(ticket).then(async (response) => {
        if (!response.success) {
          setError(response.message || t('loginForm.sso.error'));
          setSsoCompleting(false);
          return;
        }
        void registerDeviceIfPossible();
        void redirectAfterCloudLogin();
      }).catch((err) => {
        console.error(err);
        setError(t('loginForm.errors.networkError'));
        setSsoCompleting(false);
      });
    }
  }, []);

  // Profil invité : connexion automatique avec le lien reçu (sans mot de passe).
  useEffect(() => {
    if (!guestHandoff) return;
    let cancelled = false;
    serverApi
      .connectQuickConnect(guestHandoff)
      .then((response) => {
        if (cancelled) return;
        if (response.success) {
          void registerDeviceIfPossible();
          void redirectAfterCloudLogin();
          return;
        }
        setGuestConnecting(false);
        setError(response.message || t('loginForm.guestLink.failed'));
      })
      .catch(() => {
        if (cancelled) return;
        setGuestConnecting(false);
        setError(t('loginForm.guestLink.failed'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Vérifier si la DB est vide (pas d'utilisateurs) et rediriger vers setup
  useEffect(() => {
    const checkUsers = async () => {
      // Connexion d'un invité en cours : pas de redirection vers l'assistant d'installation.
      if (guestHandoff) {
        setCheckingUsers(false);
        return;
      }
      try {
        const setupResponse = await serverApi.getSetupStatus();
        if (setupResponse.success && setupResponse.data) {
          // Ne rediriger vers /setup QUE si le backend est accessible ET qu'il n'y a pas d'utilisateurs
          // Si le backend n'est pas accessible (timeout), ne pas rediriger (laisser l'utilisateur sur /login)
          if (setupResponse.data.backendReachable !== false && setupResponse.data.hasUsers === false) {
            redirectTo('/setup');
            return;
          }
        }
      } catch (error) {
        // Si getSetupStatus() plante, NE PAS rediriger automatiquement vers /setup
        // Cela peut créer une boucle si le backend n'est pas accessible
        // Laisser l'utilisateur sur /login pour qu'il puisse voir l'erreur
        console.error('[LoginForm] Erreur lors de la vérification des utilisateurs:', error);
        // Ne pas rediriger - laisser l'utilisateur sur /login
      } finally {
        setCheckingUsers(false);
      }
    };

    checkUsers();
  }, []);

  const registerDeviceIfPossible = async () => {
    try {
      const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
      const deviceType = isTauri() ? 'desktop' : 'web';
      const deviceName = 'Popcorn client';
      await registerCloudDevice({
        deviceName,
        deviceType,
        platform,
        clientVersion: (import.meta as any).env?.PUBLIC_APP_VERSION || 'dev',
      });
    } catch {
      // Best effort : ne pas bloquer la navigation
    }
  };

  /** Après login cloud : mémoriser le serveur du compte (client hébergé / natif). */
  const applyCloudServerIfAny = async () => {
    if (hasDeploymentBackend()) return;
    try {
      const cfg = await getUserConfig();
      applyCloudBackendUrlIfUsable(cfg);
    } catch {
      // ignore
    }
  };

  const redirectAfterCloudLogin = async () => {
    await applyCloudServerIfAny();
    if (isTauri() && !hasBackendUrl() && !hasDeploymentBackend()) {
      redirectTo('/setup?sso_done=1');
      return;
    }
    if (!hasBackendUrl() && !hasDeploymentBackend() && !hasNetworkBackend()) {
      redirectTo('/settings/server');
      return;
    }
    redirectTo('/dashboard');
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const response = await serverApi.login(email, password);

      if (!response.success) {
        // Messages d'erreur plus explicites
        let errorMessage = response.message || response.error || t('errors.generic');
        
        if (response.error === 'DatabaseError' || errorMessage.includes('Base de données non configurée')) {
          errorMessage = t('loginForm.errors.dbNotConfigured');
        } else if (response.error === 'SsoRequired' || errorMessage.includes('Pocket ID')) {
          setSsoRequired(true);
          errorMessage = t('loginForm.sso.required');
        } else if (response.error === 'InvalidCredentials') {
          errorMessage = t('loginForm.errors.invalidCredentials');
        } else if (errorMessage.includes('500') || errorMessage.includes('Internal Server Error')) {
          errorMessage = t('loginForm.errors.serverError');
        }
        
        setError(errorMessage);
        setIsLoading(false);
        return;
      }

      // Connexion réussie - tenter d'enregistrer l'appareil dans le cloud (best effort), puis rediriger
      void registerDeviceIfPossible();
      await redirectAfterCloudLogin();
    } catch (err) {
      setError(t('loginForm.errors.networkError'));
      console.error('Erreur:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Définir la largeur et le padding de la carte en fonction du type d'appareil
  const cardClasses = `login-screen-card w-full ${isTV ? 'max-w-xl md:max-w-2xl p-8 lg:p-12' : 'max-w-md p-4 sm:p-6 md:p-8'} bg-black/80 backdrop-blur-sm border border-white/20 rounded-xl shadow-2xl mx-3 sm:mx-4`;

  // Afficher un loader pendant la vérification
  if (guestConnecting) {
    return (
      <div className={cardClasses}>
        <div className="text-center">
          <span className="loading loading-spinner loading-lg text-primary-500"></span>
          <p className="mt-4 text-white">{t('loginForm.guestLink.connecting')}</p>
        </div>
      </div>
    );
  }

  if (checkingUsers) {
    return (
      <div className={cardClasses}>
        <div className="text-center">
          <span className="loading loading-spinner loading-lg text-primary-500"></span>
          <p className="mt-4 text-white">{t('common.verification')}</p>
        </div>
      </div>
    );
  }

  const handleQuickConnectSuccess = async () => {
    // Connexion réussie via QuickConnect - tenter d'enregistrer l'appareil dans le cloud (non bloquant)
    void registerDeviceIfPossible();
    await redirectAfterCloudLogin();
  };

  return (
    <div className={cardClasses}>
      <h2 className={`login-screen-title ${isTV ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'} text-center mb-4 sm:mb-6`}>
        {t('loginForm.title')}
      </h2>

      {sessionExpiredMessage && (
        <div className="mb-4 bg-amber-500/20 border border-amber-500/50 text-amber-200 px-4 py-3 rounded text-sm" role="status">
          {t('loginForm.sessionExpired')}
        </div>
      )}

      {/* Tabs */}
      <div className="flex border-b border-white/20 mb-4 sm:mb-6">
        <button
          type="button"
          data-focusable
          className={`login-screen-tab flex-1 py-2.5 sm:py-3 px-3 sm:px-4 text-center text-sm sm:text-base transition-colors ${
            activeTab === 'login' ? 'is-active' : ''
          }`}
          onClick={() => {
            setActiveTab('login');
            setError(null);
          }}
        >
          {t('loginForm.emailPassword')}
        </button>
        <button
          type="button"
          data-focusable
          className={`login-screen-tab flex-1 py-2.5 sm:py-3 px-3 sm:px-4 text-center text-sm sm:text-base transition-colors ${
            activeTab === 'quick-connect' ? 'is-active' : ''
          }`}
          onClick={() => {
            setActiveTab('quick-connect');
            setError(null);
          }}
        >
          {t('loginForm.quickConnect')}
        </button>
      </div>

      {/* Login Form */}
      {activeTab === 'login' && (
        <form onSubmit={handleSubmit}>
          {error && (
            <div className="bg-primary-900/20 border border-primary-600 text-primary-400 px-4 py-3 rounded mb-4">
              <span>{error}</span>
            </div>
          )}
          {ssoCompleting && (
            <p className="text-gray-300 text-sm mb-4">{t('loginForm.sso.completing')}</p>
          )}
          {ssoRequired ? (
            <div className="mb-4">
              <PocketIdButton emphasize />
            </div>
          ) : (
            <div className="mb-4">
              <PocketIdButton />
              <div className="flex items-center gap-3 my-4">
                <div className="flex-1 h-px bg-white/20" />
                <span className="text-gray-500 text-xs uppercase">{t('loginForm.sso.or')}</span>
                <div className="flex-1 h-px bg-white/20" />
              </div>
            </div>
          )}
          <div className="mb-3 sm:mb-4">
            <label className="block text-white text-sm font-medium mb-1.5 sm:mb-2">
              {t('loginForm.email')}
            </label>
            <input
              type="email"
              className="form-tv-input w-full bg-white/10 border border-white/20 text-white placeholder-gray-400 px-3 sm:px-4 py-2.5 sm:py-3 rounded text-sm sm:text-base focus:outline-none focus:border-white/40 transition-colors"
              value={email}
              onInput={(e) => {
                const value = (e.target as HTMLInputElement).value;
                setEmail(value);
              }}
              onBlur={async () => {
                if (!email.includes('@')) return;
                const status = await getOidcStatus(email);
                setSsoRequired(status.ssoRequired);
                if (status.ssoRequired) {
                  setError(status.message || t('loginForm.sso.required'));
                }
              }}
              placeholder={t('loginForm.emailPlaceholder')}
              required={!ssoRequired}
              autoFocus
              autocomplete="email"
              disabled={ssoCompleting}
            />
          </div>
          {!ssoRequired && (
            <>
          <div className="mb-4 sm:mb-6">
            <label className="block text-white text-sm font-medium mb-1.5 sm:mb-2">
              {t('loginForm.password')}
            </label>
            <input
              type="password"
              className="form-tv-input w-full bg-white/10 border border-white/20 text-white placeholder-gray-400 px-3 sm:px-4 py-2.5 sm:py-3 rounded text-sm sm:text-base focus:outline-none focus:border-white/40 transition-colors"
              value={password}
              onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              placeholder={t('loginForm.passwordPlaceholder')}
              required
              autocomplete="current-password"
              disabled={ssoCompleting}
            />
          </div>
          <button
            type="submit"
            className={`form-tv-button w-full bg-primary hover:bg-primary-700 text-white font-medium py-2.5 sm:py-3 rounded text-sm sm:text-base transition-colors shadow-primary ${
              isLoading || ssoCompleting ? 'opacity-50 cursor-not-allowed' : ''
            }`}
            disabled={isLoading || ssoCompleting}
          >
            {isLoading ? t('loginForm.submitting') : t('loginForm.submit')}
          </button>
            </>
          )}
        </form>
      )}

      {/* Profils invités : lien de connexion par email (sans mot de passe) */}
      {activeTab === 'login' && <GuestMagicLink initialEmail={email} />}

      {/* Quick Connect */}
      {activeTab === 'quick-connect' && (
        <QuickConnectDisplay
          onConnected={handleQuickConnectSuccess}
          onError={(err) => setError(err)}
          qrSize={200}
          showTitle={false}
          compact={true}
          className="py-2"
        />
      )}

      <div className="text-center mt-6">
        <p className="text-gray-400 text-sm">
          {t('loginForm.noAccount')}{' '}
          <a href={getPathHref('/register')} className="text-white hover:text-primary-400 transition-colors font-medium">
            {t('loginForm.register')}
          </a>
        </p>
      </div>
    </div>
  );
}
