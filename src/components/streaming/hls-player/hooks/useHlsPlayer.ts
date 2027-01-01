import { useState, useEffect, useRef } from 'preact/hooks';
import { useI18n } from '../../../../lib/i18n/useI18n';
import { useHlsLoader } from './useHlsLoader';
import { usePlayerConfig } from '../../player-shared/hooks/usePlayerConfig';
import { clientApi } from '../../../../lib/client/api';
import { serverApi } from '../../../../lib/client/server-api';
import {
  savePlaybackPosition,
  savePlaybackPositionByMedia,
  markEpisodeWatched,
} from '../../../../lib/streaming/torrent-storage';
import { getOrCreateDeviceId } from '../../../../lib/utils/device-id';
import { emitPlaybackStep } from '../../player-core/observability/playbackEvents';
import { minBufferAfterSeekSec } from '../../player-core/policies/SeekPolicy';
import { buildProxyUrl, normalizeStreamPath } from '../../player-core/utils/buildStreamUrl';
import {
  getEngineBufferAhead,
  hasMediaPlaybackStarted,
  minBufferBeforePlaySec,
  canRevealPlayback,
} from '../../player-shared/utils/bufferMetrics';
import { getNetworkPlaybackProfile } from '../../../../lib/streaming/networkPlaybackProfile';
import { armHlsQualityLadder, pinHlsToLowestLevel } from '../../../../lib/streaming/hlsQualityLadder';
import { isUhdQualityAttempt } from '../../../../lib/streaming/uhdPlaybackFallback';
import { isTVPlatform, isWebOSTV } from '../../../../lib/utils/device-detection';
import { isVideoFilePath } from '../../../../lib/streaming/videoFilePath';

interface UseHlsPlayerProps {
  src: string;
  infoHash?: string;
  fileName: string;
  torrentId?: string;
  filePath?: string;
  /** Pour sauvegarder la position par média (tmdb), reprise même avec un autre info_hash */
  tmdbId?: number;
  tmdbType?: 'movie' | 'tv';
  /** Série : saison / épisode / id variante — sauvegarde reprise + marquage « vu » */
  seriesSeason?: number;
  seriesEpisode?: number;
  variantId?: string;
  startFromBeginning: boolean;
  /** Position explicite (ex. ?t= dashboard) — prioritaire sur le localStorage. */
  initialSeekSeconds?: number | null;
  onError?: (error: Error) => void;
  onLoadingChange?: (loading: boolean) => void;
  canAutoPlay?: () => boolean;
  onDurationChange?: (duration: number) => void;
  /** URL du backend de stream (ex. bibliothèque ami). Évite les reconstructions implicites via getServerUrl(). */
  baseUrl?: string;
  /** Flux distant (bibliothèque partagée) : buffer plus grand et timeouts augmentés pour limiter les stalls. */
  isRemoteStream?: boolean;
  /** Quand défini, les URLs HLS passent par le proxy local /api/remote-stream/proxy. */
  streamBackendUrl?: string | null;
  /** Appelé quand le serveur a arrêté d'autres transcodages pour libérer de la place (en-tête X-Transcodings-Evicted). */
  onTranscodingsEvicted?: (count: number) => void;
  /** Hauteur max en pixels pour le transcode (720, 480, 360). null/undefined = résolution source. */
  maxHeight?: number | null;
  /** Index piste audio source (0 = première). */
  audioIndex?: number | null;
  /** 4K / auto : le parent bascule en 1080p (retour true = ne pas afficher l’erreur). */
  onUhdStartFailed?: (reason: 'media' | 'fatal') => boolean;
  /** Quand true, src est l'URL stream-torrent : utiliser src tel quel pour HLS. */
  useStreamTorrentUrl?: boolean;
}

/** En-deçà, on ne sauvegarde pas la position (démarrage / reprise pas encore appliquée). */
const MIN_SAVE_POSITION_SECONDS = 3;
/** Rechargements max d'une playlist seek qui ne contient pas le point de reprise. */
const MAX_SEEK_NOT_COVERED_RELOADS = 10;

/**
 * La playlist chargée après un reload `seek=` peut-elle contenir `seekSeconds` ?
 * Côté serveur, le segment N couvre ≈ [N·T, (N+1)·T) (T = TARGETDURATION, grille fixe).
 * Un serveur antérieur au correctif « reprise à froid » pouvait répondre 200 avec une playlist
 * depuis 0 (3 segments) pour seek=722 : appliquer le seek dessus bloque la reprise.
 * Indéterminé ou playlist terminée (VOD / ENDLIST) → true (ne rien bloquer).
 */
function levelReachesSeekTarget(details: any, seekSeconds: number): boolean {
  if (!details || details.live === false) return true;
  const endSN = Number(details.endSN);
  const targetDuration = Number(details.targetduration);
  if (!Number.isFinite(endSN) || !Number.isFinite(targetDuration) || targetDuration <= 0) {
    return true;
  }
  return (endSN + 2) * targetDuration >= seekSeconds;
}

