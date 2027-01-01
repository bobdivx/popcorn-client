import { clientApi } from '../../../../../lib/client/api';
import { serverApi } from '../../../../../lib/client/server-api';
import { TokenManager } from '../../../../../lib/client/storage';
import { setStreamingInfoHash } from '../../../../../lib/streamingInfoHashStorage';
import { getCachedSubscription, loadSubscription } from '../../../../../lib/subscription-store';
import {
  buildExternalDownloadParams,
  shouldAvoidBareMagnetFallback,
} from '../../../../../lib/torrents/externalDownloadParams';
import { isTorrentReallyComplete } from '../../../../streaming/player-shared/derivePlaybackPhase';
import { redirectToCarPlayerIfNeeded } from '../../../../streaming/car-player/carPlaybackRedirect';
import { PROGRESS_POLL_INTERVAL_MS } from '../../utils/constants';
import { resolveDownloadTypeHeader } from '../../utils/resolveDownloadTypeHeader';
import type { PlayHandlerContext } from './types';
import { buildIndexerOrigin } from '../../../../../lib/torrents/indexerOrigin';
import { torrentHasLocalPlayableBytes } from '../../../../../lib/torrents/episodeDownloadState';

function isTorrentCheckingState(state: string | null | undefined): boolean {
  const s = (state || '').toLowerCase();
  return s === 'checking' || s === 'initializing';
}

/** Données réellement présentes sur disque (pas seulement la liste de fichiers métadonnées). */
function torrentHasLocalBytes(stats: {
  progress?: number;
  files_available?: boolean;
  downloaded_bytes?: number;
} | null | undefined): boolean {
  if (!stats) return false;
  if ((stats.downloaded_bytes ?? 0) > 256 * 1024) return true;
  return torrentHasLocalPlayableBytes(stats);
}

/** En mode stream-torrent, attend que le flux soit prêt (déclencheur côté backend) avant d'ouvrir le lecteur. */
async function waitForStreamReady(
  streamingTorrentActive: boolean,
  infoHash: string,
  file: { index?: number; name: string },
  setProgressMessage: (m: string) => void,
  setPlayStatus: (s: string) => void,
  setErrorMessage: (e: string | null) => void,
  addDebugLog: (level: string, msg: string, data?: any) => void
): Promise<boolean> {
  if (!streamingTorrentActive) return true;
  // Médias de la bibliothèque (local_xxx) : pas d'API stream-torrent, lecture via HLS/local.
  if (infoHash.startsWith('local_')) {
    addDebugLog('info', 'Média bibliothèque (local_), pas d’appel stream-torrent/ready');
    return true;
  }
  const token = TokenManager.getServerAuthToken();
  if (!token) {
    addDebugLog('warning', 'Stream torrent actif mais pas de token cloud');
    return true;
  }
  setProgressMessage('Préparation du flux…');
  try {
    await clientApi.streamTorrentReady(infoHash, file.index ?? 0, file.name, token);
    addDebugLog(
      'info',
      'Compatibilité stream-torrent: si le backend ne supporte pas /ready (404/405/501), fallback lecture directe activé'
    );
    addDebugLog('success', 'Flux stream-torrent prêt');
    return true;
  } catch (e) {
    addDebugLog('error', 'Flux stream-torrent indisponible', e);
    setPlayStatus('error');
    const msg = e instanceof Error ? e.message : String(e);
    const isAuth =
      /\b401\b|\b402\b|STREAM_TORRENT_AUTH|Token invalide|non active|Unauthorized/i.test(msg);
    setErrorMessage(
      isAuth
        ? 'STREAM_TORRENT_AUTH: Impossible de valider le streaming torrent. Bascule vers téléchargement.'
        : 'Le flux n\'est pas encore prêt (torrent en initialisation). Attendez 1 à 2 minutes puis réessayez.'
    );
    return false;
  }
}

/** Résout l'éligibilité streaming au moment du clic (lit le store, ou charge si pas encore fait). */
async function resolveStreamingActiveOnce(
  initial: boolean,
  cache: { value: boolean | null }
): Promise<boolean> {
  if (cache.value !== null) return cache.value;
  const cached = getCachedSubscription();
  if (cached !== null) {
    cache.value = cached.streamingTorrent === true;
    return cache.value;
  }
  try {
    const data = await loadSubscription();
    cache.value = data?.streamingTorrent === true;
  } catch {
    cache.value = initial;
  }
  return cache.value;
}

const PLAYER_CONFIG_KEY = 'playerConfig';

/** True si l'utilisateur a choisi de télécharger le média en entier en mode streaming (réglage Lecture). */
function getStreamingDownloadFull(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(PLAYER_CONFIG_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as { streamingDownloadFull?: boolean };
      return parsed.streamingDownloadFull === true;
    }
  } catch {
    // ignore
  }
  return false;
}

/** Dernière demande par torrent : un changement d'épisode annule les réessais de l'ancien fichier. */
const latestOnlyFilesToken = new Map<string, number>();

/** Appelle updateOnlyFiles tout de suite, puis réessaie seulement si le torrent est encore en initialisation. */
export function scheduleUpdateOnlyFilesWithRetry(infoHash: string, fileIndex: number) {
  const token = (latestOnlyFilesToken.get(infoHash) ?? 0) + 1;
  latestOnlyFilesToken.set(infoHash, token);
  const delaysMs = [0, 1500, 3000, 6000, 12000, 20000, 30000, 45000];
  let attempt = 0;
  const run = () => {
    if (latestOnlyFilesToken.get(infoHash) !== token) return;
    clientApi
      .updateOnlyFiles(infoHash, [fileIndex])
      .then(() => {})
      .catch((err) => {
        if (latestOnlyFilesToken.get(infoHash) !== token) return;
        // Si le backend ne supporte pas cette route, ne pas réessayer (updateOnlyFiles renvoie silencieusement)
        // Seuls les codes 500/503 (torrent initializing) justifient un retry.
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('500') || msg.includes('502') || msg.includes('503');
        if (!isTransient) return; // 404/405/501/network → stop
        attempt += 1;
        if (attempt < delaysMs.length) {
          window.setTimeout(run, delaysMs[attempt]);
        }
      });
  };
  window.setTimeout(run, delaysMs[0]);
}

