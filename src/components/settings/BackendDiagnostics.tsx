import { useEffect, useMemo, useState } from 'preact/hooks';
import { serverApi } from '../../lib/client/server-api';
import { getBackendUrl } from '../../lib/backend-config';
import { isTauri } from '../../lib/utils/tauri';
import { validateInvitationCloud, getPopcornWebApiUrl } from '../../lib/api/popcorn-web';
import { useI18n } from '../../lib/i18n/useI18n';
import { isCloudClient } from '../../lib/client-origin';
import { TokenManager } from '../../lib/client/storage';
import { isConfiguredBackendRequest } from '../../lib/backend-auth-origin';

type Row = {
  name: string;
  ok: boolean;
  status?: number;
  ms?: number;
  url?: string;
  message?: string;
};

const STORAGE_DIAG_ON_BOOT = 'popcorn_diagnostics_on_boot';
const STORAGE_DIAG_ALT_IP = 'popcorn_diagnostics_alt_ip';

export default function BackendDiagnostics() {
  const { t, language } = useI18n();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<string>('');
  const [copyMsg, setCopyMsg] = useState<string>('');
  const [runOnBoot, setRunOnBoot] = useState<boolean>(false);
  const [altBackendUrl, setAltBackendUrl] = useState<string>('');

  const backendUrl = (() => {
    try {
      return getBackendUrl();
    } catch {
      return '';
    }
  })();

  const envInfo = useMemo(() => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const android = /Android/i.test(ua);
    const tauri = isTauri();
    let userId: string | null = null;
    try {
      const raw = localStorage.getItem('popcorn_user');
      if (raw) {
        const u = JSON.parse(raw);
        const id = u?.id || u?.user?.id;
        if (typeof id === 'string' && id.trim()) userId = id;
      }
    } catch {
      // ignore
    }

    return {
      ts: new Date().toISOString(),
      href: typeof window !== 'undefined' ? window.location.href : '',
      backendUrl,
      tauri,
      android,
      userId,
      userAgent: ua,
    };
  }, [backendUrl]);

  const setDiagOnBoot = (enabled: boolean) => {
    try {
      localStorage.setItem(STORAGE_DIAG_ON_BOOT, enabled ? '1' : '0');
    } catch {
      // ignore
    }
    setRunOnBoot(enabled);
  };

  const setAltBackendUrlAndSave = (url: string) => {
    setAltBackendUrl(url);
    try {
      localStorage.setItem(STORAGE_DIAG_ALT_IP, url);
    } catch {
      // ignore
    }
  };

  const run = async () => {
    setRunning(true);
    setCopyMsg('');
    try {
      const started = Date.now();
      const out: Row[] = [];

      const timed = async (name: string, fn: () => Promise<any>, url?: string) => {
        const t0 = Date.now();
        try {
          const res = await fn();
          const ms = Date.now() - t0;
          const row: Row = {
            name,
            ok: !!res?.success,
            ms,
            message: res?.message || res?.error,
          };
          if (url) row.url = url;
          if (res?.status) row.status = res.status;
          out.push(row);
        } catch (e) {
          const ms = Date.now() - t0;
          
          // Construire un message d'erreur détaillé
          let errorMessage = '';
          if (e instanceof Error) {
            errorMessage = `${e.name}: ${e.message}`;
            // Pour les erreurs réseau spécifiques, ajouter plus de contexte
            if (e.name === 'TypeError' && e.message.includes('fetch')) {
              if (e.message.includes('Failed to fetch')) {
                errorMessage = `Erreur réseau: Failed to fetch (peut être CORS, DNS, ou connexion refusée)`;
              } else {
                errorMessage = `Erreur réseau (TypeError): ${e.message}`;
              }
            } else if (e.name === 'AbortError') {
              errorMessage = `Timeout: Le backend ne répond pas dans le délai imparti`;
            }
          } else {
            errorMessage = String(e);
          }
          
          // Extraire le statut HTTP si disponible dans le message
          const statusMatch = errorMessage.match(/HTTP (\d+)/);
          if (statusMatch) {
            const status = parseInt(statusMatch[1], 10);
            if (status === 405) {
              errorMessage = `Méthode HTTP incorrecte (405). Vérifiez que la méthode (GET/POST) correspond à l'endpoint.`;
            } else if (status === 404) {
              errorMessage = `Endpoint non trouvé (404). Vérifiez que l'URL est correcte.`;
            } else if (status === 401) {
              errorMessage = `Authentification requise (401). L'endpoint fonctionne mais nécessite une authentification.`;
            } else if (status === 403) {
              errorMessage = `Accès refusé (403). Vous n'avez pas les permissions nécessaires.`;
            } else if (status >= 500) {
              errorMessage = `Erreur serveur (${status}). Le backend a rencontré une erreur interne.`;
            }
          }
          
          const row: Row = {
            name,
            ok: false,
            ms,
            message: errorMessage,
          };
          if (url) row.url = url;
          
          out.push(row);
        }
      };

      // Fonction helper pour tester un endpoint avec une URL backend spécifique
      const testEndpoint = async (baseUrl: string, endpoint: string, method: string = 'GET', body?: any, queryParams?: Record<string, string>) => {
        // Construire l'URL avec les query parameters si fournis
        let url = `${baseUrl.replace(/\/$/, '')}${endpoint}`;
        if (queryParams && Object.keys(queryParams).length > 0) {
          const params = new URLSearchParams(queryParams);
          url += (endpoint.includes('?') ? '&' : '?') + params.toString();
        }
        
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        try {
          // Les autres adresses de diagnostic sont testées sans identifiants.
          if (isConfiguredBackendRequest(url, getBackendUrl())) {
            const token = TokenManager.getServerAuthToken();
            if (token) headers.Authorization = `Bearer ${token}`;
            const uid = envInfo.userId;
            if (uid) headers['X-User-ID'] = uid;
          }
        } catch {
          // ignore
        }
        const options: RequestInit = {
          method,
          headers,
        };
        // Ne pas ajouter de body pour GET, HEAD, OPTIONS
        if (body && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
          options.body = JSON.stringify(body);
        }
        
        // En Tauri, utiliser native-fetch si disponible, sinon plugin-http en fallback
        if (isTauri()) {
          const headerPairs: Array<[string, string]> = [];
          Object.entries(options.headers as Record<string, string>).forEach(([k, v]) => {
            headerPairs.push([k, v]);
          });
          
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            
            // Essayer native-fetch d'abord
            try {
              const res: any = await invoke('native-fetch', {
                url,
                method: options.method || 'GET',
                headers: headerPairs,
                body: options.body,
                timeoutMs: 5000,
              } as any);
              
              return {
                success: res?.ok !== false && (res?.status === 200 || res?.status === 401),
                status: res?.status,
                message: res?.ok === false ? `HTTP ${res?.status}` : null,
              };
            } catch (invokeError: any) {
              // Si native-fetch n'est pas disponible, utiliser plugin-http
              const errorMsg = invokeError instanceof Error ? invokeError.message : String(invokeError);
              const errorStr = errorMsg.toLowerCase();
              const errorName = invokeError instanceof Error ? invokeError.name : '';
              
              // Détection robuste de l'erreur "command not found"
              const isCommandNotFound = 
                errorStr.includes('not found') || 
                errorStr.includes('command') && (errorStr.includes('native-fetch') || errorStr.includes('not found')) ||
                errorStr.includes('unknown command') ||
                errorName === 'CommandNotFound' ||
                errorName === 'TauriError' && errorStr.includes('not found');
              
              if (isCommandNotFound) {
                // Fallback vers plugin-http
                try {
                  const { invoke: logInvoke } = await import('@tauri-apps/api/core');
                  await logInvoke('log-message', { 
                    message: `[diag-debug] Using plugin-http fallback for ${url}` 
                  });
                } catch {
                  // ignore
                }
                
                const { fetch: httpFetch } = await import('@tauri-apps/plugin-http');
                const httpResponse = await httpFetch(url, {
                  method: options.method as any,
                  headers: Object.fromEntries(headerPairs),
                  body: options.body,
                } as any);
                
                const responseBody = httpResponse.text ? await httpResponse.text() : '';
                
                try {
                  const { invoke: logInvoke } = await import('@tauri-apps/api/core');
                  await logInvoke('log-message', { 
                    message: `[diag-debug] plugin-http response: status=${httpResponse.status}, ok=${httpResponse.ok}` 
                  });
                } catch {
                  // ignore
                }
                
                return {
                  success: httpResponse.ok || httpResponse.status === 401,
                  status: httpResponse.status,
                  message: httpResponse.ok ? null : `HTTP ${httpResponse.status}`,
                };
              }
              
              // Si ce n'est pas une erreur "not found", re-lancer l'erreur
              throw invokeError;
            }
          } catch (e) {
            // Erreur générale
            throw e;
          }
        }
        
        // En mode navigateur, utiliser fetch standard
        const response = await fetch(url, options);
        const data = await response.json().catch(() => ({}));
        
        // Messages d'erreur plus clairs selon le statut HTTP
        let errorMessage: string | null = null;
        if (!response.ok) {
          if (response.status === 405) {
            errorMessage = `Méthode HTTP incorrecte (405). L'endpoint n'accepte pas ${method}.`;
          } else if (response.status === 404) {
            errorMessage = `Endpoint non trouvé (404).`;
          } else if (response.status === 401) {
            errorMessage = null; // 401 = auth manquante mais serveur répond (considéré comme OK pour le diagnostic)
          } else if (response.status === 403) {
            errorMessage = `Accès refusé (403).`;
          } else if (response.status >= 500) {
            errorMessage = `Erreur serveur (${response.status}).`;
          } else {
            errorMessage = `HTTP ${response.status}: ${JSON.stringify(data)}`;
          }
        }
        
        return {
          success: response.ok || response.status === 401, // 401 = auth manquante mais serveur répond
          status: response.status,
          message: errorMessage,
        };
      };

      // Tester avec l'URL configurée — jamais de fallback 127.0.0.1 / 10.0.2.2 sur le client hébergé.
      const hosted = isCloudClient();
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
      const isAndroidEmulator = /Android/i.test(ua) && /sdk|Emulator|Android SDK/i.test(ua);
      const backendBase = (backendUrl || '').trim();
      const testWithUrl = async (baseUrl: string, label: string) => {
        await timed(`${label} - health (/api/client/health)`, () => testEndpoint(baseUrl, '/api/client/health'), `${baseUrl}/api/client/health`);
        // Corriger: /api/torrents/list est GET avec query parameters, pas POST avec body
        await timed(`${label} - torrents FILM (/api/torrents/list)`, () => testEndpoint(baseUrl, '/api/torrents/list', 'GET', undefined, { category: 'films' }), `${baseUrl}/api/torrents/list?category=films`);
        await timed(`${label} - torrents SERIES (/api/torrents/list)`, () => testEndpoint(baseUrl, '/api/torrents/list', 'GET', undefined, { category: 'series' }), `${baseUrl}/api/torrents/list?category=series`);
        await timed(`${label} - library (/library)`, () => testEndpoint(baseUrl, '/library'), `${baseUrl}/library`);
        await timed(`${label} - indexers (/api/client/admin/indexers)`, () => testEndpoint(baseUrl, '/api/client/admin/indexers'), `${baseUrl}/api/client/admin/indexers`);
      };

      if (!backendBase) {
        out.push({
          name: 'Backend',
          ok: false,
          message: hosted
            ? 'Aucun serveur configuré. Renseignez l’URL dans Paramètres → Serveur (pas de fallback local sur le client hébergé).'
            : 'Aucun serveur configuré.',
        });
      } else {
        await testWithUrl(backendBase, `Backend (${backendBase})`);
      }
      
      // URL alternative : uniquement si l'utilisateur en a saisi une.
      // Ne jamais tester 10.0.2.2 automatiquement hors émulateur Android (et jamais sur le web hébergé).
      const altBase = altBackendUrl.trim();
      const allowEmulatorProbe = !hosted && isAndroidEmulator && (!altBase || altBase.includes('10.0.2.2'));
      const altToTest = altBase || (allowEmulatorProbe ? 'http://10.0.2.2:3000' : '');
      if (altToTest && altToTest !== backendBase) {
        const isEmulatorIp = altToTest.includes('10.0.2.2');
        const altLabel = isEmulatorIp 
          ? `Backend Émulateur Android (${altToTest})`
          : `Backend Alt (${altToTest})`;
        await testWithUrl(altToTest, altLabel);
      }
      const popcornWebUrl = (() => {
        try {
          return `${getPopcornWebApiUrl()}/invitations/validate`;
        } catch {
          return 'unknown';
        }
      })();
      
      // Test de connectivité pour l'endpoint de connexion cloud
      await timed('popcorn-web (auth/login - test connectivité)', async () => {
        try {
          const apiUrl = getPopcornWebApiUrl();
          const fullUrl = `${apiUrl}/auth/login`;
          
          // Tester juste la connectivité, sans envoyer d'identifiants (corps vide).
          // On s'attend à une erreur 4xx, mais ça confirme que l'API est accessible
          try {
            const testRes = await fetch(fullUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            });
            
            // Si on arrive ici, pas d'erreur CORS → l'API est accessible
            // Une 4xx est attendue (requête sans identifiants), mais ça confirme que l'API répond
            if (testRes.status >= 400 && testRes.status < 500) {
              return { success: true, message: `API accessible (erreur ${testRes.status} attendue sans identifiants)` };
            }
            return { 
              success: testRes.ok,
              message: testRes.ok ? null : `API répond avec statut ${testRes.status}`
            };
          } catch (fetchError) {
            const errorMsg = fetchError instanceof Error ? fetchError.message : String(fetchError);
            const isCorsError = errorMsg.includes('Failed to fetch') ||
                               errorMsg.includes('CORS') ||
                               errorMsg.includes('NetworkError') ||
                               (fetchError instanceof TypeError && fetchError.message.includes('fetch'));
            
            if (isCorsError) {
              return {
                success: false,
                message: `CORS bloque l'accès (ne devrait plus arriver maintenant que CORS est configuré dans popcorn-web). En Android, native-fetch contourne CORS.`
              };
            }
            
            return {
              success: false,
              message: `Erreur réseau: ${errorMsg}`
            };
          }
        } catch (e) {
          const errorMsg = e instanceof Error ? e.message : String(e);
          return { 
            success: false,
            message: `Erreur: ${errorMsg}`
          };
        }
      }, `${getPopcornWebApiUrl()}/auth/login`);
      
      await timed('popcorn-web (invitations/validate)', async () => {
        // Utiliser validateInvitationCloud qui utilise requestJson
        // En Tauri (Android/Desktop): native-fetch contourne CORS
        // En mode navigateur web: fetch standard (popcorn-web doit autoriser CORS)
        try {
          const apiUrl = getPopcornWebApiUrl();
          const fullUrl = `${apiUrl}/invitations/validate`;
          
          // Tester d'abord avec validateInvitationCloud (utilise requestJson qui gère Tauri)
          const result = await validateInvitationCloud('__ping__');
          
          // Si result existe (même si isValid=false), c'est que l'API a répondu → test OK
          if (result !== null) {
            return { success: true };
          }
          
          // Si result est null, tester directement avec fetch pour diagnostiquer
          // Cela nous dira si c'est CORS, réseau, ou autre chose
          try {
            const testRes = await fetch(fullUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code: '__ping__' }),
            });
            
            // Si on arrive ici, pas d'erreur CORS → l'API a répondu
            const data = await testRes.json().catch(() => ({}));
            return { 
              success: testRes.ok,
              message: testRes.ok ? null : `API répond avec erreur ${testRes.status}: ${JSON.stringify(data)}`
            };
          } catch (fetchError) {
            // Erreur fetch (CORS, réseau, timeout, etc.)
            const errorMsg = fetchError instanceof Error ? fetchError.message : String(fetchError);
            const isCorsError = errorMsg.includes('Failed to fetch') ||
                               errorMsg.includes('CORS') ||
                               errorMsg.includes('NetworkError') ||
                               (fetchError instanceof TypeError && fetchError.message.includes('fetch'));
            
            if (isCorsError) {
              return {
                success: false,
                message: `CORS bloque l'accès à popcorn-web en mode navigateur (ne devrait plus arriver - CORS est configuré partout). Vérifiez que popcorn-web est déployé avec les dernières modifications CORS. En Android, native-fetch contourne CORS donc ça fonctionnera.`
              };
            }
            
            return {
              success: false,
              message: `Erreur réseau: ${errorMsg}`
            };
          }
        } catch (e) {
          const errorMsg = e instanceof Error ? e.message : String(e);
          return { 
            success: false,
            message: `Erreur: ${errorMsg}`
          };
        }
      }, popcornWebUrl);

      // Calculer le résumé : popcorn-web devrait maintenant fonctionner en mode navigateur (CORS configuré)
      // En Tauri Android, native-fetch reste disponible en fallback si nécessaire
      const criticalTests = out.filter((r) => !r.name.includes('popcorn-web'));
      const allCriticalOk = criticalTests.every((r) => r.ok);
      const popcornWebTest = out.find((r) => r.name.includes('popcorn-web'));
      
      out.unshift({
        name: language === 'fr' ? 'Résumé' : 'Summary',
        ok: allCriticalOk, // popcorn-web n'est pas critique pour le résumé
        ms: Date.now() - started,
        message: allCriticalOk 
          ? (popcornWebTest && !popcornWebTest.ok 
              ? (language === 'fr' ? 'OK (popcorn-web échoue - vérifiez que popcorn-web est déployé avec CORS configuré)' : 'OK (popcorn-web fails - check that popcorn-web is deployed with CORS configured)')
              : 'OK')
          : (language === 'fr' ? 'Au moins un test critique a échoué' : 'At least one critical test failed'),
      });

      setRows(out);

      // Collecter les logs de débogage si disponibles (en Tauri)
      let debugLogs: string[] = [];
      try {
        if (isTauri()) {
          // Les logs sont dans logcat, mais on peut essayer de les récupérer
          // Pour l'instant, on note juste qu'on est en Tauri
          debugLogs = ['Logs disponibles via: adb logcat | grep popcorn-debug'];
        }
      } catch {
        // ignore
      }

      const reportObj = {
        kind: 'popcorn-android-diagnostics',
        ...envInfo,
        durationMs: Date.now() - started,
        results: out.map((r) => ({
          name: r.name,
          ok: r.ok,
          ms: r.ms ?? null,
          url: r.url ?? null,
          status: r.status ?? null,
          message: r.message ?? null,
        })),
        debugInfo: {
          note: 'Pour les logs détaillés en Tauri Android, utilisez: adb logcat | grep popcorn-debug',
          tauri: envInfo.tauri,
          android: envInfo.android,
        },
      };
      setReport(JSON.stringify(reportObj, null, 2));

      // En Tauri (Android/Desktop), pousser le rapport dans les logs natifs
      // pour pouvoir le récupérer via adb logcat.
      try {
        if (isTauri()) {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('log-message', { message: `[popcorn-diagnostics]\n${JSON.stringify(reportObj, null, 2)}` });
        }
      } catch {
        // ignore
      }
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    try {
      setRunOnBoot(localStorage.getItem(STORAGE_DIAG_ON_BOOT) === '1');
      const savedAltIp = localStorage.getItem(STORAGE_DIAG_ALT_IP);
      // Client hébergé : ignorer un ancien fallback émulateur 10.0.2.2.
      if (savedAltIp && !(isCloudClient() && savedAltIp.includes('10.0.2.2'))) {
        setAltBackendUrl(savedAltIp);
      }
    } catch {
      setRunOnBoot(false);
    }
    run();
  }, []);

  const copyReport = async () => {
    if (!report) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
      setCopyMsg(t('backendDiagnostics.copied'));
      return;
    }
    } catch {
      // fallback ci-dessous
    }

    try {
      const ta = document.getElementById('diag-report') as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus();
        ta.select();
        document.execCommand('copy');
        setCopyMsg(t('backendDiagnostics.copyFallback'));
      } else {
        setCopyMsg(t('backendDiagnostics.copyManual'));
      }
    } catch {
      setCopyMsg(t('backendDiagnostics.copyManual'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white/5 border border-white/10 rounded-lg p-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-white">Diagnostics réseau (Android/Desktop)</h2>
            <p className="text-gray-400 text-sm">
              Vérifie les endpoints utilisés par l’app en build statique.
            </p>
            <p className="text-gray-500 text-xs mt-2">
              Backend configuré: <span className="text-gray-300 break-all">{backendUrl || '(non défini)'}</span>
            </p>
            <div className="mt-3 mb-3">
              <a 
                href="/settings/audit" 
                className="text-sm text-blue-400 hover:text-blue-300 underline inline-flex items-center gap-1 break-words"
              >
                🔍 Ouvrir la page Audit (teste toutes les méthodes de communication)
              </a>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {!isCloudClient() && (
              <div className="flex flex-col gap-1">
                <label className="text-sm text-gray-300">
                  IP alternative à tester (optionnel)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    className="input input-sm input-bordered flex-1 min-w-0"
                    value={altBackendUrl}
                    onChange={(e) => setAltBackendUrlAndSave((e.currentTarget as HTMLInputElement).value)}
                    placeholder="http://192.168.1.10:3000"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-gray-500 text-xs">
                    Si renseignée, le diagnostic testera aussi cette URL (ex. IP LAN). Pas de test automatique 10.0.2.2 hors émulateur Android.
                  </p>
                </div>
              </div>
              )}
              <label className="flex items-center gap-3 text-sm text-gray-300">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm flex-shrink-0"
                  checked={runOnBoot}
                  onChange={(e) => setDiagOnBoot((e.currentTarget as HTMLInputElement).checked)}
                />
                <span className="break-words">Lancer cette page automatiquement au démarrage</span>
              </label>
              <p className="text-gray-500 text-xs">
                En pratique: si activé, l’app redirige vers <span className="text-gray-300">/settings/diagnostics</span> au lancement.
              </p>
            </div>
          </div>
          <button
            className="btn btn-primary flex-shrink-0 w-full sm:w-auto"
            disabled={running}
            onClick={() => run()}
          >
            {running ? 'Test en cours…' : 'Relancer'}
          </button>
        </div>
      </div>

      <div className="bg-white/5 border border-white/10 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table w-full">
            <thead>
              <tr>
                <th>{t('backendDiagnostics.test')}</th>
                <th>{t('backendDiagnostics.status')}</th>
                <th>{t('backendDiagnostics.duration')}</th>
                <th>{t('backendDiagnostics.detail')}</th>
              </tr>
            </thead>
            <tbody>
              {(rows || []).map((r) => {
                // Identifier si c'est un test pour l'émulateur Android
                const isEmulatorTest = r.name.includes('Émulateur Android') || r.name.includes('10.0.2.2');
                const isMainBackend = r.name.includes('Backend (') && !r.name.includes('Alt') && !r.name.includes('Émulateur');
                const isSummary = r.name === (language === 'fr' ? 'Résumé' : 'Summary');
                
                return (
                  <tr 
                    key={r.name}
                    className={
                      isSummary 
                        ? 'bg-white/10 font-bold' 
                        : isEmulatorTest 
                          ? 'bg-blue-500/10 border-l-4 border-blue-500/50' 
                          : isMainBackend 
                            ? 'bg-green-500/5 border-l-4 border-green-500/30' 
                            : ''
                    }
                  >
                    <td className="font-medium text-white break-words min-w-[150px]">
                      {isEmulatorTest && (
                        <span className="inline-flex items-center gap-1 mr-2">
                          <span className="text-blue-400 text-xs">📱</span>
                        </span>
                      )}
                      {isMainBackend && !isSummary && (
                        <span className="inline-flex items-center gap-1 mr-2">
                          <span className="text-green-400 text-xs">🖥️</span>
                        </span>
                      )}
                      {r.name}
                      {isEmulatorTest && (
                        <span className="ml-2 text-xs text-blue-400/70 italic break-words">
                          ({language === 'fr' ? 'uniquement émulateur Android' : 'Android emulator only'})
                        </span>
                      )}
                    </td>
                    <td className={`${r.ok ? 'text-green-400' : 'text-red-400'} whitespace-nowrap`}>
                      {r.ok ? 'OK' : 'KO'}
                    </td>
                    <td className="text-gray-300 whitespace-nowrap">{typeof r.ms === 'number' ? `${r.ms} ms` : '-'}</td>
                    <td className="text-gray-400 break-words min-w-[200px]">{r.message || '-'}</td>
                  </tr>
                );
              })}
              {rows === null && (
                <tr>
                  <td className="text-gray-400" colSpan={4}>{t('backendDiagnostics.loading')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white/5 border border-white/10 rounded-lg p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-base font-bold text-white">{t('backendDiagnostics.report')}</h3>
          <div className="flex items-center gap-2">
            <button className="btn btn-sm w-full sm:w-auto" onClick={() => copyReport()} disabled={!report}>
              {t('backendDiagnostics.copy')}
            </button>
          </div>
        </div>
        {copyMsg && <p className="text-xs text-gray-300">{copyMsg}</p>}
        <textarea
          id="diag-report"
          className="textarea textarea-bordered w-full h-56 font-mono text-xs"
          readOnly
          value={report || (language === 'fr' ? 'Génération du rapport…' : 'Generating report...')}
        />
        <p className="text-gray-500 text-xs break-words">
          {t('backendDiagnostics.reportTip')}
        </p>
      </div>
    </div>
  );
}