export function useHlsPlayer({
  src,
  infoHash,
  fileName,
  torrentId,
  filePath,
  tmdbId,
  tmdbType,
  seriesSeason,
  seriesEpisode,
  variantId,
  startFromBeginning,
  initialSeekSeconds = null,
  onError,
  onLoadingChange,
  canAutoPlay,
  onDurationChange,
  baseUrl: baseUrlProp,
  isRemoteStream = false,
  streamBackendUrl,
  onTranscodingsEvicted,
  maxHeight,
  audioIndex,
  onUhdStartFailed,
  useStreamTorrentUrl: useStreamTorrentUrlProp,
}: UseHlsPlayerProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [playbackStarted, setPlaybackStarted] = useState(false);
  /** Position (s) à laquelle la lecture a repris automatiquement (null = départ au début). */
  const [resumedFromSeconds, setResumedFromSeconds] = useState<number | null>(null);
  const [pendingSeekPosition, setPendingSeekPosition] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** Message d’overlay pendant les retries 503 (ex. « Préparation de la lecture en cours… ») */
  const [loadingStatusMessage, setLoadingStatusMessage] = useState<string | null>(null);
  const currentSrcRef = useRef<string | null>(null);
  const hasStartedPlayingRef = useRef(false);
  const blobUrlRef = useRef<string | null>(null);
  const retryCountRef = useRef(0);
  const maxRetries = 10; // Maximum 10 tentatives
  const retryTimeoutRef = useRef<number | null>(null);
  // Jellyfin handleHlsJsMediaError: debounce pour recoverMediaError / swapAudioCodec
  const recoverDecodingErrorDateRef = useRef<number>(0);
  const recoverSwapAudioCodecDateRef = useRef<number>(0);
  const previousFilePathRef = useRef<string | null>(null);
  const previousInfoHashRef = useRef<string | null>(null);
  const hlsFileIdRef = useRef<string | null>(null);
  const activeVideoRegisteredRef = useRef(false);
  const fileIdPollTimeoutRef = useRef<number | null>(null);
  // Refs pour les callbacks et configs qui changent mais ne doivent pas déclencher de réinitialisation
  const onErrorRef = useRef(onError);
  const onUhdStartFailedRef = useRef(onUhdStartFailed);
  const maxHeightRef = useRef(maxHeight);
  const onLoadingChangeRef = useRef(onLoadingChange);
  const onTranscodingsEvictedRef = useRef(onTranscodingsEvicted);
  const canAutoPlayRef = useRef(canAutoPlay);
  const startFromBeginningRef = useRef(startFromBeginning);
  const initialSeekSecondsRef = useRef(initialSeekSeconds);
  const torrentIdRef = useRef(torrentId);
  const tmdbIdRef = useRef(tmdbId);
  const tmdbTypeRef = useRef(tmdbType);
  const seriesSeasonRef = useRef(seriesSeason);
  const seriesEpisodeRef = useRef(seriesEpisode);
  const variantIdRef = useRef(variantId);
  const onDurationChangeRef = useRef(onDurationChange);
  const totalDurationRef = useRef<number>(0);
  const apiDurationRef = useRef<number>(0);
  /** Seek à appliquer après le prochain chargement de manifest (reload avec seek=) */
  const pendingSeekRef = useRef<number>(0);
  /** Reprendre la lecture après un reload seek si on était déjà en play. */
  const resumePlaybackAfterSeekRef = useRef(false);
  const reloadWithSeekRef = useRef<((seekSeconds: number) => void) | null>(null);
  /** reloadWithSeek(0) en cours : au LEVEL_LOADED, repartir de 0 (et non du « live edge » EVENT). */
  const restartFromZeroRef = useRef(false);
  const restartPrevStartPositionRef = useRef<number | null>(null);
  /** URL du dernier reloadWithSeek (pour retry si 503) */
  const seekLoadUrlRef = useRef<string | null>(null);
  const seekLoadRetryCountRef = useRef<number>(0);
  /** Rechargements d'une playlist seek reçue en 200 mais ne contenant pas le point de reprise */
  const seekNotCoveredRetryCountRef = useRef<number>(0);
  const seekFallbackTriedRef = useRef<boolean>(false);
  /** Restauration playlist progressive après 503 sur fallback : retries dédiés */
  const restoringProgressiveRef = useRef<boolean>(false);
  /** Référence vers la logique de cleanup complète (save + unregister + destroy) pour stopBuffer */
  const fullCleanupRef = useRef<(() => void) | null>(null);
  const progressiveRestoreRetryCountRef = useRef<number>(0);
  /** 404 sur un segment (progressive) : retry par rechargement de la playlist */
  const segment404RetryCountRef = useRef<number>(0);
  /** 503 sur rechargement de niveau (même URL seek) après un Seek OK : retries avant d’afficher l’erreur */
  const levelReload503RetryCountRef = useRef<number>(0);
  const seekVerifyTimeoutRef = useRef<number | null>(null);
  /** 503 sur chargement initial (tous flux) : retries avant d'afficher l'erreur */
  const initialLoad503RetryCountRef = useRef<number>(0);
  /** Timer : après une pause prolongée, désenregistrer la vidéo pour libérer les ressources côté serveur */
  const pauseUnregisterTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** webOS : lecture HLS native (sans MSE). Évite de réinit quand hls.js finit de charger. */
  const nativeTvActiveRef = useRef(false);
  const nativeTvFailedRef = useRef(false);

  /** Délai après lequel une vidéo en pause est désenregistrée (libère transcodage + cache serveur) */
  const PAUSE_UNREGISTER_DELAY_MS = 60 * 1000; // 60 s

  const swallowFatalIfUhdFallback = (reason: 'media' | 'fatal', hlsInstance: { destroy?: () => void } | null): boolean => {
    if (!isUhdQualityAttempt(maxHeightRef.current)) return false;
    if (onUhdStartFailedRef.current?.(reason) !== true) return false;
    setError(null);
    setIsLoading(true);
    try {
      hlsInstance?.destroy?.();
    } catch {
      /* ignore */
    }
    hlsRef.current = null;
    return true;
  };

  // Mettre à jour les refs quand les props changent (sans déclencher de réinitialisation)
  useEffect(() => {
    onErrorRef.current = onError;
    onUhdStartFailedRef.current = onUhdStartFailed;
    maxHeightRef.current = maxHeight;
    onLoadingChangeRef.current = onLoadingChange;
    onTranscodingsEvictedRef.current = onTranscodingsEvicted;
    canAutoPlayRef.current = canAutoPlay;
    startFromBeginningRef.current = startFromBeginning;
    initialSeekSecondsRef.current = initialSeekSeconds;
    torrentIdRef.current = torrentId;
    tmdbIdRef.current = tmdbId;
    tmdbTypeRef.current = tmdbType;
    seriesSeasonRef.current = seriesSeason;
    seriesEpisodeRef.current = seriesEpisode;
    variantIdRef.current = variantId;
    onDurationChangeRef.current = onDurationChange;
  }, [onError, onUhdStartFailed, maxHeight, onLoadingChange, canAutoPlay, startFromBeginning, initialSeekSeconds, torrentId, tmdbId, tmdbType, seriesSeason, seriesEpisode, variantId, onDurationChange]);

  const { hlsLoaded, error: loaderError } = useHlsLoader();
  const playerConfig = usePlayerConfig();
  const tvRuntime =
    typeof window !== 'undefined' && (isWebOSTV() || isTVPlatform());
  const playerRuntimeReady = tvRuntime || hlsLoaded;

  useEffect(() => {
    if (!loaderError) return;
    if (tvRuntime) return;
    setError(loaderError);
    setIsLoading(false);
    onErrorRef.current?.(new Error(loaderError));
  }, [loaderError, tvRuntime]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const markReady = () => {
      if (!hasMediaPlaybackStarted(video)) return;
      hasStartedPlayingRef.current = true;
      setPlaybackStarted(true);
      setLoadingStatusMessage(null);
      setIsLoading(false);
      onLoadingChangeRef.current?.(false);
    };
    video.addEventListener('playing', markReady);
    video.addEventListener('play', markReady);
    video.addEventListener('timeupdate', markReady);
    let rvfcHandle = 0;
    const rvfcVideo = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (h: number) => void;
    };
    if (typeof rvfcVideo.requestVideoFrameCallback === 'function') {
      rvfcHandle = rvfcVideo.requestVideoFrameCallback(() => markReady());
    }
    const id = window.setInterval(markReady, 200);
    return () => {
      video.removeEventListener('playing', markReady);
      video.removeEventListener('play', markReady);
      video.removeEventListener('timeupdate', markReady);
      if (rvfcHandle && typeof rvfcVideo.cancelVideoFrameCallback === 'function') {
        rvfcVideo.cancelVideoFrameCallback(rvfcHandle);
      }
      window.clearInterval(id);
    };
  }, [playerRuntimeReady, src, infoHash, filePath]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playerRuntimeReady) return;

    /** Mode stream-torrent (option payante) : utiliser src tel quel (proxy vers librqbit), ne pas reconstruire en local/stream. */
    const useStreamTorrentUrl = useStreamTorrentUrlProp === true || (typeof src === 'string' && src.includes('/api/stream-torrent/'));
    if (!useStreamTorrentUrl && (!infoHash || !filePath)) return;

    setLoadingStatusMessage(null);
    // Réinitialiser le compteur de retry seulement si le fichier ou l'infoHash change vraiment
    const filePathChanged = previousFilePathRef.current !== filePath;
    const infoHashChanged = previousInfoHashRef.current !== infoHash;
    const baseUrl = (baseUrlProp && baseUrlProp.trim()) || serverApi.getServerUrl();
    const useProxy = Boolean(streamBackendUrl?.trim());
    const buildHlsUrl = (forceVod = false, seekSeconds?: number) => {
      const normalizedPath = normalizeStreamPath(filePath || '');
      const encodedPath = encodeURIComponent(normalizedPath);
      const path = `/api/local/stream/${encodedPath}/playlist.m3u8`;
      const params: Record<string, string> = { info_hash: infoHash || '' };
      if (forceVod) {
        params.force_vod = 'true';
        if (Number.isFinite(seekSeconds) && (seekSeconds ?? 0) > 0) {
          params.seek = String(seekSeconds);
        }
      }
      if (maxHeight != null && maxHeight > 0) {
        params.max_height = String(maxHeight);
      }
      if (audioIndex != null && audioIndex > 0) {
        params.audio_index = String(audioIndex);
      }
      if (useProxy && streamBackendUrl) {
        return buildProxyUrl(baseUrl, streamBackendUrl.trim(), path, params);
      }
      const search = new URLSearchParams(params);
      return `${baseUrl}${path}?${search.toString()}`;
    };
    // En mode stream-torrent, utiliser src tel quel (proxy vers librqbit). Sinon construire l'URL HLS locale.
    const hlsUrl = useStreamTorrentUrl ? src : buildHlsUrl(false);
    
    // Si l'URL est la même que la précédente, ne pas réinitialiser le player
    if (
      currentSrcRef.current === hlsUrl &&
      (hlsRef.current || nativeTvActiveRef.current) &&
      !filePathChanged &&
      !infoHashChanged
    ) {
      // L'URL est identique et le player existe déjà, ne rien faire
      return;
    }
    
    if (filePathChanged || infoHashChanged) {
      retryCountRef.current = 0;
      previousFilePathRef.current = filePath;
      previousInfoHashRef.current = infoHash;
      totalDurationRef.current = 0;
      apiDurationRef.current = 0;
      hlsFileIdRef.current = null;
      activeVideoRegisteredRef.current = false;
      hasStartedPlayingRef.current = false;
      nativeTvFailedRef.current = false;
      nativeTvActiveRef.current = false;
      setPlaybackStarted(false);
      setResumedFromSeconds(null);
      setIsLoading(true);
    }

    const registerActiveVideo = async (fileId: string) => {
      try {
        await fetch(`${baseUrl}/api/media/cache/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_id: fileId }),
        });
        activeVideoRegisteredRef.current = true;
      } catch (e) {
        console.warn('[useHlsPlayer] Impossible d\'enregistrer la vidéo active:', e);
      }
    };

    const unregisterActiveVideo = async () => {
      const fileId = hlsFileIdRef.current;
      // Toujours POST si file_id connu (register peut avoir échoué / FFmpeg déjà lancé)
      if (!fileId) return;
      activeVideoRegisteredRef.current = false;
      try {
        await fetch(`${baseUrl}/api/media/cache/unregister`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_id: fileId }),
        });
      } catch (e) {
        console.warn('[useHlsPlayer] Impossible de désenregistrer la vidéo active:', e);
      }
    };

    const resolveAndRegisterFileId = async (
      playlistUrl: string,
      attempt = 0,
    ): Promise<boolean> => {
      if (hlsFileIdRef.current) return true;
      const maxAttempts = isRemoteStream ? 12 : 10;
      const headTimeoutMs = 120_000;
      const ac = new AbortController();
      const timeoutId = window.setTimeout(() => ac.abort(), headTimeoutMs);
      try {
        const res = await fetch(playlistUrl, {
          method: 'HEAD',
          cache: 'no-store',
          signal: ac.signal,
        });
        if (res.ok) {
          const fileId = res.headers.get('x-hls-file-id');
          if (fileId) {
            hlsFileIdRef.current = fileId;
            await registerActiveVideo(fileId);
            return true;
          }
        }
      } catch (e) {
        console.warn('[useHlsPlayer] Impossible de récupérer le file_id HLS:', e);
      } finally {
        window.clearTimeout(timeoutId);
      }
      if (attempt >= maxAttempts - 1) return false;
      const delay = isRemoteStream
        ? Math.min(2000 + attempt * 1000, 8000)
        : Math.min(1000 + attempt * 500, 4000);
      await new Promise<void>((r) => {
        fileIdPollTimeoutRef.current = window.setTimeout(r, delay) as unknown as number;
      });
      return resolveAndRegisterFileId(playlistUrl, attempt + 1);
    };

    const initializeVideo = async (forceReload = false, useForceVod = false) => {
      // Liste des fonctions de nettoyage à appeler
      const cleanupFunctions: Array<() => void> = [];
      
      try {
        setIsLoading(true);
        
        // Utiliser l'URL HLS : en mode stream-torrent garder src, sinon buildHlsUrl (force_vod pour 503)
        const effectiveHlsUrl = useStreamTorrentUrl ? src : buildHlsUrl(useForceVod);
        void resolveAndRegisterFileId(effectiveHlsUrl);

        // Si l'URL est la même que celle déjà chargée, ne pas réinitialiser
        if (
          !forceReload &&
          currentSrcRef.current === effectiveHlsUrl &&
          (hlsRef.current || nativeTvActiveRef.current)
        ) {
          console.log('[useHlsPlayer] URL HLS identique, réutilisation du player existant:', effectiveHlsUrl);
          setIsLoading(false);
          return;
        }

        console.log('[useHlsPlayer] Construction URL HLS:', {
          filePath,
          hlsUrl: effectiveHlsUrl,
          infoHash,
          retryCount: retryCountRef.current,
          previousUrl: currentSrcRef.current,
        });

        // Détruire l'ancien player HLS si il existe
        if (hlsRef.current) {
          try {
            hlsRef.current.destroy();
          } catch (e) {
            console.warn('[useHlsPlayer] Erreur lors de la destruction de l\'ancien player:', e);
          }
          hlsRef.current = null;
        }

        blobUrlRef.current = effectiveHlsUrl;
        currentSrcRef.current = effectiveHlsUrl;

        // Appel non bloquant à l'API durée (ffprobe). Essentiel en HLS progressif (bibliothèque) :
        // la playlist ne contient que les segments déjà générés, donc video.duration = durée du buffer.
        // Ne pas appeler si : local_, stream-torrent (fichier pas sur disque), streamBackendUrl, ou chemin Windows.
        const isLocalMedia = (infoHash || '').startsWith('local_');
        const isWindowsAbsolutePath = /^[A-Za-z]:[/\\]/.test((filePath || '').replace(/\\/g, '/'));
        // Dossier (pas de fichier vidéo) : ffprobe échouerait ; la durée vient de X-Video-Duration.
        const isNotVideoFile = !!(filePath && filePath.trim()) && !isVideoFilePath(filePath);
        const skipDurationApi = useStreamTorrentUrl || isLocalMedia || isRemoteStream || !!streamBackendUrl || isWindowsAbsolutePath || isNotVideoFile;
        if (!skipDurationApi) {
          const encodedPathParam = encodeURIComponent(filePath.replace(/\\/g, '/'));
          const durationUrl = `${baseUrl}/api/local/duration?path=${encodedPathParam}&info_hash=${encodeURIComponent(infoHash)}`;
          const durationAc = new AbortController();
          const durationT = setTimeout(() => durationAc.abort(), 10000);
          fetch(durationUrl, { signal: durationAc.signal })
            .then((r) => {
              clearTimeout(durationT);
              if (!r.ok) {
                const err = new Error(`API returned ${r.status}`) as Error & { status?: number };
                err.status = r.status;
                throw err;
              }
              return r.json();
            })
            .then((res: { success?: boolean; data?: { duration: number } } | undefined) => {
              if (!res) return;
              const d = res?.data?.duration;
              if (typeof d === 'number' && d > 0 && isFinite(d)) {
                apiDurationRef.current = d;
                totalDurationRef.current = d;
                onDurationChangeRef.current?.(d);
              }
            })
            .catch((e) => {
              clearTimeout(durationT);
              const status = (e as Error & { status?: number }).status;
              if (status !== 404) {
                const message = e instanceof Error ? e.message : String(e);
                console.warn('[useHlsPlayer] Could not fetch duration:', message);
              }
            });
        }

        // webOS : HLS natif en premier (le décodeur TV joue vraiment).
        // hls.js / MSE ne lance souvent rien et laisse la modal coincée.
        const tvPlayback = isWebOSTV() || isTVPlatform();
        if (tvPlayback && !nativeTvFailedRef.current) {
          nativeTvActiveRef.current = true;
          video.muted = true;
          video.playsInline = true;
          video.setAttribute('playsinline', 'true');
          video.setAttribute('webkit-playsinline', 'true');
          const startPos = 0;
          const minAhead = minBufferBeforePlaySec(!!isRemoteStream, true);
          let revealing = false;
          const markPlaybackReady = () => {
            hasStartedPlayingRef.current = true;
            setPlaybackStarted(true);
            setLoadingStatusMessage(null);
            setIsLoading(false);
            onLoadingChangeRef.current?.(false);
            // Après le priming muted : activer le son une fois la lecture visible.
            // Délai court pour ne pas casser play() sur webOS (changement muted synchrone).
            window.setTimeout(() => {
              if (!nativeTvActiveRef.current || video.paused) return;
              try {
                video.muted = false;
                if (video.volume < 0.5) video.volume = 0.8;
              } catch {
                /* ignore */
              }
            }, 120);
          };
          const primedSeconds = () => {
            const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;
            return Math.max(0, ct - startPos);
          };
          const isBufferReady = () =>
            canRevealPlayback({
              bufferAheadSec: getEngineBufferAhead(video.buffered, video.currentTime || startPos),
              primedSeconds: primedSeconds(),
              minBufferSec: minAhead,
            });
          const revealWhenReady = () => {
            if (!nativeTvActiveRef.current || revealing || hasStartedPlayingRef.current) return;
            if (!isBufferReady()) return;
            revealing = true;
            const startVisiblePlay = () => {
              if (!nativeTvActiveRef.current) return;
              const p = video.play();
              markPlaybackReady();
              if (p && typeof p.then === 'function') p.catch(() => {});
            };
            try {
              video.pause();
            } catch {
              /* ignore */
            }
            if (primedSeconds() > 0.25) {
              try {
                video.currentTime = startPos;
              } catch {
                /* ignore */
              }
              let done = false;
              const once = () => {
                if (done) return;
                done = true;
                video.removeEventListener('seeked', once);
                startVisiblePlay();
              };
              video.addEventListener('seeked', once);
              window.setTimeout(once, 450);
            } else {
              startVisiblePlay();
            }
          };
          const onNativeError = () => {
            console.warn('[useHlsPlayer] HLS natif TV en échec, fallback hls.js');
            nativeTvActiveRef.current = false;
            nativeTvFailedRef.current = true;
            video.removeEventListener('progress', revealWhenReady);
            video.removeEventListener('canplay', revealWhenReady);
            video.removeEventListener('loadeddata', revealWhenReady);
            video.removeEventListener('timeupdate', revealWhenReady);
            video.removeEventListener('error', onNativeError);
            try {
              video.removeAttribute('src');
              video.load();
            } catch {
              /* ignore */
            }
            void initializeVideo(true, false);
          };
          video.addEventListener('progress', revealWhenReady);
          video.addEventListener('canplay', revealWhenReady);
          video.addEventListener('loadeddata', revealWhenReady);
          video.addEventListener('timeupdate', revealWhenReady);
          video.addEventListener('error', onNativeError);
          cleanupFunctions.push(() => {
            video.removeEventListener('progress', revealWhenReady);
            video.removeEventListener('canplay', revealWhenReady);
            video.removeEventListener('loadeddata', revealWhenReady);
            video.removeEventListener('timeupdate', revealWhenReady);
            video.removeEventListener('error', onNativeError);
          });
          setLoadingStatusMessage(
            t('playback.phase.preparingPlayback') || 'Préparation de la lecture…',
          );
          video.src = effectiveHlsUrl;
          try {
            video.load();
          } catch {
            /* ignore */
          }
          const readyPollId = window.setInterval(revealWhenReady, 200);
          // webOS : le buffer HLS natif ne se remplit souvent qu’après un play() muted.
          const primeId = window.setTimeout(() => {
            if (!nativeTvActiveRef.current || revealing || hasStartedPlayingRef.current) return;
            if (isBufferReady()) {
              revealWhenReady();
              return;
            }
            void video.play().catch(() => {});
          }, 800);
          const stallWatchId = window.setTimeout(() => {
            if (!nativeTvActiveRef.current || hasStartedPlayingRef.current || revealing) return;
            if (primedSeconds() >= 0.8 || isBufferReady()) return;
            console.warn('[useHlsPlayer] HLS natif TV bloqué, fallback hls.js');
            onNativeError();
          }, 14000);
          cleanupFunctions.push(() => {
            window.clearInterval(readyPollId);
            window.clearTimeout(primeId);
            window.clearTimeout(stallWatchId);
          });

          reloadWithSeekRef.current = (seekSeconds: number) => {
            if (!Number.isFinite(seekSeconds) || seekSeconds < 0) return;
            // Ne pas se limiter à video.currentTime : le HLS natif TV clamp à la
            // durée déjà générée (~8:40) alors que les vignettes visent 14:00.
            const seekUrl = useStreamTorrentUrl ? src : buildHlsUrl(true, seekSeconds);
            pendingSeekRef.current = seekSeconds;
            setPendingSeekPosition(seekSeconds);
            setIsLoading(true);
            const applySeek = () => {
              video.removeEventListener('loadedmetadata', applySeek);
              video.removeEventListener('canplay', applySeek);
              const trySet = () => {
                const dur = Number.isFinite(video.duration) ? video.duration : 0;
                if (dur > 0 && seekSeconds > dur + 0.5) return false;
                try {
                  video.currentTime = seekSeconds;
                } catch {
                  /* ignore */
                }
                return true;
              };
              if (!trySet()) {
                let n = 0;
                const poll = window.setInterval(() => {
                  n += 1;
                  if (trySet() || n > 40) {
                    window.clearInterval(poll);
                    void video.play().catch(() => {});
                    setIsLoading(false);
                  }
                }, 250);
                return;
              }
              void video.play().catch(() => {});
              setIsLoading(false);
            };
            video.addEventListener('loadedmetadata', applySeek);
            video.addEventListener('canplay', applySeek);
            if (video.src !== seekUrl) {
              video.src = seekUrl;
              try {
                video.load();
              } catch {
                /* ignore */
              }
            } else {
              applySeek();
            }
            window.setTimeout(() => {
              video.removeEventListener('loadedmetadata', applySeek);
              video.removeEventListener('canplay', applySeek);
            }, 20000);
          };

          const fullCleanup = () => {
            nativeTvActiveRef.current = false;
            reloadWithSeekRef.current = null;
            void unregisterActiveVideo();
            cleanupFunctions.forEach((cleanup) => cleanup());
            video.pause();
            video.removeAttribute('src');
            try {
              video.load();
            } catch {
              /* ignore */
            }
          };
          fullCleanupRef.current = fullCleanup;
          return fullCleanup;
        }

        nativeTvActiveRef.current = false;

        // Le backend génère toujours des playlists HLS, donc on utilise toujours HLS.js
        if (!window.Hls || !window.Hls.isSupported()) {
          throw new Error('HLS.js n\'est pas disponible ou n\'est pas supporté par ce navigateur');
        }

        // Options HLS.js : profil réseau (4G vs Wi‑Fi) + VOD local vs flux distant.
        const net = getNetworkPlaybackProfile(isRemoteStream, { isTv: tvPlayback });
        const maxBufferLength = tvPlayback ? Math.min(net.maxBufferLength, 16) : net.maxBufferLength;
        const hls = new window.Hls({
          // webOS : les workers HLS.js plantent / ne postent jamais → overlay bloquée.
          enableWorker: !tvPlayback,
          // Playlist EVENT sans ENDLIST = « live » pour hls.js. Un transcodage GPU
          // plus rapide que le temps réel (20-30x) fait courir le lecteur vers le live
          // edge (saut de segments 0..1 → 22, lecteur bloqué à 0:00). Forcer 0 s partout.
          startPosition: 0,
          liveSyncDurationCount: 8,
          liveMaxLatencyDurationCount: Infinity,
          maxLiveSyncPlaybackRate: 1,
          lowLatencyMode: Boolean(isRemoteStream) && !tvPlayback,
          // Jellyfin-style: backBufferLength défini globalement dans useHlsLoader
          maxBufferLength,
          maxMaxBufferLength: maxBufferLength * 2,
          maxBufferSize: (playerConfig.maxBufferSize * 1000 * 1000) * 2, // 2x RAM allouée (par défaut 60M -> 120MB)
          // Trous MSE plus tolérants : segments HLS ~4s + micro-gaps FFmpeg.
          maxBufferHole: isRemoteStream ? 0.8 : 1.0,
          highBufferWatchdogPeriod: 2,
          nudgeOffset: 0.2,
          nudgeMaxRetry: isRemoteStream ? 50 : 40,
          // Estimations de bande passante et seuils d'adaptation
          abrEwmaFastLive: 1,
          abrEwmaSlowLive: 9,
          abrEwmaFastVOD: 3,
          abrEwmaSlowVOD: 9,
          abrBandWidthFactor: net.abrBandWidthFactor,
          abrBandWidthUpFactor: Math.min(0.7, net.abrBandWidthFactor),
          abrMaxWithRealBitrate: true,
          // Qualité adaptée au player et au débit ; réseaux lents démarrent bas, Wi‑Fi en ABR.
          capLevelToPlayerSize: true,
          startLevel: typeof net.startLevel === 'number' ? net.startLevel : -1,
          // Timeouts : plus longs pour flux distant (latence réseau) et prévenir le drop massif
          fragLoadingTimeOut: isRemoteStream ? 90000 : 60000,
          manifestLoadingTimeOut: isRemoteStream ? 60000 : 45000,
          levelLoadingTimeOut: isRemoteStream ? 90000 : 60000,
          // Détecter les en-têtes playlist : X-Transcodings-Evicted et X-Video-Duration (durée réelle pour médias local_)
          xhrSetup: (xhr: XMLHttpRequest, url: string) => {
            xhr.addEventListener('load', () => {
              if (xhr.status === 200 && url.indexOf('segment') === -1) {
                const evicted = xhr.getResponseHeader('X-Transcodings-Evicted');
                if (evicted) {
                  const n = parseInt(evicted, 10);
                  if (!Number.isNaN(n) && n > 0) onTranscodingsEvictedRef.current?.(n);
                }
                const durationHeader = xhr.getResponseHeader('X-Video-Duration');
                if (durationHeader) {
                  const d = parseFloat(durationHeader);
                  if (!Number.isNaN(d) && d > 0 && isFinite(d)) {
                    apiDurationRef.current = d;
                    totalDurationRef.current = d;
                    onDurationChangeRef.current?.(d);
                  }
                }
              }
            });
          },
        });
        hlsRef.current = hls;
        // Échelle progressive uniquement quand on démarre volontairement bas (cellulaire).
        if (net.startLevel === 0) {
          cleanupFunctions.push(armHlsQualityLadder(hls, video));
        }

        // Changement de qualité (même fichier, autre max_height) : conserver la position
        if (
          currentSrcRef.current != null &&
          currentSrcRef.current !== effectiveHlsUrl &&
          video.currentTime > 0 &&
          !filePathChanged &&
          !infoHashChanged
        ) {
          pendingSeekRef.current = video.currentTime;
          setPendingSeekPosition(video.currentTime);
        }

        hls.loadSource(effectiveHlsUrl);
        hls.attachMedia(video);

        // Permet de recharger la playlist avec seek= pour avancer au-delà du buffer (ex. >90s).
        // En mode stream-torrent, pas de reload avec seek (librqbit gère le range), on met à jour currentTime.
        const reloadWithSeekRefCurrent = (seekSeconds: number) => {
          if (!hlsRef.current || !hlsRef.current.media) return;
          resumePlaybackAfterSeekRef.current = !video.paused;
          if (useStreamTorrentUrl) {
            video.currentTime = seekSeconds;
            if (resumePlaybackAfterSeekRef.current && video.paused) {
              video.play().catch(() => {});
            }
            return;
          }
          // Retour au début : si la playlist courante démarre déjà à 0 (pas de seek=), un seek
          // natif suffit ; sinon (playlist régénérée à seek=N, segments < N absents) on recharge
          // la playlist complète — un simple currentTime = 0 restait bloqué hors fenêtre.
          if (seekSeconds <= 0 && !/[?&]seek(=|%3D)/i.test(currentSrcRef.current || '')) {
            pendingSeekRef.current = 0;
            setPendingSeekPosition(0);
            video.currentTime = 0;
            if (resumePlaybackAfterSeekRef.current && video.paused) {
              video.play().catch(() => {});
            }
            return;
          }
          restartFromZeroRef.current = seekSeconds <= 0;
          // Retour à 0 = lecture progressive normale (pas force_vod sans seek qui bloque en 503).
          const seekUrl = buildHlsUrl(seekSeconds > 0, seekSeconds);
          if (currentSrcRef.current === seekUrl) {
            restartFromZeroRef.current = false;
            video.currentTime = seekSeconds;
            if (resumePlaybackAfterSeekRef.current && video.paused) {
              video.play().catch(() => {});
            }
            return;
          }
          pendingSeekRef.current = seekSeconds;
          seekLoadUrlRef.current = seekUrl;
          seekLoadRetryCountRef.current = 0;
          seekNotCoveredRetryCountRef.current = 0;
          levelReload503RetryCountRef.current = 0;
          seekFallbackTriedRef.current = false;
          currentSrcRef.current = seekUrl;
          setIsLoading(true);
          setPendingSeekPosition(seekSeconds);
          console.log(`[SEEK FLOW] 1️⃣ reloadWithSeek: demande seek à ${seekSeconds}s (${Math.floor(seekSeconds / 60)}:${Math.floor(seekSeconds % 60).toString().padStart(2, '0')}), currentTime actuel: ${video.currentTime}s, pendingSeekRef set à ${seekSeconds}s`);
          // Positionner startPosition sur la cible (seekSeconds ou 0) pour que hls.js
          // charge directement le bon segment sur playlist EVENT au lieu du live edge ou de 0.
          try {
            restartPrevStartPositionRef.current = 0;
            hlsRef.current.config.startPosition = seekSeconds > 0 ? seekSeconds : 0;
          } catch (_) {}
          try {
            hlsRef.current.loadSource(seekUrl);
            console.log(`[SEEK FLOW] 2️⃣ loadSource: URL chargée avec seek=${seekSeconds}s`);
          } catch (e) {
            console.warn('[useHlsPlayer] reloadWithSeek loadSource:', e);
            pendingSeekRef.current = 0;
            seekLoadUrlRef.current = null;
            setPendingSeekPosition(0);
            setIsLoading(false);
          }
        };
        reloadWithSeekRef.current = reloadWithSeekRefCurrent;

        function applyDurationCandidate(candidate: number) {
          if (!candidate || !isFinite(candidate) || candidate <= 0) return;
          const apiDuration = apiDurationRef.current;
          if (apiDuration > 0 && isFinite(apiDuration)) {
            if (totalDurationRef.current !== apiDuration) {
              totalDurationRef.current = apiDuration;
              onDurationChangeRef.current?.(apiDuration);
            }
            return;
          }
          // Ne pas appliquer une durée très courte venue du manifest (ex. 48s d'intro)
          // quand l'API durée n'a pas répondu (404/0, ex. bibliothèque distante) pour éviter
          // d'afficher "0:48" au lieu de la vraie durée du film.
          const MIN_DURATION_WHEN_NO_API = 120;
          if (apiDuration <= 0 && candidate < MIN_DURATION_WHEN_NO_API) return;
          const next = Math.max(totalDurationRef.current, candidate);
          if (next > totalDurationRef.current) {
            totalDurationRef.current = next;
            onDurationChangeRef.current?.(next);
          }
        };

        // Définir checkDuration une seule fois en dehors de MANIFEST_PARSED pour éviter les problèmes de closure
        // et garantir qu'une seule instance écoute les événements
        let lastVideoDuration = 0;
        let durationStableCount = 0;
        function checkDuration() {
          const videoDuration = video.duration;
          if (videoDuration && isFinite(videoDuration) && videoDuration > 0) {
            // Si la durée vidéo a changé, réinitialiser le compteur de stabilité
            if (videoDuration !== lastVideoDuration) {
              lastVideoDuration = videoDuration;
              durationStableCount = 0;
            } else {
              durationStableCount++;
            }
            
            // Utiliser video.duration comme source de vérité principale
            // car il contient la durée réelle depuis les métadonnées du fichier
            // MAIS ne jamais écraser une durée supérieure déjà définie (ex: depuis l'API)
            // (cela évite d'utiliser la durée du buffer au lieu de la durée réelle)
            applyDurationCandidate(videoDuration);
          }
        };

        // Écouter les événements de durée du vidéo (une seule fois, en dehors de MANIFEST_PARSED)
        // pour éviter d'ajouter plusieurs listeners si MANIFEST_PARSED est déclenché plusieurs fois
        video.addEventListener('loadedmetadata', checkDuration);
        video.addEventListener('durationchange', checkDuration);
        cleanupFunctions.push(() => {
          video.removeEventListener('loadedmetadata', checkDuration);
          video.removeEventListener('durationchange', checkDuration);
        });

        // Reprise du chargement quand le buffer est vide (event 'waiting') — complète bufferStalledError
        let waitingTimeoutId: number | null = null;
        const handleWaiting = () => {
          if (waitingTimeoutId !== null) return;
          waitingTimeoutId = window.setTimeout(() => {
            waitingTimeoutId = null;
            const hls = hlsRef.current;
            if (!hls || !hls.media) return;
            try {
              const pos = Number.isFinite(video.currentTime) ? video.currentTime : -1;
              // Reprendre un peu avant la tête pour recharger le fragment courant.
              hls.startLoad(pos >= 0.25 ? Math.max(0, pos - 0.25) : pos >= 0 ? pos : undefined);
              // Si un trou MSE bloque juste après la tête, avancer légèrement (nudge manuel).
              try {
                const buffered = video.buffered;
                if (buffered && buffered.length > 0 && pos >= 0) {
                  for (let i = 0; i < buffered.length; i++) {
                    const start = buffered.start(i);
                    const end = buffered.end(i);
                    if (pos >= start && pos <= end + 0.05) {
                      // Dans une range : rien à sauter.
                      return;
                    }
                    if (start > pos && start - pos <= 1.5) {
                      video.currentTime = start + 0.05;
                      return;
                    }
                  }
                }
              } catch (_) {}
            } catch (_) {}
          }, 250);
        };
        video.addEventListener('waiting', handleWaiting);
        cleanupFunctions.push(() => {
          video.removeEventListener('waiting', handleWaiting);
          if (waitingTimeoutId !== null) clearTimeout(waitingTimeoutId);
        });

        // Après une pause prolongée, désenregistrer pour libérer transcodage et cache côté serveur
        const handlePause = () => {
          if (pauseUnregisterTimeoutRef.current !== null) clearTimeout(pauseUnregisterTimeoutRef.current);
          pauseUnregisterTimeoutRef.current = window.setTimeout(() => {
            pauseUnregisterTimeoutRef.current = null;
            // unregisterActiveVideo baisse le flag lui-même après avoir le file_id
            void unregisterActiveVideo();
          }, PAUSE_UNREGISTER_DELAY_MS);
        };
        const handlePlay = () => {
          if (pauseUnregisterTimeoutRef.current !== null) {
            clearTimeout(pauseUnregisterTimeoutRef.current);
            pauseUnregisterTimeoutRef.current = null;
          }
          // Ré-enregistrer si on avait désenregistré après une longue pause (le serveur aura nettoyé, la reprise relancera le transcodage)
          if (!activeVideoRegisteredRef.current && hlsFileIdRef.current) {
            registerActiveVideo(hlsFileIdRef.current).then(() => {
              activeVideoRegisteredRef.current = true;
            });
          }
        };
        const handlePlaying = () => {
          handlePlay();
          hasStartedPlayingRef.current = true;
          setPlaybackStarted(true);
          setLoadingStatusMessage(null);
          setIsLoading(false);
          onLoadingChangeRef.current?.(false);
        };
        video.addEventListener('pause', handlePause);
        video.addEventListener('play', handlePlay);
        video.addEventListener('playing', handlePlaying);
        cleanupFunctions.push(() => {
          video.removeEventListener('pause', handlePause);
          video.removeEventListener('play', handlePlay);
          video.removeEventListener('playing', handlePlaying);
          if (pauseUnregisterTimeoutRef.current !== null) {
            clearTimeout(pauseUnregisterTimeoutRef.current);
            pauseUnregisterTimeoutRef.current = null;
          }
        });

        hls.on(window.Hls.Events.MANIFEST_PARSED, (event: any, data: any) => {
          // Réinitialiser le compteur de retry en cas de succès
          const hadSeekRetries = seekLoadRetryCountRef.current > 0 && pendingSeekRef.current > 0;
          if (hadSeekRetries) {
            console.debug('[useHlsPlayer] Seek OK: playlist reçue après', seekLoadRetryCountRef.current, 'retry(s)');
          }
          console.log(`[SEEK FLOW] MANIFEST_PARSED: pendingSeek=${pendingSeekRef.current}s, video.currentTime=${video.currentTime}s`);
          retryCountRef.current = 0;
          seekLoadRetryCountRef.current = 0;
          initialLoad503RetryCountRef.current = 0;
          // Ne pas lever isLoading sur MANIFEST_PARSED : 1 segment (4 s) ferait
          // disparaître l'overlay puis recaler tout de suite. On attend le buffer.
          const isSeekReload =
            pendingSeekRef.current > 0 || seekLoadUrlRef.current != null;
          if (isSeekReload) {
            setLoadingStatusMessage('Préparation du seek…');
          } else {
            setLoadingStatusMessage(
              t('playback.phase.preparingPlayback') || 'Préparation de la lecture…'
            );
          }
          
          // Extraire la durée totale depuis la playlist HLS
          // La durée totale peut être obtenue depuis les niveaux de qualité
          let totalDuration = 0;
          
          // D'abord, essayer d'obtenir la durée depuis data.totalduration
          if (data && data.totalduration && data.totalduration > 0) {
            totalDuration = data.totalduration;
          }
          
          // Si pas disponible, chercher dans tous les niveaux
          if (totalDuration === 0 && hls.levels && hls.levels.length > 0) {
            // Parcourir tous les niveaux pour trouver la durée la plus longue
            for (const level of hls.levels) {
              if (level.details) {
                // D'abord essayer totalduration
                if (level.details.totalduration && level.details.totalduration > totalDuration) {
                  totalDuration = level.details.totalduration;
                }
                // Sinon, calculer depuis les fragments
                else if (level.details.fragments && level.details.fragments.length > 0) {
                  const lastFragment = level.details.fragments[level.details.fragments.length - 1];
                  const calculatedDuration = lastFragment.start + lastFragment.duration;
                  if (calculatedDuration > totalDuration) {
                    totalDuration = calculatedDuration;
                  }
                }
              }
            }
          }
          
          // Si toujours pas de durée, essayer de calculer depuis tous les fragments de tous les niveaux
          if (totalDuration === 0 && hls.levels && hls.levels.length > 0) {
            for (const level of hls.levels) {
              if (level.details && level.details.fragments && level.details.fragments.length > 0) {
                // Additionner tous les fragments
                let sum = 0;
                for (const frag of level.details.fragments) {
                  if (frag.duration) {
                    sum += frag.duration;
                  }
                }
                if (sum > totalDuration) {
                  totalDuration = sum;
                }
              }
            }
          }
          
          // Si on a une durée valide, ne notifier que si on augmente la durée (éviter d'écraser l'API durée)
          applyDurationCandidate(totalDuration);
          
          // Vérifier la durée immédiatement après le parsing du manifest
          checkDuration();
          
          // Stocker la fonction de nettoyage pour le return
          cleanupFunctions.push(() => {
            video.removeEventListener('loadedmetadata', checkDuration);
            video.removeEventListener('durationchange', checkDuration);
          });
          
          // Jellyfin seekOnPlaybackStart / setCurrentTimeIfNeeded: ne seek que si diff >= 1s
          function setCurrentTimeIfNeeded(seconds: number) {
            if (Math.abs((video.currentTime || 0) - seconds) >= 1) {
              video.currentTime = seconds;
            }
          }

          // Appliquer la position de reprise ET dire à HLS.js de charger depuis cette position.
          // Sans hls.startLoad(), HLS charge depuis 0 → buffer [0,X], currentTime=102 hors buffer → image figée.
          function applyResumePosition(finalPosition: number) {
            pendingSeekRef.current = finalPosition;
            setCurrentTimeIfNeeded(finalPosition);
            try {
              hls.startLoad(finalPosition);
            } catch (_) {}
          }

          // Démarrer la lecture seulement quand on a assez de buffer (évite stall après ~4 s).
          // Doit être appelé APRÈS que la position sauvegardée soit appliquée, sinon on play() puis
          // un seek vers la position coupe le buffer et provoque une pause.
          const MIN_BUFFER_BEFORE_PLAY = minBufferBeforePlaySec(!!isRemoteStream, tvPlayback);
          const MAX_WAIT_FOR_BUFFER_MS = isRemoteStream ? 60000 : 90000;
          const markPlaybackReady = () => {
            hasStartedPlayingRef.current = true;
            setPlaybackStarted(true);
            setLoadingStatusMessage(null);
            setIsLoading(false);
            onLoadingChangeRef.current?.(false);
            resumePlaybackAfterSeekRef.current = false;
            if (isWebOSTV() || isTVPlatform()) {
              window.setTimeout(() => {
                if (video.paused) return;
                try {
                  video.muted = false;
                  if (video.volume < 0.5) video.volume = 0.8;
                } catch {
                  /* ignore */
                }
              }, 120);
            }
          };
          function startDelayedPlayWhenReady() {
            const canPlay =
              canAutoPlayRef.current === undefined ||
              canAutoPlayRef.current() ||
              resumePlaybackAfterSeekRef.current;
            // Si un autoplay a déjà démarré trop tôt : pause, attendre le buffer, puis play + modal off.
            if (!video.paused) {
              try {
                video.pause();
              } catch {
                /* ignore */
              }
            }
            let intervalId: ReturnType<typeof setInterval> | null = null;
            const timeoutId = window.setTimeout(() => {
              if (intervalId !== null) clearInterval(intervalId);
              intervalId = null;
              const ahead = getEngineBufferAhead(
                video.buffered,
                video.currentTime || 0,
                hls.mainForwardBufferInfo,
              );
              if (ahead >= 4) {
                if (canPlay && video.paused) {
                  if ((isWebOSTV() || isTVPlatform()) && !hasStartedPlayingRef.current) {
                    video.muted = true;
                  }
                  video.play().catch(() => {});
                }
                markPlaybackReady();
              } else if (canPlay && video.paused && hasStartedPlayingRef.current) {
                // Lecture déjà démarrée puis rechargée : ne pas laisser le <video> en pause
                // indéfiniment (pause posée par ce code, pas par l'utilisateur). play() attend
                // les données puis repart tout seul ; l'événement `playing` lève l'overlay.
                video.play().catch(() => {});
              }
            }, MAX_WAIT_FOR_BUFFER_MS);
            // Attendre que currentTime soit bien à jour (position sauvegardée) avant de mesurer le buffer
            const startCheck = () => {
              intervalId = window.setInterval(() => {
                const pos = Number.isFinite(video.currentTime) ? video.currentTime : 0;
                const bufAhead = getEngineBufferAhead(
                  video.buffered,
                  pos,
                  hls.mainForwardBufferInfo,
                );
                  if (bufAhead >= MIN_BUFFER_BEFORE_PLAY) {
                    if (intervalId !== null) clearInterval(intervalId);
                    intervalId = null;
                    clearTimeout(timeoutId);
                    if (canPlay && video.paused) {
                      if ((isWebOSTV() || isTVPlatform()) && !hasStartedPlayingRef.current) {
                        video.muted = true;
                      }
                      video.play().catch(() => {});
                    }
                    markPlaybackReady();
                  }
              }, 200);
            };
            startCheck();
            cleanupFunctions.push(() => {
              if (intervalId !== null) clearInterval(intervalId);
              clearTimeout(timeoutId);
            });
          };

          if (startFromBeginningRef.current) {
            // Saut auto du générique (réglage « Saut automatique ») — y compris TV / épisode suivant.
            const autoSkipIntro =
              playerConfig.skipIntroEnabled && playerConfig.introSkipSeconds > 0;
            const introEnd = autoSkipIntro
              ? Math.min(
                  playerConfig.introSkipSeconds,
                  video.duration && isFinite(video.duration)
                    ? video.duration - 1
                    : playerConfig.introSkipSeconds
                )
              : 0;
            const startAt = introEnd > 0 ? introEnd : 0;
            setCurrentTimeIfNeeded(startAt);
            try {
              if (tvPlayback) hls.startLoad(startAt);
            } catch (_) {}
            startDelayedPlayWhenReady();
          } else if (
            torrentIdRef.current ||
            (typeof initialSeekSecondsRef.current === 'number' && initialSeekSecondsRef.current > 0) ||
            (typeof tmdbIdRef.current === 'number' &&
              (tmdbTypeRef.current === 'movie' || tmdbTypeRef.current === 'tv'))
          ) {
            // Appliquer la position sauvegardée AVANT de lancer la vérification buffer → play
            // Ne PAS appeler getPlaybackPosition si pendingSeekRef > 0 : on est en plein reloadWithSeek,
            // la position explicite (seek utilisateur) doit primer sur la position sauvegardée.
            let playWhenReadyScheduled = false;
            const schedulePlayWhenReady = () => {
              if (playWhenReadyScheduled) return;
              playWhenReadyScheduled = true;
              setTimeout(startDelayedPlayWhenReady, 150);
            };
            // Toutes plateformes : ne pas reprendre au milieu tant que le 1er play n’a pas
            // marché (startLoad(resume) + playlist EVENT = chasse du live edge → lecture qui ne
            // démarre jamais). La reprise est appliquée juste après le démarrage par HLSPlayer
            // (seekToTargetTime → reloadWithSeek si hors buffer), comme un seek utilisateur.
            if (pendingSeekRef.current <= 0) {
              try {
                hls.startLoad(0);
              } catch (_) {}
              startDelayedPlayWhenReady();
            } else {
              // Position déjà définie (ex. changement de qualité, reloadWithSeek) : l'appliquer
              // puis lancer la lecture.
              applyResumePosition(pendingSeekRef.current);
              schedulePlayWhenReady();
            }
          } else {
            startDelayedPlayWhenReady();
          }
        });
        
        // Écouter LEVEL_LOADED pour obtenir la durée complète quand un niveau est complètement chargé
        // NOTE: La durée depuis les fragments peut être celle du buffer, donc on privilégie video.duration
        hls.on(window.Hls.Events.LEVEL_LOADED, (event: any, data: any) => {
          segment404RetryCountRef.current = 0;
          levelReload503RetryCountRef.current = 0;
          const pendingSeek = pendingSeekRef.current;
          console.log(`[SEEK FLOW] 3️⃣ LEVEL_LOADED: pendingSeek=${pendingSeek}s, video.currentTime=${video.currentTime}s`);
          // Garde-fou reprise : playlist seek reçue en 200 mais qui ne contient pas le point de
          // reprise (ex. playlist 0..2 pour seek=722) → la recharger comme un 503, sans appliquer le seek.
          const pendingSeekUrl = seekLoadUrlRef.current;
          if (
            pendingSeek > 0 &&
            Number.isFinite(pendingSeek) &&
            pendingSeekUrl &&
            !levelReachesSeekTarget(data?.details, pendingSeek) &&
            seekNotCoveredRetryCountRef.current < MAX_SEEK_NOT_COVERED_RELOADS
          ) {
            seekNotCoveredRetryCountRef.current += 1;
            console.warn(
              `[SEEK FLOW] ⚠️ LEVEL_LOADED: playlist sans le point de reprise (${pendingSeek}s, endSN=${data?.details?.endSN}), rechargement`,
              seekNotCoveredRetryCountRef.current
            );
            emitPlaybackStep('retry_503', { attempt: seekNotCoveredRetryCountRef.current });
            window.setTimeout(() => {
              if (hlsRef.current && seekLoadUrlRef.current === pendingSeekUrl) {
                try {
                  hlsRef.current.loadSource(pendingSeekUrl);
                } catch (_) {
                  /* ignore */
                }
              }
            }, 2000);
            return;
          }
          if (restartFromZeroRef.current && pendingSeek <= 0) {
            // Retour au début après une playlist seek=N : la playlist complète est souvent EVENT
            // (transcodage en cours) → hls.js partirait du live edge. On force 0.
            restartFromZeroRef.current = false;
            seekLoadUrlRef.current = null;
            if (restartPrevStartPositionRef.current != null) {
              try {
                hls.config.startPosition = restartPrevStartPositionRef.current;
              } catch (_) {}
              restartPrevStartPositionRef.current = null;
            }
            try {
              hls.startLoad(0);
            } catch (_) {}
            video.currentTime = 0;
            // Filet : si hls.js recale quand même au live edge juste après, revenir à 0
            // (sauf si l'utilisateur a seeké ailleurs entre-temps).
            [300, 1200].forEach((ms) =>
              window.setTimeout(() => {
                if (hlsRef.current !== hls || pendingSeekRef.current > 0) return;
                const ct = video.currentTime;
                if (ct > 2 && ct < 30 && !video.seeking) {
                  try {
                    video.currentTime = 0;
                  } catch (_) {}
                }
              }, ms),
            );
            setPendingSeekPosition(0);
            setLoadingStatusMessage(null);
            setIsLoading(false);
            onLoadingChangeRef.current?.(false);
            if (resumePlaybackAfterSeekRef.current && video.paused) {
              video.play().catch(() => {});
            }
            console.log('[SEEK FLOW] 4️⃣ LEVEL_LOADED: retour au début (playlist complète)');
          }
          if (pendingSeek > 0 && Number.isFinite(pendingSeek)) {
            seekNotCoveredRetryCountRef.current = 0;
            pendingSeekRef.current = 0;
            restoringProgressiveRef.current = false;
            progressiveRestoreRetryCountRef.current = 0;
            try {
              hls.startLoad(pendingSeek);
            } catch (_) {}
            const oldTime = video.currentTime;
            video.currentTime = pendingSeek;
            console.log(`[SEEK FLOW] 4️⃣ LEVEL_LOADED: video.currentTime mis à jour de ${oldTime}s à ${pendingSeek}s (${Math.floor(pendingSeek / 60)}:${Math.floor(pendingSeek % 60).toString().padStart(2, '0')})`);
            const maxSeekVerifyRetries = 40;
            const toleranceSec = 2.5;
            const minAhead = minBufferAfterSeekSec(!!isRemoteStream);
            let retries = 0;
            const finishSeekSettle = (ok: boolean) => {
              seekLoadUrlRef.current = null;
              setPendingSeekPosition(0);
              setLoadingStatusMessage(null);
              setIsLoading(false);
              onLoadingChangeRef.current?.(false);
              if (ok) {
                console.log(`[SEEK FLOW] ✅ Seek settled: pos≈${video.currentTime}s, bufAhead≥${minAhead}s`);
              } else {
                console.warn(
                  `[SEEK FLOW] ⚠️ Seek non tenu: cible=${pendingSeek}s, pos≈${video.currentTime}s — on force startLoad`,
                );
              }
            };
            const waitForBufferAhead = () => {
              if (seekVerifyTimeoutRef.current != null) clearTimeout(seekVerifyTimeoutRef.current);
              const startedAt = Date.now();
              const MAX_WAIT_MS = 25000;
              const tick = () => {
                seekVerifyTimeoutRef.current = null;
                const posOk = Math.abs(video.currentTime - pendingSeek) <= toleranceSec;
                if (!posOk) {
                  // bufferSeekOverHole / clamp → la lecture est revenue en arrière
                  try {
                    hls.startLoad(pendingSeek);
                  } catch (_) {}
                  video.currentTime = pendingSeek;
                  if (Date.now() - startedAt >= MAX_WAIT_MS) {
                    finishSeekSettle(false);
                    return;
                  }
                  seekVerifyTimeoutRef.current = window.setTimeout(tick, 250);
                  return;
                }
                const ahead = getEngineBufferAhead(
                  video.buffered,
                  pendingSeek,
                  hls.mainForwardBufferInfo,
                );
                if (ahead >= minAhead || Date.now() - startedAt >= MAX_WAIT_MS) {
                  finishSeekSettle(Math.abs(video.currentTime - pendingSeek) <= toleranceSec);
                  return;
                }
                seekVerifyTimeoutRef.current = window.setTimeout(tick, 200);
              };
              tick();
            };
            const runVerify = () => {
              if (seekVerifyTimeoutRef.current != null) clearTimeout(seekVerifyTimeoutRef.current);
              seekVerifyTimeoutRef.current = window.setTimeout(() => {
                seekVerifyTimeoutRef.current = null;
                const now = video.currentTime;
                if (Math.abs(now - pendingSeek) <= toleranceSec) {
                  waitForBufferAhead();
                  return;
                }
                if (retries >= maxSeekVerifyRetries) {
                  // Dernière chance : re-demander les segments autour de la cible
                  try {
                    hls.startLoad(pendingSeek);
                  } catch (_) {}
                  video.currentTime = pendingSeek;
                  waitForBufferAhead();
                  return;
                }
                retries += 1;
                try {
                  hls.startLoad(pendingSeek);
                } catch (_) {}
                video.currentTime = pendingSeek;
                runVerify();
              }, retries === 0 ? 100 : 200);
            };
            runVerify();
          } else {
            console.log(`[SEEK FLOW] ⚠️ LEVEL_LOADED: pendingSeek=${pendingSeek} invalide ou déjà traité, pas de mise à jour de currentTime`);
          }
          if (data && data.details) {
            let levelDuration = 0;
            
            // Essayer d'obtenir totalduration
            if (data.details.totalduration) {
              levelDuration = data.details.totalduration;
            }
            // Sinon, calculer depuis les fragments
            else if (data.details.fragments && data.details.fragments.length > 0) {
              const lastFragment = data.details.fragments[data.details.fragments.length - 1];
              levelDuration = lastFragment.start + lastFragment.duration;
              
              // Si toujours 0, additionner tous les fragments
              if (levelDuration === 0) {
                for (const frag of data.details.fragments) {
                  if (frag.duration) {
                    levelDuration += frag.duration;
                  }
                }
              }
            }
            
            // Ne mettre à jour que si la durée calculée est supérieure
            // TOUJOURS utiliser Math.max pour préserver la valeur la plus élevée (notamment celle de l'API)
            const videoDuration = video.duration || 0;
            if (levelDuration > 0 && isFinite(levelDuration)) {
              // Utiliser la durée la plus grande entre celle calculée, video.duration, et la valeur actuelle
              // Cela garantit que la valeur de l'API (634.6s) n'est jamais écrasée
              const finalDuration = Math.max(levelDuration, videoDuration);
              applyDurationCandidate(finalDuration);
            }
          }
        });
        
        // Écouter LEVEL_UPDATED pour mettre à jour la durée si elle change
        // NOTE: Pour les playlists dynamiques, cela peut être la durée du buffer
        // On privilégie toujours video.duration si disponible
        hls.on(window.Hls.Events.LEVEL_UPDATED, (event: any, data: any) => {
          if (data && data.details) {
            let levelDuration = 0;
            
            // Essayer d'obtenir totalduration
            if (data.details.totalduration) {
              levelDuration = data.details.totalduration;
            }
            // Sinon, calculer depuis les fragments
            else if (data.details.fragments && data.details.fragments.length > 0) {
              const lastFragment = data.details.fragments[data.details.fragments.length - 1];
              levelDuration = lastFragment.start + lastFragment.duration;
            }
            
            // TOUJOURS utiliser Math.max pour préserver la valeur la plus élevée (notamment celle de l'API)
            const videoDuration = video.duration || 0;
            if (levelDuration > 0 && isFinite(levelDuration)) {
              // Utiliser la durée la plus grande entre celle calculée, video.duration, et la valeur actuelle
              // Cela garantit que la valeur de l'API (634.6s) n'est jamais écrasée
              const finalDuration = Math.max(levelDuration, videoDuration);
              applyDurationCandidate(finalDuration);
            }
          }
        });
        
        // Écouter FRAG_LOADED pour mettre à jour la durée si elle devient plus précise
        // NOTE: Pour les playlists dynamiques, cela peut être la durée du buffer
        // On privilégie toujours video.duration si disponible
        hls.on(window.Hls.Events.FRAG_LOADED, (event: any, data: any) => {
          if (data && data.details && data.details.totalduration) {
            const fragDuration = data.details.totalduration;
            const videoDuration = video.duration || 0;
            // TOUJOURS utiliser Math.max pour préserver la valeur la plus élevée (notamment celle de l'API)
            // Utiliser la durée la plus grande entre celle du fragment, video.duration, et la valeur actuelle
            const finalDuration = Math.max(fragDuration, videoDuration);
            applyDurationCandidate(finalDuration);
          }
        });

        // Jellyfin handleHlsJsMediaError: recovery MEDIA_ERR_DECODE / MEDIA_ERROR
        const handleHlsJsMediaError = (): boolean => {
          const hls = hlsRef.current;
          if (!hls) return false;
          const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
          const recoverDecodingErrorDate = recoverDecodingErrorDateRef.current;
          const recoverSwapAudioCodecDate = recoverSwapAudioCodecDateRef.current;

          if (!recoverDecodingErrorDate || now - recoverDecodingErrorDate > 3000) {
            recoverDecodingErrorDateRef.current = now;
            console.debug('[useHlsPlayer] Tentative de récupération MEDIA_ERROR...');
            hls.recoverMediaError();
            return true;
          }
          if (!recoverSwapAudioCodecDate || now - recoverSwapAudioCodecDate > 3000) {
            recoverSwapAudioCodecDateRef.current = now;
            console.debug('[useHlsPlayer] Tentative swap audio + récupération MEDIA_ERROR...');
            hls.swapAudioCodec();
            hls.recoverMediaError();
            return true;
          }
          console.error('[useHlsPlayer] Impossible de récupérer après MEDIA_ERROR');
          return false;
        };

        hls.on(window.Hls.Events.ERROR, (event: any, data: any) => {
          const HlsErrorTypes = window.Hls.ErrorTypes;
          const statusCode = data?.response?.code;
          const errLevel = typeof data?.level === 'number' ? data.level : data?.frag?.level;
          if (
            typeof errLevel === 'number' &&
            errLevel > 0 &&
            (data.details === 'levelLoadError' ||
              data.details === 'fragLoadError' ||
              data.details === 'fragLoadTimeOut') &&
            pinHlsToLowestLevel(hls)
          ) {
            if (data.fatal) {
              try {
                hls.startLoad();
              } catch (_) {
                /* ignore */
              }
            }
            return;
          }

          // Jellyfin bindEventsToHlsPlayer: erreur réseau avec code >= 400 → destroy
          if (data.type === HlsErrorTypes?.NETWORK_ERROR && typeof statusCode === 'number' && statusCode >= 400) {
            // Erreur sur un SEGMENT en pleine lecture (pas la playlist, pas de seek en cours) :
            // ne jamais recharger la source ici. hls.loadSource() détache/rattache la MediaSource
            // → <video> remis en pause, buffer vidé, et sans `seek=` le serveur régénère depuis 0 :
            // la position de reprise n'arrive jamais et la lecture reste figée jusqu'à ce que
            // l'utilisateur appuie sur lecture ou fasse un petit seek.
            const isMidPlaybackFragError =
              !!data.frag &&
              hasStartedPlayingRef.current &&
              pendingSeekRef.current <= 0 &&
              !seekLoadUrlRef.current;
            if (isMidPlaybackFragError && statusCode >= 500) {
              // 503 = segment encore en génération : hls.js réessaie lui-même (fragLoadPolicy).
              if (!data.fatal) return;
              // Retries hls.js épuisés : relancer le chargement à la position courante, sans démontage.
              const resumeAt = Number.isFinite(video.currentTime) ? video.currentTime : 0;
              const wasPlaying = !video.paused;
              console.debug('[useHlsPlayer] segment', statusCode, 'en lecture → startLoad @', resumeAt.toFixed(1));
              window.setTimeout(() => {
                if (hlsRef.current !== hls) return;
                try {
                  hls.startLoad(resumeAt);
                } catch (_) {
                  /* ignore */
                }
                if (wasPlaying && video.paused) video.play().catch(() => {});
              }, 2000);
              return;
            }
            if (
              isMidPlaybackFragError &&
              statusCode === 404 &&
              !useStreamTorrentUrl &&
              segment404RetryCountRef.current < 2 &&
              Number.isFinite(video.currentTime) &&
              video.currentTime > 0.25
            ) {
              // Segment disparu (FFmpeg arrêté / cache nettoyé) : même chemin qu'un seek utilisateur
              // (playlist `seek=` → le serveur relance la génération à cette position, lecture conservée).
              segment404RetryCountRef.current += 1;
              const resumeAt = video.currentTime;
              console.debug('[useHlsPlayer] 404 segment en lecture → reloadWithSeek @', resumeAt.toFixed(1));
              window.setTimeout(() => {
                if (hlsRef.current !== hls) return;
                const reload = reloadWithSeekRef.current;
                if (reload) reload(resumeAt);
              }, 1000);
              return;
            }
            // 503/202 = playlist seek en cours de génération côté backend (cf. Jellyfin: nouveau stream URL avec position)
            const seekUrl = seekLoadUrlRef.current;
            // 503/202 = playlist seek en cours de génération (backend peut prendre 2-5 min pour un long film avec seek lointain)
            if ((statusCode === 503 || statusCode === 202) && pendingSeekRef.current > 0 && seekUrl && seekLoadRetryCountRef.current < 25) {
              seekLoadRetryCountRef.current += 1;
              const retryAfterHeader = data?.response?.headers?.['Retry-After'] ?? data?.response?.headers?.['retry-after'];
              const retryAfterSec = typeof retryAfterHeader === 'string' ? parseInt(retryAfterHeader, 10) : NaN;
              // Délais progressifs : courts au début (on peut avoir des résultats rapides), longs ensuite
              // car le backend peut prendre 30-60s pour un seek lointain (segment >800 sur un film de 83 min)
              const baseDelays = [3000, 5000, 8000, 10000, 12000, 15000, 20000, 25000, 30000, 35000]; // 10 délais
              const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
                ? retryAfterSec * 1000
                : baseDelays[Math.min(seekLoadRetryCountRef.current - 1, baseDelays.length - 1)] ?? 35000;
              emitPlaybackStep('retry_503', { attempt: seekLoadRetryCountRef.current });
              console.debug('[useHlsPlayer] 503/202 sur reloadWithSeek, retry', seekLoadRetryCountRef.current, 'dans', delayMs / 1000, 's');
              window.setTimeout(() => {
                if (hlsRef.current && seekLoadUrlRef.current === seekUrl) {
                  try {
                    hlsRef.current.loadSource(seekUrl);
                  } catch (e) {
                    pendingSeekRef.current = 0;
                    seekLoadUrlRef.current = null;
                    setPendingSeekPosition(0);
                    setIsLoading(false);
                  }
                }
              }, delayMs);
              return;
            }
            // Après 15 retries (environ 5 minutes), abandonner et afficher une erreur
            if (
              (statusCode === 503 || statusCode === 202) &&
              pendingSeekRef.current > 0 &&
              seekUrl &&
              seekLoadRetryCountRef.current >= 25 &&
              hlsRef.current
            ) {
              console.error('[useHlsPlayer] 503 après 25 retries (8+ min) → abandon du seek, le serveur n\'a pas terminé la génération');
              pendingSeekRef.current = 0;
              seekLoadUrlRef.current = null;
              setPendingSeekPosition(0);
              setError('Le serveur met trop de temps à générer la vidéo. Réessayez plus tard.');
              setIsLoading(false);
              return;
            }
            // 503 pendant restauration progressive : retry avec délai (éviter boucle fallback ↔ progressive)
            if (
              (statusCode === 503 || statusCode === 202) &&
              restoringProgressiveRef.current &&
              hlsRef.current
            ) {
              if (progressiveRestoreRetryCountRef.current < 2) {
                progressiveRestoreRetryCountRef.current += 1;
                const originalUrl = buildHlsUrl(false);
                const delayMs = 4000;
                console.debug('[useHlsPlayer] 503 sur playlist progressive, retry', progressiveRestoreRetryCountRef.current, 'dans', delayMs / 1000, 's');
                window.setTimeout(() => {
                  if (hlsRef.current) {
                    try {
                      currentSrcRef.current = originalUrl;
                      hlsRef.current.loadSource(originalUrl);
                      setIsLoading(true);
                    } catch (e) {
                      restoringProgressiveRef.current = false;
                      progressiveRestoreRetryCountRef.current = 0;
                    }
                  }
                }, delayMs);
                return;
              }
              restoringProgressiveRef.current = false;
              // ne pas remettre progressiveRestoreRetryCountRef à 0 pour éviter de ré-entrer le bloc fallback ci-dessous
            }
            // 503 sur rechargement de niveau (même URL seek) après Seek OK : pendingSeekRef est déjà à 0, retry avant de détruire
            const isSeekUrl = seekLoadUrlRef.current && (currentSrcRef.current === seekLoadUrlRef.current || (data?.response?.url && String(data.response.url).includes('force_vod=true') && String(data.response.url).includes('seek=')));
            if (
              (statusCode === 503 || statusCode === 202) &&
              isSeekUrl &&
              levelReload503RetryCountRef.current < 3 &&
              hlsRef.current
            ) {
              levelReload503RetryCountRef.current += 1;
              const urlToReload = seekLoadUrlRef.current || currentSrcRef.current;
              const delayMs = 2000;
              console.debug('[useHlsPlayer] 503 sur rechargement niveau (seek), retry', levelReload503RetryCountRef.current, 'dans', delayMs / 1000, 's');
              window.setTimeout(() => {
                if (hlsRef.current && urlToReload) {
                  try {
                    hlsRef.current.loadSource(urlToReload);
                  } catch (e) {
                    levelReload503RetryCountRef.current = 0;
                  }
                }
              }, delayMs);
              return;
            }
            // NOTE : Cette section "503 sur fallback -> playlist progressive" a été supprimée.
            // Maintenant qu'on n'utilise plus le fallback "force_vod sans seek", on n'a plus besoin
            // de revenir à la playlist progressive. Le client attend simplement que le serveur
            // finisse la génération du seek.
            // 404 sur un segment (playlist progressive : segment pas encore écrit) → retry par rechargement playlist
            if (
              statusCode === 404 &&
              data.frag &&
              hlsRef.current &&
              segment404RetryCountRef.current < 2
            ) {
              segment404RetryCountRef.current += 1;
              const url = currentSrcRef.current;
              const resumeAt =
                Number.isFinite(video.currentTime) && video.currentTime > 0.25
                  ? video.currentTime
                  : 0;
              if (resumeAt > 0) {
                pendingSeekRef.current = resumeAt;
                setPendingSeekPosition(resumeAt);
              }
              console.debug(
                '[useHlsPlayer] 404 segment, rechargement playlist (retry',
                segment404RetryCountRef.current,
                resumeAt > 0 ? `, reprise @${resumeAt.toFixed(1)}s` : '',
                ')'
              );
              window.setTimeout(() => {
                if (hlsRef.current && url) {
                  try {
                    hlsRef.current.loadSource(url);
                    setIsLoading(true);
                  } catch (e) {
                    segment404RetryCountRef.current = 0;
                    pendingSeekRef.current = 0;
                    setPendingSeekPosition(0);
                  }
                }
              }, 2000);
              return;
            }

            // 503/202 sur chargement initial : playlist/transcode en cours côté backend (tous flux, ex. bibliothèque)
            // stream-torrent : plus de retries (torrent peut rester en "initializing" longtemps)
            const url = currentSrcRef.current;
            const isStreamTorrent = typeof url === 'string' && url.includes('/api/stream-torrent/');
            const maxInitialRetries = isStreamTorrent ? 10 : 30;
            if (
              (statusCode === 503 || statusCode === 202) &&
              url &&
              !seekLoadUrlRef.current &&
              initialLoad503RetryCountRef.current < maxInitialRetries &&
              hlsRef.current
            ) {
              initialLoad503RetryCountRef.current += 1;
              setIsLoading(true);
              setLoadingStatusMessage(
                t('playback.hls.preparingTranscode') || t('playback.preparingStream')
              );
              const retryAfterHeader = data?.response?.headers?.['Retry-After'] ?? data?.response?.headers?.['retry-after'];
              const retryAfterSec = typeof retryAfterHeader === 'string' ? parseInt(retryAfterHeader, 10) : NaN;
              const defaultDelays = [2000, 2000, 3000, 3000, 4000, 4000, 5000, 5000, 6000, 6000, 8000, 8000, 10000, 10000, 12000, 15000, 15000, 20000];
              const streamTorrentDelays = [5000, 5000, 10000, 10000, 15000, 15000, 20000, 20000, 25000, 25000];
              const delays = isStreamTorrent ? streamTorrentDelays : defaultDelays;
              const defaultDelayMs = delays[initialLoad503RetryCountRef.current - 1] ?? (isStreamTorrent ? 25000 : 20000);
              const delayMs =
                Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : defaultDelayMs;
              console.debug(
                '[useHlsPlayer] 503/202 chargement initial, retry',
                initialLoad503RetryCountRef.current,
                '/',
                maxInitialRetries,
                'dans',
                delayMs / 1000,
                's' + (isStreamTorrent ? ' (stream-torrent)' : '')
              );
              window.setTimeout(() => {
                if (hlsRef.current && currentSrcRef.current === url) {
                  try {
                    hlsRef.current.loadSource(url);
                  } catch (e) {
                    initialLoad503RetryCountRef.current = 0;
                  }
                }
              }, delayMs);
              return;
            }

            console.debug('[useHlsPlayer] Erreur HLS réponse HTTP:', statusCode);
            restoringProgressiveRef.current = false;
            progressiveRestoreRetryCountRef.current = 0;
            segment404RetryCountRef.current = 0;
            initialLoad503RetryCountRef.current = 0;
            setLoadingStatusMessage(null);
            try {
              hls.destroy();
            } catch (_) {}
            hlsRef.current = null;
            seekLoadUrlRef.current = null;
            let defaultMsg = `Erreur serveur HLS (HTTP ${statusCode})`;
            if (statusCode === 422) {
              defaultMsg =
                'SPARSE_OR_EMPTY: Le fichier est sparse ou vide (aucune donnée téléchargée). Lecture impossible.';
            } else {
              const responseText =
                typeof data?.response?.text === 'string'
                  ? data.response.text
                  : typeof data?.response?.code === 'string'
                    ? data.response.code
                    : '';
              if (
                typeof responseText === 'string' &&
                responseText.includes('SPARSE_OR_EMPTY')
              ) {
                defaultMsg = responseText.includes('SPARSE_OR_EMPTY')
                  ? responseText
                  : 'SPARSE_OR_EMPTY: Fichier sparse/vide.';
              }
            }
            setError(defaultMsg);
            setIsLoading(false);
            onErrorRef.current?.(new Error(defaultMsg));
            return;
          }

          if (data.fatal) {
            console.error('[useHlsPlayer] Erreur HLS fatale:', {
              type: data.type,
              details: data.details,
              fatal: data.fatal,
              frag: data.frag,
              response: data.response,
              hlsUrl: effectiveHlsUrl,
            });

            // Jellyfin: MEDIA_ERROR → handleHlsJsMediaError (recover ou swap audio)
            if (data.type === HlsErrorTypes?.MEDIA_ERROR) {
              if (handleHlsJsMediaError()) return;
              if (swallowFatalIfUhdFallback('media', hls)) return;
              try {
                hls.destroy();
              } catch (_) {}
              hlsRef.current = null;
              const msg = 'Erreur HLS fatale: impossible de récupérer après erreur média';
              setError(msg);
              setIsLoading(false);
              onErrorRef.current?.(new Error(msg));
              return;
            }

            // Jellyfin: NETWORK_ERROR fatal
            if (data.type === HlsErrorTypes?.NETWORK_ERROR) {
              if (statusCode === 0) {
                // CORS ou problème d'accès
                try {
                  hls.destroy();
                } catch (_) {}
                hlsRef.current = null;
                const msg = 'Erreur réseau HLS (accès refusé ou CORS)';
                setError(msg);
                setIsLoading(false);
                onErrorRef.current?.(new Error(msg));
                return;
              }
              // levelParsingError pendant un seek = réponse 503 vide que HLS.js n'a pas pu parser.
              // Ne pas appeler startLoad() (boucle infinie). Traiter comme un 503 et retry via seekUrl.
              const seekUrl = seekLoadUrlRef.current;
              if (
                data.details === 'levelParsingError' &&
                pendingSeekRef.current > 0 &&
                seekUrl &&
                seekLoadRetryCountRef.current < 25
              ) {
                seekLoadRetryCountRef.current += 1;
                const baseDelays = [3000, 5000, 8000, 10000, 12000, 15000, 20000, 25000, 30000, 35000];
                const delayMs = baseDelays[Math.min(seekLoadRetryCountRef.current - 1, baseDelays.length - 1)] ?? 35000;
                console.debug('[useHlsPlayer] levelParsingError pendant seek (503 vide), retry', seekLoadRetryCountRef.current, 'dans', delayMs / 1000, 's');
                window.setTimeout(() => {
                  if (hlsRef.current && seekLoadUrlRef.current === seekUrl) {
                    try {
                      hlsRef.current.loadSource(seekUrl);
                    } catch (e) {
                      pendingSeekRef.current = 0;
                      seekLoadUrlRef.current = null;
                      setPendingSeekPosition(0);
                      setIsLoading(false);
                    }
                  }
                }, delayMs);
                return;
              }
              // Tenter de récupérer
              console.debug('[useHlsPlayer] Erreur réseau fatale, tentative hls.startLoad()');
              try {
                hls.startLoad();
              } catch (_) {}
              return;
            }


            // Erreur fatale non-réseau, non-média: retry réseau ou destroy
            const isNetworkError = data.type === 'networkError' ||
                                  data.type === 'manifestLoadError' ||
                                  (typeof statusCode === 'number' && statusCode >= 500) ||
                                  (data.details && (
                                    data.details.includes('404') ||
                                    data.details.includes('Failed to fetch') ||
                                    data.details.includes('NetworkError')
                                  ));

            if (isNetworkError && retryCountRef.current < maxRetries) {
              retryCountRef.current++;
              const useForceVod = statusCode === 503 || statusCode === 202;
              const retryDelay = retryCountRef.current <= 3
                ? 500 * retryCountRef.current
                : Math.min(2000 * retryCountRef.current, 5000);
              
              console.log(`[useHlsPlayer] Erreur réseau HLS (tentative ${retryCountRef.current}/${maxRetries}), réessai avec force_vod=${useForceVod} dans ${retryDelay}ms...`, {
                type: data.type,
                details: data.details,
                statusCode,
                hlsUrl: effectiveHlsUrl,
              });
              
              // Détruire l'instance HLS actuelle
              try {
                hls.destroy();
              } catch (e) {}
              
              // Marquer l'instance comme invalidée pour forcer une réinit au retry
              hlsRef.current = null;
              currentSrcRef.current = null;
              
              // Réessayer après un délai en relançant initializeVideo
              retryTimeoutRef.current = window.setTimeout(() => {
                retryTimeoutRef.current = null;
                // Réinitialiser l'erreur et réessayer avec force_vod si 503/202
                setError(null);
                setIsLoading(true);
                initializeVideo(true, useForceVod).catch((e) => {
                  console.error('[useHlsPlayer] Erreur lors du retry:', e);
                  setError(e instanceof Error ? e.message : 'Erreur lors du retry');
                  setIsLoading(false);
                  onErrorRef.current?.(e instanceof Error ? e : new Error('Erreur lors du retry'));
                });
              }, retryDelay);
            } else {
              // Erreur fatale non-réseau ou trop de tentatives
              if (!isNetworkError && swallowFatalIfUhdFallback('fatal', hls)) return;
              let errorMsg: string;
              
              if (retryCountRef.current >= maxRetries) {
                const statusSuffix = typeof statusCode === 'number' ? ` (HTTP ${statusCode})` : '';
                errorMsg = `Erreur HLS: ${data.type}${statusSuffix} (trop de tentatives: ${retryCountRef.current})`;
                
                // Ajouter des suggestions selon le type d'erreur
                if (isNetworkError) {
                  errorMsg += '\n\nLa playlist HLS n\'est toujours pas disponible après plusieurs tentatives.';
                  errorMsg += '\n• Le fichier peut ne pas être complètement téléchargé';
                  errorMsg += '\n• La conversion HLS peut prendre plus de temps';
                  errorMsg += '\n• Vérifiez les logs du serveur pour plus de détails';
                  if (statusCode === 503) {
                    errorMsg += '\n• Vérifiez que FFmpeg est bien installé sur le serveur (HLS en dépend)';
                  }
                }
              } else {
                errorMsg = `Erreur HLS: ${data.type}`;
                if (data.details) {
                  errorMsg += `\nDétails: ${data.details}`;
                }
              }
              
              console.error('[useHlsPlayer] Erreur HLS fatale (non-récupérable):', {
                type: data.type,
                details: data.details,
                errorMsg,
                retryCount: retryCountRef.current,
              });
              
              setError(errorMsg);
              setIsLoading(false);
              onErrorRef.current?.(new Error(errorMsg));
            }
          } else {
            // Erreur non-fatale : bufferStalledError = buffer vide, reprendre le chargement
            if (data.details === 'bufferStalledError') {
              const resumeAt =
                Number.isFinite(video.currentTime) && video.currentTime > 0.25
                  ? Math.max(0, video.currentTime - 0.25)
                  : undefined;
              console.debug(
                '[useHlsPlayer] bufferStalledError, reprise du chargement (startLoad)',
                resumeAt != null ? `@${resumeAt.toFixed(1)}s` : ''
              );
              try {
                hls.startLoad(resumeAt);
              } catch (e) {
                console.warn('[useHlsPlayer] startLoad après bufferStalledError:', e);
              }
              return;
            }
            // bufferAppendError = SourceBuffer.appendBuffer a échoué (segment corrompu, codec, etc.)
            // Tenter recoverMediaError puis startLoad pour reconstruire le buffer.
            if (data.details === 'bufferAppendError') {
              console.debug('[useHlsPlayer] bufferAppendError, tentative recoverMediaError + startLoad');
              try {
                if (typeof hls.recoverMediaError === 'function') {
                  hls.recoverMediaError();
                }
                const pos = Number.isFinite(video.currentTime) && video.currentTime >= 0 ? video.currentTime : undefined;
                hls.startLoad(pos);
              } catch (e) {
                console.warn('[useHlsPlayer] recoverMediaError/startLoad après bufferAppendError:', e);
              }
              return;
            }
            // fragParsingError : fréquent avec MKV transcodé en HLS (surtout lors des seeks), non bloquant
            if (data.details === 'fragParsingError') return;
            console.warn('[useHlsPlayer] Erreur HLS non-fatale:', {
              type: data.type,
              details: data.details,
            });
          }
        });

        const mediaExtrasForSave = () => {
          const tty = tmdbTypeRef.current;
          if (tty !== 'tv') return undefined;
          const s = seriesSeasonRef.current;
          const e = seriesEpisodeRef.current;
          const v = variantIdRef.current;
          if (s == null && e == null && v == null) return undefined;
          return { season: s ?? undefined, episode: e ?? undefined, variantId: v ?? undefined };
        };

        // Sauvegarder la position périodiquement (maintenant directement en secondes)
        const savePositionInterval = setInterval(async () => {
          const currentTorrentId = torrentIdRef.current;
          const deviceId = getOrCreateDeviceId();
          // < 3 s : simple démarrage (ou seek de reprise pas encore appliqué) → ne pas écraser la reprise.
          if (video.currentTime > MIN_SAVE_POSITION_SECONDS && !(pendingSeekRef.current > 0)) {
            if (currentTorrentId) {
              savePlaybackPosition(currentTorrentId, deviceId, video.currentTime).catch(() => {});
            }
            const tid = tmdbIdRef.current;
            const tty = tmdbTypeRef.current;
            if (typeof tid === 'number' && (tty === 'movie' || tty === 'tv')) {
              savePlaybackPositionByMedia(tid, tty, deviceId, video.currentTime, mediaExtrasForSave()).catch(() => {});
            }
          }
        }, 10000); // Sauvegarder toutes les 10 secondes

        // Sauvegarder la position (sans toucher au buffer)
        const savePositionOnly = async () => {
          const deviceId = getOrCreateDeviceId();
          if (video.currentTime > MIN_SAVE_POSITION_SECONDS && !(pendingSeekRef.current > 0)) {
            const currentTorrentId = torrentIdRef.current;
            if (currentTorrentId) {
              try {
                await savePlaybackPosition(currentTorrentId, deviceId, video.currentTime);
              } catch (e) {
                console.warn('[useHlsPlayer] Erreur lors de la sauvegarde de position:', e);
              }
            }
            const tid = tmdbIdRef.current;
            const tty = tmdbTypeRef.current;
            if (typeof tid === 'number' && (tty === 'movie' || tty === 'tv')) {
              try {
                await savePlaybackPositionByMedia(tid, tty, deviceId, video.currentTime, mediaExtrasForSave());
              } catch (e) {
                console.warn('[useHlsPlayer] Erreur sauvegarde position (media):', e);
              }
            }
          }
        };

        const handleEndedWatched = () => {
          const tid = tmdbIdRef.current;
          const tty = tmdbTypeRef.current;
          const s = seriesSeasonRef.current;
          const e = seriesEpisodeRef.current;
          if (typeof tid === 'number' && tty === 'tv' && s != null && e != null && e > 0) {
            markEpisodeWatched(tid, s, e);
          }
        };
        const handleTimeUpdateWatched = () => {
          const tid = tmdbIdRef.current;
          const tty = tmdbTypeRef.current;
          const s = seriesSeasonRef.current;
          const e = seriesEpisodeRef.current;
          if (typeof tid !== 'number' || tty !== 'tv' || s == null || e == null || e <= 0) return;
          const dur = video.duration;
          if (!dur || !Number.isFinite(dur) || dur <= 0) return;
          if (video.currentTime / dur >= 0.92) markEpisodeWatched(tid, s, e);
        };
        video.addEventListener('ended', handleEndedWatched);
        video.addEventListener('timeupdate', handleTimeUpdateWatched);
        cleanupFunctions.push(() => {
          video.removeEventListener('ended', handleEndedWatched);
          video.removeEventListener('timeupdate', handleTimeUpdateWatched);
        });

        // Sauvegarde + arrêt du buffer (uniquement à la sortie / démontage)
        const savePositionAndStopBuffer = async () => {
          // Capturer CETTE instance : après l'await, hlsRef.current peut déjà pointer vers le
          // player recréé (changement de piste audio / qualité) — un stopLoad() dessus bloquait
          // la nouvelle source (playlist jamais demandée, aucun segment, transcodage orphelin).
          const ownHls = hls;
          await savePositionOnly();
          if (ownHls && ownHls.media) {
            try {
              ownHls.stopLoad();
            } catch (e) {
              console.warn('[useHlsPlayer] Erreur lors de l\'arrêt du buffer:', e);
            }
          }
        };

        const handleBeforeUnload = () => {
          savePositionAndStopBuffer();
          const fileId = hlsFileIdRef.current;
          if (fileId && typeof navigator.sendBeacon === 'function') {
            const url = `${baseUrl}/api/media/cache/unregister`;
            const sent = navigator.sendBeacon(
              url,
              new Blob([JSON.stringify({ file_id: fileId })], { type: 'application/json' }),
            );
            if (sent) activeVideoRegisteredRef.current = false;
          }
          void unregisterActiveVideo();
        };

        // Ne pas appeler stopLoad() quand l'onglet est caché : ça coupait la lecture après quelques secondes
        // (visibilitychange peut se déclencher dans certains cas pendant la lecture). On sauvegarde seulement.
        const handleVisibilityChange = () => {
          if (document.hidden) {
            void savePositionOnly();
          }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        cleanupFunctions.push(() => {
          window.removeEventListener('beforeunload', handleBeforeUnload);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        });

        const fullCleanup = () => {
          reloadWithSeekRef.current = null;
          seekLoadUrlRef.current = null;
          seekFallbackTriedRef.current = false;
          clearInterval(savePositionInterval);
          // Sauvegarder la position et arrêter le buffer lors du cleanup
          savePositionAndStopBuffer();
          void unregisterActiveVideo();
          // Nouvelle URL (piste audio / qualité) = autre file_id côté serveur : le résoudre et
          // l'enregistrer à nouveau, sinon le nouveau transcodage n'est jamais désenregistré.
          hlsFileIdRef.current = null;
          if (fileIdPollTimeoutRef.current !== null) {
            clearTimeout(fileIdPollTimeoutRef.current);
            fileIdPollTimeoutRef.current = null;
          }
          // Nettoyer tous les event listeners
          cleanupFunctions.forEach(cleanup => cleanup());
          if (seekVerifyTimeoutRef.current !== null) {
            clearTimeout(seekVerifyTimeoutRef.current);
            seekVerifyTimeoutRef.current = null;
          }
          if (retryTimeoutRef.current !== null) {
            clearTimeout(retryTimeoutRef.current);
            retryTimeoutRef.current = null;
          }
          if (pauseUnregisterTimeoutRef.current !== null) {
            clearTimeout(pauseUnregisterTimeoutRef.current);
            pauseUnregisterTimeoutRef.current = null;
          }
          // Plus besoin de révoquer les Blob URLs, on utilise des URLs HLS
          blobUrlRef.current = null;
          // Arrêter la lecture immédiatement (évite l'audio qui continue après fermeture)
          if (video) {
            video.pause();
            video.src = '';
            video.load();
          }
          if (hlsRef.current) {
            try {
              hlsRef.current.destroy();
            } catch (e) {}
            hlsRef.current = null;
          }
          // Réinitialiser le compteur de retry
          retryCountRef.current = 0;
        };
        fullCleanupRef.current = fullCleanup;
        return fullCleanup;
      } catch (e) {
        const errorMsg = e instanceof Error ? e.message : 'Erreur inconnue';
        setError(errorMsg);
        setIsLoading(false);
        onErrorRef.current?.(e instanceof Error ? e : new Error(errorMsg));
        return () => {};
      }
    };

    let cleanupFromInit: (() => void) | null = null;
    let cancelled = false;
    let effectCleanupRan = false;
    void initializeVideo().then((fn) => {
      if (cancelled) {
        // Le nettoyage est partagé avec le lecteur suivant : ne pas le relancer
        // si l'effet l'a déjà exécuté, ni détruire un lecteur plus récent.
        if (!effectCleanupRan && fn && fullCleanupRef.current === fn) {
          fullCleanupRef.current = null;
          try {
            fn();
          } catch {
            // ignore
          }
        }
        return;
      }
      cleanupFromInit = fn;
    });

    // Filet : si le chargement reste bloqué (ex. seek serveur en course) trop longtemps,
    // surface une erreur au lieu de rester sur « CHARGEMENT 0 % ».
    const stuckMessage =
      'La lecture ne démarre pas. Vérifiez la connexion au serveur, puis réessayez.';
    let stuckErrorShown = false;
    const clearStuckError = () => {
      if (cancelled || !stuckErrorShown) return;
      if (!hasStartedPlayingRef.current && !hasMediaPlaybackStarted(video)) return;
      stuckErrorShown = false;
      setError((prev) => (prev === stuckMessage ? null : prev));
      video.removeEventListener('playing', clearStuckError);
      video.removeEventListener('timeupdate', clearStuckError);
    };
    const showStuckError = () => {
      if (cancelled) return;
      if (hasStartedPlayingRef.current || hasMediaPlaybackStarted(video)) return;
      stuckErrorShown = true;
      setError((prev) => (prev ? prev : stuckMessage));
      setIsLoading(false);
      setLoadingStatusMessage(null);
      video.addEventListener('playing', clearStuckError);
      video.addEventListener('timeupdate', clearStuckError);
    };
    let stuckTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (hasStartedPlayingRef.current || hasMediaPlaybackStarted(video)) return;
      // Média reçu ou lecture manuelle : respecter le délai de démarrage existant (90 s).
      const manualStart = canAutoPlayRef.current !== undefined && !canAutoPlayRef.current();
      if (manualStart || video.readyState >= 1) {
        stuckTimer = window.setTimeout(showStuckError, 45000);
        return;
      }
      showStuckError();
    }, 45000);

    // Nettoyer lors du démontage ou changement de deps : appeler le cleanup complet
    return () => {
      cancelled = true;
      window.clearTimeout(stuckTimer);
      video.removeEventListener('playing', clearStuckError);
      video.removeEventListener('timeupdate', clearStuckError);
      const cleanup = fullCleanupRef.current ?? cleanupFromInit;
      if (cleanup) {
        effectCleanupRan = true;
        fullCleanupRef.current = null;
        try {
          cleanup();
        } catch (e) {
          console.warn('[useHlsPlayer] Erreur lors du cleanup:', e);
        }
      }
      if (retryTimeoutRef.current !== null) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      if (fileIdPollTimeoutRef.current !== null) {
        clearTimeout(fileIdPollTimeoutRef.current);
        fileIdPollTimeoutRef.current = null;
      }
      retryCountRef.current = 0;
    };
    // IMPORTANT: Utiliser des dépendances stabilisées pour éviter les réinitialisations multiples
    // maxHeight : changement de qualité → nouvelle URL ; src / useStreamTorrentUrlProp : mode stream-torrent
  }, [playerRuntimeReady, src, infoHash, filePath, baseUrlProp, streamBackendUrl, maxHeight, audioIndex, useStreamTorrentUrlProp, seriesSeason, seriesEpisode, variantId]);

  // Fonction pour arrêter le buffer manuellement (utile lors de la fermeture).
  // Appelle le cleanup complet : pause vidéo + unregister backend (arrêt FFmpeg) + destroy HLS.
  const stopBuffer = () => {
    const cleanup = fullCleanupRef.current;
    if (cleanup) {
      fullCleanupRef.current = null; // éviter double exécution
      try {
        cleanup();
      } catch (e) {
        console.warn('[useHlsPlayer] Erreur lors de l\'arrêt du buffer:', e);
      }
      return;
    }
    // Fallback si HLS pas encore initialisé
    if (hlsRef.current && hlsRef.current.media) {
      try {
        hlsRef.current.stopLoad();
        const video = hlsRef.current.media;
        if (video) {
          video.pause();
          video.src = '';
          video.load();
        }
      } catch (e) {
        console.warn('[useHlsPlayer] Erreur lors de l\'arrêt manuel du buffer:', e);
      }
    }
    // Toujours tenter unregister au cas où (file_id peut exister sans HLS prêt / register échoué)
    const fileId = hlsFileIdRef.current;
    if (fileId) {
      activeVideoRegisteredRef.current = false;
      const baseUrl = (baseUrlProp && baseUrlProp.trim()) || serverApi.getServerUrl();
      fetch(`${baseUrl}/api/media/cache/unregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: fileId }),
      }).catch(() => {});
    }
  };

  const reloadWithSeek = (seekSeconds: number) => {
    reloadWithSeekRef.current?.(seekSeconds);
  };

  return {
    videoRef,
    hlsRef,
    isLoading,
    playbackStarted,
    pendingSeekPosition,
    error,
    hlsLoaded,
    loadingStatusMessage,
    stopBuffer,
    reloadWithSeek,
    resumedFromSeconds,
  };
}