export function createHandlePlay(context: PlayHandlerContext) {
  const {
    torrent,
    isExternal,
    hasInfoHash,
    hasMagnetLink,
    streamingTorrentActive = false,
    emptyOrSparse = false,
    isAvailableLocally,
    setIsAvailableLocally,
    loadVideoFiles,
    videoFiles,
    selectedFile,
    setVideoFiles,
    setSelectedFile,
    isPlaying,
    setIsPlaying,
    setShowInfo,
    setPlayStatus,
    setProgressMessage,
    setErrorMessage,
    setTorrentStats,
    stopProgressPolling,
    addDebugLog,
    progressPollIntervalRef,
    pollTorrentProgress,
    playGenerationRef,
  } = context;

  return async () => {
    playGenerationRef.current += 1;
    const playGen = playGenerationRef.current;
    const isPlayCancelled = () => playGenerationRef.current !== playGen;

    setErrorMessage(null);

    // Navigateur voiture (Tesla) : lecteur `/car` dédié, pas l’overlay classique.
    const torrentAny = torrent as {
      slug?: string | null;
      downloadPath?: string | null;
      id: string;
      infoHash: string | null;
    };
    if (
      redirectToCarPlayerIfNeeded({
        slug: torrentAny.slug || torrentAny.id,
        id: torrentAny.id,
        infoHash: torrentAny.infoHash,
        downloadPath: torrentAny.downloadPath,
        filePath: selectedFile?.path ?? null,
        fileIndex: typeof selectedFile?.index === 'number' ? selectedFile.index : null,
      })
    ) {
      return;
    }

    setIsPlaying(true);
    setShowInfo(false);
    const streamingCache: { value: boolean | null } = { value: null };
    /** Marque ce torrent comme "en streaming" pour masquer la carte téléchargement quand on revient sur la page. */
    const markStreamingIfActive = async () => {
      if (isPlayCancelled()) return;
      const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
      if (isPlayCancelled()) return;
      if (forStreaming && torrent.infoHash) setStreamingInfoHash(torrent.infoHash);
    };
    const hasExternalSource = !!(
      (typeof torrent._externalLink === 'string' && torrent._externalLink.trim()) ||
      (typeof torrent._externalMagnetUri === 'string' && torrent._externalMagnetUri.trim())
    );
    addDebugLog('info', '🎯 === DÉBUT: Clic sur bouton Lire ===', {
      hasInfoHash,
      isExternal,
      hasExternalSource,
      hasMagnetLink,
      torrentId: torrent.id,
      playGen,
    });

    // PRIORITÉ 0: Si on a déjà des fichiers vidéo chargés (ex. par useVideoFiles au montage), lancer la lecture directement.
    // Permet de lire même quand getTorrent renvoie 404 temporairement alors que les fichiers sont bien présents.
    // Skip si sparse/vide : il faut retélécharger ou passer par stream-torrent, pas rejouer le chemin local.
    if (
      !emptyOrSparse &&
      hasInfoHash &&
      torrent.infoHash &&
      videoFiles.length > 0 &&
      selectedFile
    ) {
      // Sécurité : vérifier que le fichier sélectionné semble appartenir au torrent actuel (infoHash ou name)
      const fileNameLower = selectedFile.path.toLowerCase();
      const torrentHashLower = torrent.infoHash.toLowerCase();
      const isActuallyStale = !fileNameLower.includes(torrentHashLower) && 
                              !fileNameLower.includes(torrent.name.toLowerCase().substring(0, 10));
      
      if (isActuallyStale) {
        addDebugLog('warning', '⚠️ Détection de fichiers obsolètes (stale), passage aux priorités suivantes');
        // On laisse useVideoFiles faire son reset via useEffect, mais on saute cette priorité
      } else {
        addDebugLog('info', '✅ Fichiers vidéo déjà chargés, démarrage direct de la lecture', {
          files_count: videoFiles.length,
          fileName: selectedFile.name
        });
      await markStreamingIfActive();
      // Pendant checking sans octets locaux, ne pas forcer HLS local (503 / buffer stall).
      // Avec octets disque : HLS local. Sinon : stream-torrent si actif, sinon attendre le DL.
      let useStreamReady = streamingTorrentActive && !isAvailableLocally;
      if (torrent.infoHash) {
        try {
          const quickStats = await clientApi.getTorrent(torrent.infoHash);
          if (quickStats && isTorrentCheckingState(quickStats.state)) {
            setTorrentStats(quickStats);
            if (torrentHasLocalBytes(quickStats)) {
              useStreamReady = false;
              setIsAvailableLocally(true);
              addDebugLog('info', '🔍 Vérification en cours — données locales OK, HLS local');
            } else {
              setIsAvailableLocally(false);
              if (!streamingTorrentActive) {
                addDebugLog(
                  'warning',
                  '🔍 Checking sans données locales — attente téléchargement (pas de lecteur HLS)',
                  { progress: quickStats.progress, files_available: quickStats.files_available },
                );
                setPlayStatus('downloading');
                setProgressMessage('Vérification / téléchargement en cours…');
                if (!isPlaying) {
                  progressPollIntervalRef.current = window.setInterval(() => {
                    pollTorrentProgress(torrent.infoHash!);
                  }, PROGRESS_POLL_INTERVAL_MS);
                  pollTorrentProgress(torrent.infoHash);
                }
                return;
              }
              useStreamReady = true;
              addDebugLog('info', '🔍 Checking sans données — stream-torrent (évite HLS 503)');
            }
          }
        } catch {
          /* ignore */
        }
      }
      if (useStreamReady && !getStreamingDownloadFull()) {
        const idx = selectedFile.index ?? 0;
        scheduleUpdateOnlyFilesWithRetry(torrent.infoHash, idx);
      }
      const ok = await waitForStreamReady(
                useStreamReady, torrent.infoHash, selectedFile,
        setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
      );
      if (!ok || isPlayCancelled()) {
        if (!isPlayCancelled()) setIsPlaying(false);
        return;
      }
      setPlayStatus('ready');
      setProgressMessage('Lancement de la lecture...');
      setIsPlaying(true);
      setShowInfo(false);
      stopProgressPolling();
      return;
      }
    }

    // PRIORITÉ 0.5: Média disponible en bibliothèque (fichier sur disque, torrent peut être absent du client) — charger depuis le chemin library puis lancer
    // Ne pas traiter comme « local » sans chemin bibliothèque réel ni média local_* (évite faux positifs → 404 / lecture cassée).
    const hasLibraryPath = !!(
      (typeof torrent.downloadPath === 'string' && torrent.downloadPath.trim()) ||
      (typeof (torrent as { filePath?: string | null }).filePath === 'string' &&
        String((torrent as { filePath?: string | null }).filePath).trim())
    );
    const isLocalHash = !!(torrent.infoHash && torrent.infoHash.startsWith('local_'));
    if (
      !emptyOrSparse &&
      isAvailableLocally &&
      hasInfoHash &&
      torrent.infoHash &&
      (hasLibraryPath || isLocalHash)
    ) {
      addDebugLog('info', '📚 Média disponible localement, chargement des fichiers depuis la bibliothèque...');
      const libraryVideos = await loadVideoFiles(torrent.infoHash);
      if (libraryVideos.length > 0) {
        addDebugLog('success', '✅ Fichiers trouvés depuis la bibliothèque, lancement de la lecture', {
          files_count: libraryVideos.length,
        });
        setVideoFiles(libraryVideos);
        setSelectedFile(libraryVideos[0]);
        await markStreamingIfActive();
        const okLib = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, torrent.infoHash!, libraryVideos[0],
          setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
        );
        if (!okLib || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
        setPlayStatus('ready');
        setProgressMessage('Lancement de la lecture...');
        setIsPlaying(true);
        setShowInfo(false);
        stopProgressPolling();
        return;
      }

      // Ancien garde-fou « torrent à 0% = sparse » : trop agressif (GET /torrents/{id}
      // sans stats/v1 renvoyait progress=0 alors que le fichier était complet).
      // Si loadVideoFiles n'a rien trouvé malgré isAvailableLocally, laisser tomber
      // vers téléchargement / stream-torrent plutôt que d'afficher SPARSE_OR_EMPTY.
      addDebugLog(
        'warning',
        'Bibliothèque marquée locale mais aucun fichier chargé — bascule téléchargement/stream'
      );
      setIsAvailableLocally(false);
    } else if (isAvailableLocally && !hasLibraryPath && !isLocalHash) {
      addDebugLog(
        'info',
        'isAvailableLocally sans chemin bibliothèque — bascule add/get torrent (pas de faux local)'
      );
      setIsAvailableLocally(false);
    }

    // PRIORITÉ 1: Vérifier si le torrent existe déjà dans le client (réessais si 404 temporaire).
    // Toujours tenter getTorrent d'abord — même pour les variantes sync/indexeur avec _externalLink
    // (id UUID/slug, pas forcément préfixe external_*).
    if (hasInfoHash && torrent.infoHash) {
      try {
        let stats = await clientApi.getTorrent(torrent.infoHash);
        const maxGetTorrentRetries = 3;
        for (let r = 0; !stats && r < maxGetTorrentRetries - 1; r++) {
          addDebugLog('info', `🔄 getTorrent 404, réessai ${r + 2}/${maxGetTorrentRetries}...`);
          await new Promise(resolve => setTimeout(resolve, 600));
          stats = await clientApi.getTorrent(torrent.infoHash);
        }
        if (stats) {
          addDebugLog('info', '✅ Torrent déjà présent dans le client, vérification des fichiers vidéo...', {
            state: stats.state,
            progress: `${(stats.progress * 100).toFixed(1)}%`,
          });
          
          const isCompleted = isTorrentReallyComplete(stats) || stats.state === 'completed' || stats.state === 'seeding';
          const isChecking = isTorrentCheckingState(stats.state);

          // Sparse connu : ne pas rejouer le chemin bibliothèque (boucle 422). Stream-torrent ou re-téléchargement.
          if (emptyOrSparse && streamingTorrentActive) {
            addDebugLog('info', 'Fichier sparse — lecture via stream-torrent (torrent déjà présent)');
            const videosSparse = videoFiles.length > 0 && selectedFile
              ? videoFiles
              : await loadVideoFiles(torrent.infoHash);
            const file = selectedFile || videosSparse[0];
            if (file) {
              if (videosSparse.length > 0) {
                setVideoFiles(videosSparse);
                setSelectedFile(file);
              }
              if (!getStreamingDownloadFull()) {
                scheduleUpdateOnlyFilesWithRetry(torrent.infoHash, file.index ?? 0);
              }
              await markStreamingIfActive();
              const okSparse = await waitForStreamReady(
                true,
                torrent.infoHash!,
                file,
                setProgressMessage,
                setPlayStatus,
                setErrorMessage,
                addDebugLog
              );
              if (!okSparse || isPlayCancelled()) {
                if (!isPlayCancelled()) setIsPlaying(false);
                return;
              }
              setPlayStatus('ready');
              setProgressMessage('Lancement de la lecture...');
              setIsPlaying(true);
              setShowInfo(false);
              stopProgressPolling();
              setTorrentStats(stats);
              return;
            }
          }

          // Après reboot : librqbit vérifie les pièces — les fichiers sont déjà sur disque.
          // Ne pas attendre la fin de la vérif ni passer par stream-torrent (indisponible en initializing).
          if (isChecking && !emptyOrSparse) {
            addDebugLog('info', '🔍 Torrent en vérification — lecture depuis le disque si possible…', {
              state: stats.state,
              progress: `${(stats.progress * 100).toFixed(1)}%`,
            });
            let videos: any[] = [];
            for (let retryCount = 0; retryCount < 5 && videos.length === 0; retryCount++) {
              videos = await loadVideoFiles(torrent.infoHash, retryCount);
              if (videos.length > 0) break;
              if (retryCount < 4) {
                await new Promise((resolve) => setTimeout(resolve, 800));
              }
            }
            if (videos.length > 0) {
              addDebugLog('success', '✅ Fichiers trouvés pendant la vérification — lecture locale', {
                files_count: videos.length,
              });
              setVideoFiles(videos);
              setSelectedFile(videos[0]);
              setIsAvailableLocally(true);
              await markStreamingIfActive();
              const okCheck = await waitForStreamReady(
                false,
                torrent.infoHash!,
                videos[0],
                setProgressMessage,
                setPlayStatus,
                setErrorMessage,
                addDebugLog,
              );
              if (!okCheck || isPlayCancelled()) {
                if (!isPlayCancelled()) setIsPlaying(false);
                return;
              }
              setPlayStatus('ready');
              setProgressMessage('Lancement de la lecture...');
              setIsPlaying(true);
              setShowInfo(false);
              stopProgressPolling();
              setTorrentStats(stats);
              return;
            }
            addDebugLog('warning', '⚠️ Vérification en cours, fichiers pas encore listables — attente…');
            setPlayStatus('downloading');
            setProgressMessage('Vérification des fichiers…');
            setTorrentStats(stats);
            progressPollIntervalRef.current = window.setInterval(() => {
              pollTorrentProgress(torrent.infoHash!);
            }, PROGRESS_POLL_INTERVAL_MS);
            pollTorrentProgress(torrent.infoHash);
            return;
          }

          // Si le torrent est complété, essayer de charger les fichiers avec plusieurs tentatives
          if (isCompleted && !emptyOrSparse) {
            let videos: any[] = [];
            let retryCount = 0;
            const maxRetries = 10;
            
            // Essayer de charger les fichiers plusieurs fois (les fichiers peuvent ne pas être immédiatement disponibles)
            while (videos.length === 0 && retryCount < maxRetries) {
              videos = await loadVideoFiles(torrent.infoHash, retryCount);
              if (videos.length > 0) {
                break;
              }
              if (retryCount < maxRetries - 1) {
                addDebugLog('info', `🔄 Fichiers non disponibles, réessai ${retryCount + 1}/${maxRetries}...`, {
                  state: stats.state,
                  progress: `${(stats.progress * 100).toFixed(1)}%`,
                });
                await new Promise(resolve => setTimeout(resolve, 1000));
              }
              retryCount++;
            }
            
            if (videos.length > 0) {
              addDebugLog('success', '✅ Fichiers vidéo trouvés, démarrage direct de la lecture', {
                files_count: videos.length,
                retries: retryCount,
              });
              setVideoFiles(videos);
              setSelectedFile(videos[0]);
              await markStreamingIfActive();
              const ok1 = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, torrent.infoHash!, videos[0],
                setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
              );
              if (!ok1) {
                setIsPlaying(false);
                return;
              }
              setPlayStatus('ready');
              setProgressMessage('Lancement de la lecture...');
              setIsPlaying(true);
              setShowInfo(false);
              stopProgressPolling();
              setTorrentStats(stats);
              return;
            } else {
              // Si le torrent est complété mais qu'aucun fichier n'est trouvé après plusieurs tentatives,
              // démarrer le polling pour attendre que les fichiers soient disponibles
              addDebugLog('warning', '⚠️ Torrent complété mais fichiers non disponibles, attente...', {
                state: stats.state,
                progress: `${(stats.progress * 100).toFixed(1)}%`,
              });
              setPlayStatus('downloading');
              setProgressMessage('Attente des fichiers...');
              setTorrentStats(stats);
              
              progressPollIntervalRef.current = window.setInterval(() => {
                pollTorrentProgress(torrent.infoHash!);
              }, PROGRESS_POLL_INTERVAL_MS);
              pollTorrentProgress(torrent.infoHash);
              return;
            }
          }
          
          // Si le torrent est en cours de téléchargement (pas une simple vérification post-reboot)
          if (!isChecking && stats.state !== 'completed' && stats.progress < 0.95) {
            addDebugLog('info', '⏳ Torrent en cours de téléchargement, démarrage du polling...', {
              state: stats.state,
              progress: `${(stats.progress * 100).toFixed(1)}%`,
            });
            setPlayStatus('downloading');
            setProgressMessage('Recherche de peers...');
            setTorrentStats(stats);
            
            progressPollIntervalRef.current = window.setInterval(() => {
              pollTorrentProgress(torrent.infoHash!);
            }, PROGRESS_POLL_INTERVAL_MS);
            pollTorrentProgress(torrent.infoHash);
            return;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isNetworkError =
          msg.includes('fetch') ||
          msg.includes('Failed to fetch') ||
          msg.includes('NetworkError') ||
          msg.includes('CONNECTION_REFUSED') ||
          msg.includes('ERR_CONNECTION_REFUSED') ||
          msg.includes('ECONNREFUSED') ||
          msg.includes('network');
        if (isNetworkError) {
          setPlayStatus('error');
          setErrorMessage('Serveur inaccessible. Vérifiez que le backend est démarré.');
          addDebugLog('error', '❌ Impossible de joindre le serveur', { error: msg });
          setIsPlaying(false);
          return;
        }
        // Le torrent n'existe pas encore, continuer avec le téléchargement
        addDebugLog('info', 'ℹ️ Torrent non trouvé dans le client, téléchargement nécessaire');
      }
    }

    // Torrent indexeur (sync DB ou external_*) pas encore dans le client : ajouter via .torrent / magnet.
    // Ne pas exiger id.startsWith('external_') — les variantes sync ont un id UUID/slug.
    if (hasExternalSource && hasInfoHash && torrent.infoHash) {
      addDebugLog('info', '🔍 Vérification des liens disponibles', {
        hasExternalLink: !!torrent._externalLink,
        externalLink: torrent._externalLink ? (torrent._externalLink.substring(0, 100) + '...') : null,
        hasExternalMagnetUri: !!torrent._externalMagnetUri,
        isMagnet: torrent._externalLink?.startsWith('magnet:') || false,
      });
      
      // PRIORITÉ 1: Vérifier si on a un fichier .torrent disponible (_externalLink qui n'est pas un magnet link)
      if (torrent._externalLink && torrent._externalLink.trim() && !torrent._externalLink.startsWith('magnet:')) {
        addDebugLog('info', '📥 Téléchargement du fichier .torrent depuis l\'API (contient les trackers)', {
          externalLink: torrent._externalLink,
          infoHash: torrent.infoHash,
        });
        
        setPlayStatus('adding');
        setProgressMessage('Téléchargement du fichier torrent...');

        try {
          // Télécharger le fichier .torrent via le backend comme proxy
          // (pour éviter les problèmes CORS avec les trackers externes comme C411)
          const baseUrl = serverApi.getServerUrl();
          const token = serverApi.getAccessToken();
          const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
          
          // Toujours utiliser le backend comme proxy pour éviter les problèmes CORS.
          // C411 : indexerTypeId + guid/infohash hex (pas l'id UI brut).
          const extParams = buildExternalDownloadParams(torrent as any);
          const indexerId = extParams.indexerId;
          const indexerName = extParams.indexerName;
          const guid = extParams.guid;
          const torrentIdFromVariant = extParams.torrentId;
          const indexerTypeIdFromVariant = extParams.indexerTypeId;
          const indexerIdParam = indexerId ? `&indexerId=${encodeURIComponent(indexerId)}` : '';
          const indexerNameParam = indexerName ? `&indexerName=${encodeURIComponent(indexerName)}` : '';
          const guidParam = guid ? `&guid=${encodeURIComponent(guid)}` : '';
          const torrentIdParam = torrentIdFromVariant ? `&torrentId=${encodeURIComponent(String(torrentIdFromVariant))}` : '';
          const indexerTypeIdParam = indexerTypeIdFromVariant ? `&indexerTypeId=${encodeURIComponent(indexerTypeIdFromVariant)}` : '';
          const infoHashQueryParam = extParams.infoHash
            ? `&infoHash=${encodeURIComponent(extParams.infoHash)}`
            : '';
          const downloadUrl = `${baseUrl}/api/torrents/external/download?url=${encodeURIComponent(torrent._externalLink)}&torrentName=${encodeURIComponent(torrent.name)}${indexerIdParam}${indexerNameParam}${guidParam}${torrentIdParam}${indexerTypeIdParam}${infoHashQueryParam}`;

          let response: Response;
          const ih = torrent.infoHash?.trim();
          if (ih) {
            const localTorrentUrl = `${baseUrl}/api/torrents/${encodeURIComponent(ih)}/download`;
            addDebugLog('info', '🔍 Tentative .torrent depuis la DB locale (évite rate limit indexer)', {
              localTorrentUrl,
            });
            const localRes = await fetch(localTorrentUrl, { headers });
            if (localRes.ok) {
              addDebugLog('success', '✅ .torrent servi depuis la DB locale, pas d’appel à l’indexer');
              response = localRes;
            } else {
              addDebugLog('info', '📥 Pas de .torrent en DB locale, proxy indexer', { status: localRes.status });
              addDebugLog('info', '📥 URL de téléchargement via proxy backend:', {
                downloadUrl,
                originalUrl: torrent._externalLink,
                indexerId,
                indexerName,
                guid,
              });
              response = await fetch(downloadUrl, { headers });
            }
          } else {
            addDebugLog('info', '📥 URL de téléchargement via proxy backend:', {
              downloadUrl,
              originalUrl: torrent._externalLink,
              indexerId,
              indexerName,
              guid,
            });
            response = await fetch(downloadUrl, { headers });
          }

          if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            const errorMsg = typeof errorData?.error === 'string' ? errorData.error : '';
            const isTorrentUnavailable = response.status === 404 || (response.status === 502 && (errorMsg.includes('indexer') || errorMsg.includes('404') || errorMsg.includes('indisponible')));
            // Si on a un magnet issu de la recherche (sync), l'utiliser en secours quand le .torrent est indisponible sur l'indexeur
            if (isTorrentUnavailable && (torrent._externalMagnetUri?.trim())) {
              addDebugLog('info', '📥 Fichier .torrent indisponible sur l\'indexeur, ajout via magnet (données de la recherche)', { hasMagnet: true });
              const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
              const downloadType = forStreaming ? undefined : resolveDownloadTypeHeader(torrent);
              const addResult = await clientApi.addMagnetLink(torrent._externalMagnetUri!, torrent.name, forStreaming, downloadType, undefined, undefined, buildIndexerOrigin(torrent));
              if (addResult.info_hash) {
                if (forStreaming) setStreamingInfoHash(addResult.info_hash);
                if (typeof torrent.tmdbId === 'number' && (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')) {
                  clientApi.bindDownloadToMedia(addResult.info_hash, torrent.tmdbId, torrent.tmdbType).catch(() => {});
                }
                setPlayStatus('adding');
                setProgressMessage('Récupération des métadonnées...');
                addDebugLog('info', '✅ Torrent ajouté via magnet (fallback), attente des métadonnées...', { infoHash: addResult.info_hash });

                let retryCount = 0;
                const maxRetries = 30;
                const checkMetadata = async () => {
                  try {
                    const stats = await clientApi.getTorrent(addResult.info_hash);
                    const hasMetadata = stats && stats.total_bytes > 0;
                    const files = await clientApi.getTorrentFiles(addResult.info_hash);
                    const hasFiles = files.length > 0;
                    if (hasMetadata || hasFiles) {
                      addDebugLog('success', '✅ Métadonnées disponibles', { total_bytes: stats?.total_bytes || 0, files_count: files.length });
                      setPlayStatus('downloading');
                      setProgressMessage('Recherche de peers...');
                      const videos = await loadVideoFiles(addResult.info_hash);
                      if (videos.length > 0) {
                        addDebugLog('success', '✅ Fichiers vidéo trouvés', { files_count: videos.length });
                        if (forStreaming && !getStreamingDownloadFull()) {
                          scheduleUpdateOnlyFilesWithRetry(addResult.info_hash, videos[0].index ?? 0);
                        }
                        setVideoFiles(videos);
                        setSelectedFile(videos[0]);
                        if (forStreaming) {
                          await markStreamingIfActive();
                          const okM = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, addResult.info_hash, videos[0],
                            setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
                          );
                          if (!okM || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
                          setPlayStatus('ready');
                          setProgressMessage('Lancement de la lecture...');
                          setIsPlaying(true);
                          setShowInfo(false);
                          stopProgressPolling();
                          return;
                        }
                        progressPollIntervalRef.current = window.setInterval(() => pollTorrentProgress(addResult.info_hash), PROGRESS_POLL_INTERVAL_MS);
                        pollTorrentProgress(addResult.info_hash);
                      } else if (retryCount < maxRetries) {
                        retryCount++;
                        setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                        setTimeout(checkMetadata, 1000);
                      } else {
                        setPlayStatus('downloading');
                        setProgressMessage('Recherche de peers...');
                        progressPollIntervalRef.current = window.setInterval(() => pollTorrentProgress(addResult.info_hash), PROGRESS_POLL_INTERVAL_MS);
                        pollTorrentProgress(addResult.info_hash);
                      }
                    } else if (retryCount < maxRetries) {
                      retryCount++;
                      setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                      setTimeout(checkMetadata, 1000);
                    } else {
                      setPlayStatus('downloading');
                      setProgressMessage('Recherche de peers...');
                      progressPollIntervalRef.current = window.setInterval(() => pollTorrentProgress(addResult.info_hash), PROGRESS_POLL_INTERVAL_MS);
                      pollTorrentProgress(addResult.info_hash);
                    }
                  } catch {
                    if (retryCount < maxRetries) {
                      retryCount++;
                      setTimeout(checkMetadata, 1000);
                    } else {
                      setPlayStatus('downloading');
                      progressPollIntervalRef.current = window.setInterval(() => pollTorrentProgress(addResult.info_hash), PROGRESS_POLL_INTERVAL_MS);
                      pollTorrentProgress(addResult.info_hash);
                    }
                  }
                };
                setTimeout(checkMetadata, 1000);
                return;
              }
            }
            if (isTorrentUnavailable) {
              setErrorMessage(errorMsg || 'Ce torrent n\'est plus disponible sur l\'indexeur. Choisissez une autre source.');
              setPlayStatus('idle');
              setProgressMessage('');
              setIsPlaying(false);
              return;
            }
            // Si l'API retourne un magnet link en cas d'erreur, l'utiliser
            if (errorData.isMagnet && errorData.magnetUri) {
              addDebugLog('info', '📥 L\'API a retourné un magnet link (fallback)', { magnetUri: errorData.magnetUri });
              const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
              const downloadType = forStreaming ? undefined : resolveDownloadTypeHeader(torrent);
              const addResult = await clientApi.addMagnetLink(errorData.magnetUri, torrent.name, forStreaming, downloadType, undefined, undefined, buildIndexerOrigin(torrent));
              if (addResult.info_hash) {
                if (forStreaming) setStreamingInfoHash(addResult.info_hash);
                if (typeof torrent.tmdbId === 'number' && (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')) {
                  clientApi.bindDownloadToMedia(addResult.info_hash, torrent.tmdbId, torrent.tmdbType).catch(() => {});
                }
                setPlayStatus('adding');
                setProgressMessage('Récupération des métadonnées...');
                addDebugLog('info', '✅ Torrent ajouté via magnet link, attente des métadonnées...', {
                  infoHash: addResult.info_hash,
                });

                let retryCount = 0;
                const maxRetries = 30;
                
                const checkMetadata = async () => {
                  try {
                    const stats = await clientApi.getTorrent(addResult.info_hash);
                    const hasMetadata = stats && stats.total_bytes > 0;
                    const files = await clientApi.getTorrentFiles(addResult.info_hash);
                    const hasFiles = files.length > 0;
                    
                    if (hasMetadata || hasFiles) {
                      addDebugLog('success', '✅ Métadonnées disponibles', {
                        total_bytes: stats?.total_bytes || 0,
                        files_count: files.length,
                      });
                      
                      setPlayStatus('downloading');
                      setProgressMessage('Recherche de peers...');
                      
                      const videos = await loadVideoFiles(addResult.info_hash);
                      if (videos.length > 0) {
                        addDebugLog('success', '✅ Fichiers vidéo trouvés', { files_count: videos.length });
                        if (forStreaming && !getStreamingDownloadFull()) {
                          scheduleUpdateOnlyFilesWithRetry(addResult.info_hash, videos[0].index ?? 0);
                        }
                        setVideoFiles(videos);
                        setSelectedFile(videos[0]);
                        if (forStreaming) {
                          await markStreamingIfActive();
                          const okM = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, addResult.info_hash, videos[0],
                            setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
                          );
                          if (!okM || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
                          setPlayStatus('ready');
                          setProgressMessage('Lancement de la lecture...');
                          setIsPlaying(true);
                          setShowInfo(false);
                          stopProgressPolling();
                          return;
                        }
                      }
                      
                      progressPollIntervalRef.current = window.setInterval(() => {
                        pollTorrentProgress(addResult.info_hash);
                      }, PROGRESS_POLL_INTERVAL_MS);
                      pollTorrentProgress(addResult.info_hash);
                    } else if (retryCount < maxRetries) {
                      retryCount++;
                      setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                      setTimeout(checkMetadata, 1000);
                    } else {
                      addDebugLog('warning', '⚠️ Timeout: Métadonnées non disponibles après 30 secondes');
                      setPlayStatus('downloading');
                      setProgressMessage('Recherche de peers...');
                      progressPollIntervalRef.current = window.setInterval(() => {
                        pollTorrentProgress(addResult.info_hash);
                      }, PROGRESS_POLL_INTERVAL_MS);
                      pollTorrentProgress(addResult.info_hash);
                    }
                  } catch (err) {
                    console.error('Erreur lors de la vérification des métadonnées:', err);
                    if (retryCount < maxRetries) {
                      retryCount++;
                      setTimeout(checkMetadata, 1000);
                    } else {
                      setPlayStatus('downloading');
                      setProgressMessage('Recherche de peers...');
                      progressPollIntervalRef.current = window.setInterval(() => {
                        pollTorrentProgress(addResult.info_hash);
                      }, PROGRESS_POLL_INTERVAL_MS);
                      pollTorrentProgress(addResult.info_hash);
                    }
                  }
                };
                
                setTimeout(checkMetadata, 500);
                return;
              }
            }
            throw new Error(errorData.error || `Erreur ${response.status} lors du téléchargement du fichier torrent`);
          }

          // Télécharger le fichier .torrent et l'ajouter
          const blob = await response.blob();
          
          // Vérifier que c'est un fichier torrent valide avant de l'ajouter
          const arrayBuffer = await blob.arrayBuffer();
          const uint8Array = new Uint8Array(arrayBuffer);
          
          addDebugLog('info', '📄 Vérification du fichier téléchargé:', {
            fileSize: blob.size,
            firstByte: uint8Array[0],
            contentType: response.headers.get('content-type'),
            expectedFirstByte: 0x64, // 'd' pour Bencode dictionary
            isTorrent: uint8Array.length > 0 && uint8Array[0] === 0x64,
            note: 'Le backend Rust gère tous les trackers (HTTP/HTTPS/WebSocket)',
          });
          
          // Vérifier que c'est un fichier torrent valide
          if (uint8Array.length === 0 || uint8Array[0] !== 0x64) {
            const firstBytes = String.fromCharCode(...uint8Array.slice(0, Math.min(100, uint8Array.length)));
            addDebugLog('error', '❌ Fichier téléchargé n\'est pas un torrent valide:', {
              size: uint8Array.length,
              firstByte: uint8Array[0],
              firstChars: firstBytes.substring(0, 100),
              isHTML: firstBytes.includes('<html') || firstBytes.includes('<!DOCTYPE'),
            });
            
            if (firstBytes.includes('<html') || firstBytes.includes('<!DOCTYPE')) {
              throw new Error('La réponse est une page HTML, pas un fichier torrent. L\'URL nécessite probablement une authentification C411 via l\'API Torznab.');
            } else {
              throw new Error(`Le fichier téléchargé n'est pas un fichier torrent valide. Premier octet: ${uint8Array[0]} (0x${uint8Array[0].toString(16)}), attendu: 100 (0x64, 'd' pour Bencode).`);
            }
          }
          
          const torrentFile = new File([blob], `${torrent.name}.torrent`, { type: 'application/x-bittorrent' });
          
          addDebugLog('success', '✅ Fichier .torrent téléchargé et validé, ajout au backend...', {
            fileSize: blob.size,
            infoHash: torrent.infoHash,
            firstByte: uint8Array[0],
          });
          
          setPlayStatus('adding');
          setProgressMessage('Ajout du fichier torrent...');
          
          const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
          const downloadType = forStreaming ? undefined : resolveDownloadTypeHeader(torrent);
          const addResult = await clientApi.addTorrentFile(torrentFile, forStreaming, downloadType, undefined, undefined, buildIndexerOrigin(torrent));
          if (addResult.info_hash) {
            if (forStreaming) setStreamingInfoHash(addResult.info_hash);
            if (typeof torrent.tmdbId === 'number' && (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')) {
              clientApi.bindDownloadToMedia(addResult.info_hash, torrent.tmdbId, torrent.tmdbType).catch(() => {});
            }
            setPlayStatus('downloading');
            setProgressMessage('Recherche de peers...');
            addDebugLog('success', '✅ Fichier .torrent ajouté avec succès au backend', {
              infoHash: addResult.info_hash,
              note: 'Le backend Rust gère tous les trackers (HTTP/HTTPS/WebSocket)',
            });
            
            // Les métadonnées sont généralement immédiatement disponibles avec un fichier .torrent
            const videos = await loadVideoFiles(addResult.info_hash);
            if (videos.length > 0) {
              if (forStreaming && !getStreamingDownloadFull()) {
                scheduleUpdateOnlyFilesWithRetry(addResult.info_hash, videos[0].index ?? 0);
              }
              addDebugLog('success', '✅ Fichiers vidéo trouvés', {
                files_count: videos.length,
              });
              setVideoFiles(videos);
              setSelectedFile(videos[0]);
              if (forStreaming) {
                await markStreamingIfActive();
                const okT = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, addResult.info_hash, videos[0],
                  setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
                );
                if (!okT || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
                setPlayStatus('ready');
                setProgressMessage('Lancement de la lecture...');
                setIsPlaying(true);
                setShowInfo(false);
                stopProgressPolling();
                return;
              }
            } else {
              // Même avec un fichier .torrent, parfois les fichiers ne sont pas immédiatement disponibles
              addDebugLog('info', '⏳ Fichiers vidéo non encore disponibles, démarrage du polling...');
            }
            
            progressPollIntervalRef.current = window.setInterval(() => {
              pollTorrentProgress(addResult.info_hash);
            }, PROGRESS_POLL_INTERVAL_MS);
            pollTorrentProgress(addResult.info_hash);
            
            return;
          }
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : String(error);
          addDebugLog('warning', '⚠️ Erreur lors du téléchargement du fichier .torrent, tentative avec magnet link...', {
            error: errorMsg,
          });
          // Continuer avec le magnet link en fallback
        }
      }
      
      // PRIORITÉ 2: magnet (direct) ou construction depuis infoHash.
      // C411 est privé : un magnet nu (sans announce/passkey) ne trouve aucun peer → on refuse ce fallback.
      const magnetUri = torrent._externalMagnetUri || 
        (torrent._externalLink && torrent._externalLink.startsWith('magnet:') 
          ? torrent._externalLink 
          : null);
      const c411TypeId = buildExternalDownloadParams(torrent as any).indexerTypeId;
      const bareMagnetBlocked = !magnetUri && shouldAvoidBareMagnetFallback(c411TypeId);
      
      if ((magnetUri || torrent.infoHash) && !bareMagnetBlocked) {
        addDebugLog('info', '🔨 Utilisation ou construction du magnet link (fallback)', {
          infoHash: torrent.infoHash,
          hasMagnet: !!magnetUri,
        });
        const constructedMagnet = magnetUri || `magnet:?xt=urn:btih:${torrent.infoHash}&dn=${encodeURIComponent(torrent.name || 'Unknown')}`;
        
        setPlayStatus('adding');
        setProgressMessage('Ajout du torrent via magnet...');

        try {
          const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
          const downloadType = forStreaming ? undefined : resolveDownloadTypeHeader(torrent);
          const addResult = await clientApi.addMagnetLink(constructedMagnet, torrent.name, forStreaming, downloadType, undefined, undefined, buildIndexerOrigin(torrent));
          if (addResult.info_hash) {
            if (forStreaming) setStreamingInfoHash(addResult.info_hash);
            if (typeof torrent.tmdbId === 'number' && (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')) {
              clientApi.bindDownloadToMedia(addResult.info_hash, torrent.tmdbId, torrent.tmdbType).catch(() => {});
            }
            setPlayStatus('adding');
            setProgressMessage('Récupération des métadonnées...');
            addDebugLog('info', '✅ Torrent ajouté, attente des métadonnées...', {
              infoHash: addResult.info_hash,
            });

            // Attendre que les métadonnées soient disponibles avant de démarrer le polling
            // Réessayer toutes les secondes jusqu'à ce que les fichiers soient disponibles
            let retryCount = 0;
            const maxRetries = 30; // 30 secondes maximum
            
            const checkMetadata = async () => {
              try {
                const stats = await clientApi.getTorrent(addResult.info_hash);
                
                // Vérifier si les métadonnées sont disponibles (total_bytes > 0 ou fichiers disponibles)
                const hasMetadata = stats && stats.total_bytes > 0;
                const files = await clientApi.getTorrentFiles(addResult.info_hash);
                const hasFiles = files.length > 0;
                
                if (hasMetadata || hasFiles) {
                  // Les métadonnées sont disponibles, essayer de charger les fichiers
                  addDebugLog('success', '✅ Métadonnées disponibles', {
                    total_bytes: stats?.total_bytes || 0,
                    files_count: files.length,
                    hasMetadata,
                    hasFiles,
                  });
                  
                  setPlayStatus('downloading');
                  setProgressMessage('Recherche de peers...');
                  
                  // Essayer de charger les fichiers (peut prendre un peu de temps si pas encore prêts)
                  const videos = await loadVideoFiles(addResult.info_hash);
                  if (videos.length > 0) {
                    if (forStreaming && !getStreamingDownloadFull()) {
                      scheduleUpdateOnlyFilesWithRetry(addResult.info_hash, videos[0].index ?? 0);
                    }
                    addDebugLog('success', '✅ Fichiers vidéo trouvés', {
                      files_count: videos.length,
                    });
                    setVideoFiles(videos);
                    setSelectedFile(videos[0]);
                    if (forStreaming) {
                      await markStreamingIfActive();
                      const okMag = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, addResult.info_hash, videos[0],
                        setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
                      );
                      if (!okMag || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
                      setPlayStatus('ready');
                      setProgressMessage('Lancement de la lecture...');
                      setIsPlaying(true);
                      setShowInfo(false);
                      stopProgressPolling();
                      return;
                    }
                  } else if (hasFiles) {
                    // On a des fichiers mais pas encore de vidéo, réessayer après 1 seconde
                    addDebugLog('info', '⏳ Fichiers disponibles mais pas encore de vidéo, réessai...', {
                      files_count: files.length,
                    });
                    if (retryCount < maxRetries) {
                      retryCount++;
                      setTimeout(checkMetadata, 1000);
                      return;
                    }
                  }
                  
                  // Démarrer le polling
                  progressPollIntervalRef.current = window.setInterval(() => {
                    pollTorrentProgress(addResult.info_hash);
                  }, PROGRESS_POLL_INTERVAL_MS);
                  pollTorrentProgress(addResult.info_hash);
                } else if (retryCount < maxRetries) {
                  // Pas encore de métadonnées, réessayer
                  retryCount++;
                  const remaining = maxRetries - retryCount;
                  setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                  addDebugLog('info', `⏳ En attente des métadonnées... (${retryCount}/${maxRetries})`, {
                    infoHash: addResult.info_hash,
                    peers: stats?.peers_connected || 0,
                  });
                  setTimeout(checkMetadata, 1000);
                } else {
                  // Timeout après 30 secondes
                  addDebugLog('warning', '⚠️ Timeout: Métadonnées non disponibles après 30 secondes, démarrage du polling quand même', {
                    infoHash: addResult.info_hash,
                    total_bytes: stats?.total_bytes || 0,
                    peers: stats?.peers_connected || 0,
                  });
                  setPlayStatus('downloading');
                  setProgressMessage('Recherche de peers...');
                  // Démarrer le polling quand même, il pourra récupérer les fichiers plus tard
                  progressPollIntervalRef.current = window.setInterval(() => {
                    pollTorrentProgress(addResult.info_hash);
                  }, PROGRESS_POLL_INTERVAL_MS);
                  pollTorrentProgress(addResult.info_hash);
                }
              } catch (err) {
                console.error('Erreur lors de la vérification des métadonnées:', err);
                if (retryCount < maxRetries) {
                  retryCount++;
                  setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                  setTimeout(checkMetadata, 1000);
                } else {
                  // En cas d'erreur, démarrer le polling quand même
                  addDebugLog('warning', '⚠️ Erreur après 30 secondes, démarrage du polling quand même', {
                    error: err instanceof Error ? err.message : String(err),
                  });
                  setPlayStatus('downloading');
                  setProgressMessage('Recherche de peers...');
                  progressPollIntervalRef.current = window.setInterval(() => {
                    pollTorrentProgress(addResult.info_hash);
                  }, PROGRESS_POLL_INTERVAL_MS);
                  pollTorrentProgress(addResult.info_hash);
                }
              }
            };
            
            // Démarrer la vérification des métadonnées
            setTimeout(checkMetadata, 500);
            
            return;
          }
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : String(error);
          addDebugLog('error', 'Erreur lors de l\'ajout du torrent via infoHash', errorMsg);
          setPlayStatus('error');
          setErrorMessage(errorMsg);
          setIsPlaying(false);
          return;
        }
      } else if (bareMagnetBlocked) {
        const msg =
          'Impossible de récupérer le fichier .torrent C411. Vérifiez la clé API Torznab de l\'indexer (Paramètres > Indexers), puis relancez une synchronisation. Un magnet sans trackers privés ne fonctionne pas sur C411.';
        addDebugLog('error', msg, { indexerTypeId: c411TypeId, infoHash: torrent.infoHash });
        setPlayStatus('error');
        setErrorMessage(msg);
        setIsPlaying(false);
        return;
      }
    }

    // Si on a déjà un infoHash (torrent local ou déjà ajouté), vérifier d'abord si les fichiers vidéo existent.
    // Les sources indexeur viennent d'être tentées plus haut si absentes du client.
    if (hasInfoHash && torrent.infoHash && !hasExternalSource) {
      // Détecter si c'est un média local
      const isLocalMedia = torrent.infoHash.startsWith('local_');
      
      addDebugLog('info', '✅ InfoHash disponible, vérification des fichiers vidéo...');
      
      const videos = await loadVideoFiles(torrent.infoHash);
      if (videos.length > 0) {
        addDebugLog('success', '✅ Fichiers vidéo trouvés, démarrage direct de la lecture', {
          files_count: videos.length,
          isLocalMedia,
        });
        setVideoFiles(videos);
        setSelectedFile(videos[0]);
        await markStreamingIfActive();
        if (!isLocalMedia) {
          const okH = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, torrent.infoHash!, videos[0],
            setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
          );
          if (!okH || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
        }
        setPlayStatus('ready');
        setProgressMessage('Lancement de la lecture...');
        setIsPlaying(true);
        setShowInfo(false);
        stopProgressPolling();
        
        // Pour les médias locaux, ne pas essayer de récupérer les stats depuis l'API
        if (!isLocalMedia) {
          try {
            const stats = await clientApi.getTorrent(torrent.infoHash);
            if (stats) {
              setTorrentStats(stats);
            }
          } catch (err) {
            // Ignorer les erreurs
          }
        }
        
        return;
      }
      
      // Si pas de fichiers, vérifier l'état du torrent (sauf pour les médias locaux)
      if (!isLocalMedia) {
        try {
        const stats = await clientApi.getTorrent(torrent.infoHash);
        if (stats) {
          addDebugLog('success', '✅ Torrent trouvé dans le client', {
            state: stats.state,
            progress: `${(stats.progress * 100).toFixed(1)}%`,
          });
          setTorrentStats(stats);

          if (isTorrentReallyComplete(stats) || stats.state === 'seeding' || stats.state === 'completed') {
            addDebugLog('info', '📚 Torrent terminé, chargement des fichiers vidéo...');
            const videos2 = await loadVideoFiles(torrent.infoHash);
            if (videos2.length > 0) {
              setVideoFiles(videos2);
              setSelectedFile(videos2[0]);
              await markStreamingIfActive();
              const ok2 = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, torrent.infoHash!, videos2[0],
                setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
              );
              if (!ok2) {
                setIsPlaying(false);
                return;
              }
              setPlayStatus('ready');
              setProgressMessage('Lancement de la lecture...');
              setIsPlaying(true);
              setShowInfo(false);
              stopProgressPolling();
              return;
            }
          }

          // Vérification post-reboot : lecture locale seulement si des octets sont vraiment là.
          // getTorrentFiles peut lister les fichiers à 0 % → HLS local = 503 / buffer stall.
          if (isTorrentCheckingState(stats.state) && !emptyOrSparse) {
            if (torrentHasLocalBytes(stats)) {
              addDebugLog('info', '🔍 Vérification en cours — données locales détectées, HLS…');
              const videosCheck = await loadVideoFiles(torrent.infoHash);
              if (videosCheck.length > 0) {
                setVideoFiles(videosCheck);
                setSelectedFile(videosCheck[0]);
                setIsAvailableLocally(true);
                await markStreamingIfActive();
                const okCheck2 = await waitForStreamReady(
                  false,
                  torrent.infoHash!,
                  videosCheck[0],
                  setProgressMessage,
                  setPlayStatus,
                  setErrorMessage,
                  addDebugLog,
                );
                if (!okCheck2) {
                  setIsPlaying(false);
                  return;
                }
                setPlayStatus('ready');
                setProgressMessage('Lancement de la lecture...');
                setIsPlaying(true);
                setShowInfo(false);
                stopProgressPolling();
                return;
              }
            }
            addDebugLog('info', '🔍 Checking sans octets locaux — attente (pas de HLS 503)', {
              progress: stats.progress,
              files_available: stats.files_available,
              downloaded_bytes: stats.downloaded_bytes,
            });
            setIsAvailableLocally(false);
            setPlayStatus('downloading');
            setProgressMessage('Vérification des fichiers…');
            if (!isPlaying) {
              progressPollIntervalRef.current = window.setInterval(() => {
                pollTorrentProgress(torrent.infoHash!);
              }, PROGRESS_POLL_INTERVAL_MS);
              pollTorrentProgress(torrent.infoHash);
            }
            return;
          }

          // Si le torrent est en cours de téléchargement
          if (
            !isTorrentCheckingState(stats.state) &&
            stats.state !== 'completed' &&
            stats.progress < 0.95 &&
            !isPlaying
          ) {
            setPlayStatus('downloading');
            setProgressMessage('Recherche de peers...');

            await loadVideoFiles(torrent.infoHash);

            if (!isPlaying) {
              progressPollIntervalRef.current = window.setInterval(() => {
                pollTorrentProgress(torrent.infoHash!);
              }, PROGRESS_POLL_INTERVAL_MS);
              pollTorrentProgress(torrent.infoHash);
            }
            return;
          }
        }
      } catch (err) {
        addDebugLog('info', 'Torrent non trouvé dans le client, continuation avec la logique normale');
      }
      }
    }

    // Magnet (avec ou sans infoHash) : fallback si le torrent n'est pas encore dans le client
    // et que l'ajout via fichier .torrent n'a pas abouti / n'était pas possible.
    const magnetUri = torrent._externalMagnetUri || (torrent._externalLink?.startsWith('magnet:') ? torrent._externalLink : null);
    if (magnetUri) {
      setPlayStatus('adding');
      setProgressMessage('Ajout du lien magnet...');
      addDebugLog('info', 'Utilisation du magnet link direct');

      try {
        const forStreaming = await resolveStreamingActiveOnce(streamingTorrentActive, streamingCache);
        const downloadType = forStreaming ? undefined : resolveDownloadTypeHeader(torrent);
        const addResult = await clientApi.addMagnetLink(magnetUri, torrent.name, forStreaming, downloadType, undefined, undefined, buildIndexerOrigin(torrent));
        if (addResult.info_hash) {
          if (forStreaming) setStreamingInfoHash(addResult.info_hash);
          if (typeof torrent.tmdbId === 'number' && (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')) {
            clientApi.bindDownloadToMedia(addResult.info_hash, torrent.tmdbId, torrent.tmdbType).catch(() => {});
          }
          setPlayStatus('adding');
          setProgressMessage('Récupération des métadonnées...');
          addDebugLog('info', '✅ Torrent ajouté, attente des métadonnées...', {
            infoHash: addResult.info_hash,
          });

          // Attendre que les métadonnées soient disponibles
          let retryCount = 0;
          const maxRetries = 30;
          
          const checkMetadata = async () => {
            try {
              const stats = await clientApi.getTorrent(addResult.info_hash);
              
              // Vérifier si les métadonnées sont disponibles (total_bytes > 0 ou fichiers disponibles)
              const hasMetadata = stats && stats.total_bytes > 0;
              const files = await clientApi.getTorrentFiles(addResult.info_hash);
              const hasFiles = files.length > 0;
              
              if (hasMetadata || hasFiles) {
                // Les métadonnées sont disponibles, essayer de charger les fichiers
                addDebugLog('success', '✅ Métadonnées disponibles', {
                  total_bytes: stats?.total_bytes || 0,
                  files_count: files.length,
                  hasMetadata,
                  hasFiles,
                });
                
                setPlayStatus('downloading');
                setProgressMessage('Recherche de peers...');
                
                // Essayer de charger les fichiers (peut prendre un peu de temps si pas encore prêts)
                const videos = await loadVideoFiles(addResult.info_hash);
                if (videos.length > 0) {
                  if (forStreaming && !getStreamingDownloadFull()) {
                    scheduleUpdateOnlyFilesWithRetry(addResult.info_hash, videos[0].index ?? 0);
                  }
                  addDebugLog('success', '✅ Fichiers vidéo trouvés', {
                    files_count: videos.length,
                  });
                  setVideoFiles(videos);
                  setSelectedFile(videos[0]);
                  if (forStreaming) {
                    await markStreamingIfActive();
                    const okC = await waitForStreamReady(
                streamingTorrentActive && !isAvailableLocally, addResult.info_hash, videos[0],
                      setProgressMessage, setPlayStatus, setErrorMessage, addDebugLog
                    );
                    if (!okC || isPlayCancelled()) { if (!isPlayCancelled()) setIsPlaying(false); return; }
                    setPlayStatus('ready');
                    setProgressMessage('Lancement de la lecture...');
                    setIsPlaying(true);
                    setShowInfo(false);
                    stopProgressPolling();
                    return;
                  }
                } else if (hasFiles) {
                  // On a des fichiers mais pas encore de vidéo, réessayer après 1 seconde
                  addDebugLog('info', '⏳ Fichiers disponibles mais pas encore de vidéo, réessai...', {
                    files_count: files.length,
                  });
                  if (retryCount < maxRetries) {
                    retryCount++;
                    setTimeout(checkMetadata, 1000);
                    return;
                  }
                }
                
                progressPollIntervalRef.current = window.setInterval(() => {
                  pollTorrentProgress(addResult.info_hash);
                }, PROGRESS_POLL_INTERVAL_MS);
                pollTorrentProgress(addResult.info_hash);
              } else if (retryCount < maxRetries) {
                // Pas encore de métadonnées, réessayer
                retryCount++;
                setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                addDebugLog('info', `⏳ En attente des métadonnées... (${retryCount}/${maxRetries})`, {
                  infoHash: addResult.info_hash,
                  peers: stats?.peers_connected || 0,
                });
                setTimeout(checkMetadata, 1000);
              } else {
                // Timeout après 30 secondes
                addDebugLog('warning', '⚠️ Timeout: Métadonnées non disponibles après 30 secondes, démarrage du polling quand même', {
                  infoHash: addResult.info_hash,
                  total_bytes: stats?.total_bytes || 0,
                  peers: stats?.peers_connected || 0,
                });
                setPlayStatus('downloading');
                setProgressMessage('Recherche de peers...');
                progressPollIntervalRef.current = window.setInterval(() => {
                  pollTorrentProgress(addResult.info_hash);
                }, PROGRESS_POLL_INTERVAL_MS);
                pollTorrentProgress(addResult.info_hash);
              }
            } catch (err) {
              console.error('Erreur lors de la vérification des métadonnées:', err);
              if (retryCount < maxRetries) {
                retryCount++;
                setProgressMessage(`Récupération des métadonnées... (${retryCount}/${maxRetries})`);
                setTimeout(checkMetadata, 1000);
              } else {
                // En cas d'erreur, démarrer le polling quand même
                addDebugLog('warning', '⚠️ Erreur après 30 secondes, démarrage du polling quand même', {
                  error: err instanceof Error ? err.message : String(err),
                });
                setPlayStatus('downloading');
                setProgressMessage('Recherche de peers...');
                progressPollIntervalRef.current = window.setInterval(() => {
                  pollTorrentProgress(addResult.info_hash);
                }, PROGRESS_POLL_INTERVAL_MS);
                pollTorrentProgress(addResult.info_hash);
              }
            }
          };
          
          setTimeout(checkMetadata, 500);
        } else {
          throw new Error('Aucun infoHash retourné après ajout du magnet link');
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        addDebugLog('error', 'Erreur lors de l\'ajout du magnet link', errorMsg);
        setPlayStatus('error');
        setErrorMessage(errorMsg);
        setIsPlaying(false);
      }
    } else if (torrent.infoHash) {
      // Torrent local - vérifier si disponible localement (sauf sparse : forcer erreur → recovery parent)
      if (!emptyOrSparse && isAvailableLocally) {
        addDebugLog('info', '📚 Torrent disponible localement, utilisation directe');
        setPlayStatus('ready');
        setProgressMessage('Chargement depuis la bibliothèque locale...');
        const videos = await loadVideoFiles(torrent.infoHash);
        if (videos.length > 0) {
          setVideoFiles(videos);
          setSelectedFile(videos[0]);
          await markStreamingIfActive();
          setTimeout(() => {
            setIsPlaying(true);
            setShowInfo(false);
          }, 500);
        } else {
          setPlayStatus('error');
          setErrorMessage('Aucun fichier vidéo trouvé dans le torrent');
          setIsPlaying(false);
        }
      } else {
        setPlayStatus('error');
        setErrorMessage(
          emptyOrSparse
            ? 'SPARSE_OR_EMPTY: Fichier local vide — retéléchargement requis.'
            : 'Le torrent n\'est pas disponible. Vérifiez qu\'il est bien téléchargé.'
        );
        setIsPlaying(false);
      }
    } else {
      setPlayStatus('error');
      setErrorMessage('Ce torrent ne peut pas être streamé. Aucun lien disponible.');
      setIsPlaying(false);
    }
  };
}
