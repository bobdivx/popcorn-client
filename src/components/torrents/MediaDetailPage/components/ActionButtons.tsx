import { useEffect, useState } from 'preact/hooks';
import {
  Play,
  RotateCw,
  Download,
  Link2,
  Check,
  Trash2,
  Radio,
  Bookmark,
  BookmarkCheck,
  RefreshCw,
  Info,
  MoreHorizontal,
  Film,
} from 'lucide-preact';
import type { MediaDetailPageProps } from '../types';
import type { ClientTorrentStats } from '../../../../lib/client/types';
import { useI18n } from '../../../../lib/i18n/useI18n';
import {
  derivePlaybackPhase,
  isTorrentReallyComplete,
} from '../../../streaming/player-shared/derivePlaybackPhase';
import { PlaybackStatusSurface } from '../../../streaming/player-shared/components/PlaybackStatusSurface';
import { Modal } from '../../../ui/Modal';
import { DsLoader } from '../../../ui/DsLoader';
import { isTVPlatform } from '../../../../lib/utils/device-detection';
import { getLibraryDisplayConfig } from '../../../../lib/utils/library-display-config';
import { candidatesExcluding3DUnlessAllowed } from '../../../../lib/torrents/is3dTorrent';
import { MediaDetailBackLink } from './ActionsRow';
import { setMovieWatched, useMovieWatchState } from '../../../../lib/watchedMovies';
import type { Ref } from 'preact';
import { TORRENT_FEATURES_ENABLED, isTorrentModuleAvailable } from '../../../../lib/distribution';

interface ActionButtonsProps {
  torrent: MediaDetailPageProps['torrent'];
  allVariants?: MediaDetailPageProps['torrent'][];
  isAvailableLocally: boolean;
  isStreamingThisTorrent?: boolean;
  canStream: boolean;
  isExternal: boolean;
  hasInfoHash: boolean;
  streamingTorrentActive?: boolean;
  magnetCopied: boolean;
  downloadingToClient: boolean;
  deletingMedia: boolean;
  savedPlaybackPosition?: number | null;
  torrentStats?: ClientTorrentStats | null;
  countdownRemaining?: number | null;
  isPackWithMultipleFiles?: boolean;
  selectedPackEpisodePreviewIndex?: number | null;
  onDownloadSingleEpisode?: (fileIndex: number) => void | Promise<void>;
  onPlaySingleEpisode?: (fileIndex: number) => void | Promise<void>;
  onPlay: () => void;
  onPlayAuto?: (bestTorrent: MediaDetailPageProps['torrent']) => void;
  onPlayFromBeginning?: () => void;
  onDownload: () => void;
  onDownloadTorrent: () => void;
  onDownloadAllEpisodes?: () => void;
  /** « Tout télécharger » en cours : progression (sources traitées / total). */
  downloadAllProgress?: { done: number; total: number } | null;
  onCancelDownload?: () => void;
  onCopyMagnet: () => void;
  onDeleteMedia: () => void;
  watchLater?: {
    isFavorite: boolean;
    loading: boolean;
    onToggle: () => void | Promise<void>;
  };
  /** Rafraîchir les épisodes depuis les indexeurs (séries TMDB). */
  seriesIndexerRefresh?: {
    busy: boolean;
    onRefresh: () => void | Promise<void>;
  };
  /** Dossier série (bibliothèque) — bouton Info + modal. */
  seriesLibraryPath?: string | null;
  /** Films : ouvrir la modal info technique (chemin / indexer). */
  onOpenMovieTechInfo?: () => void;
  /** TV : bande-annonce dans le menu Plus. */
  onPlayTrailer?: () => void;
  backHref?: string;
  backLinkRef?: Ref<HTMLAnchorElement>;
}

function selectBestTorrent(variants: MediaDetailPageProps['torrent'][]): MediaDetailPageProps['torrent'] | null {
  if (!variants || variants.length === 0) return null;
  const allow3d = getLibraryDisplayConfig().allow3dTorrents === true;
  const pool = candidatesExcluding3DUnlessAllowed(variants, allow3d);
  const list = pool.length > 0 ? pool : allow3d ? variants : [];
  if (list.length === 0) return null;
  const getQualityScore = (t: MediaDetailPageProps['torrent']): number => {
    let score = 0;
    const quality = t.quality;
    const full = quality?.full?.toUpperCase() || '';
    const resolution = quality?.resolution?.toUpperCase() || '';
    const source = quality?.source?.toUpperCase() || '';
    if (full.includes('REMUX') || source.includes('REMUX') || full.includes('BLURAY')) score += 1000;
    if (resolution === '4K' || resolution === '2160P' || resolution === 'UHD' || resolution.includes('2160')) score += 500;
    else if (resolution === '1080P' || resolution.includes('1080')) score += 300;
    else if (resolution === '720P' || resolution.includes('720')) score += 100;
    if (full.includes('HDR') || full.includes('DOLBY')) score += 50;
    const codec = quality?.codec?.toUpperCase() || '';
    if (codec === 'X265' || codec === 'H265' || codec === 'HEVC') score += 30;
    else if (codec === 'AV1') score += 25;
    else if (codec === 'X264' || codec === 'H264') score += 10;
    score += (t.seedCount || 0) * 0.1;
    return score;
  };
  return [...list].sort((a, b) => getQualityScore(b) - getQualityScore(a))[0] || null;
}

export function ActionButtons({
  torrent,
  isAvailableLocally,
  isStreamingThisTorrent = false,
  canStream,
  isExternal: _isExternal,
  hasInfoHash,
  streamingTorrentActive = false,
  magnetCopied,
  downloadingToClient,
  deletingMedia,
  savedPlaybackPosition,
  torrentStats,
  countdownRemaining = null,
  isPackWithMultipleFiles = false,
  selectedPackEpisodePreviewIndex = null,
  onDownloadSingleEpisode: onDownloadSingleEpisodeProp,
  onPlaySingleEpisode,
  onPlay,
  onPlayFromBeginning,
  onDownload,
  onDownloadTorrent,
  onDownloadAllEpisodes: onDownloadAllEpisodesProp,
  downloadAllProgress = null,
  onCancelDownload,
  onCopyMagnet,
  onDeleteMedia,
  watchLater,
  seriesIndexerRefresh: seriesIndexerRefreshProp,
  seriesLibraryPath,
  onOpenMovieTechInfo,
  onPlayTrailer,
  backHref,
  backLinkRef,
}: ActionButtonsProps) {
  // Actions torrent (télécharger, magnet, supprimer) : build avec torrent ET serveur avec le module.
  const TORRENT_UI = TORRENT_FEATURES_ENABLED && isTorrentModuleAvailable();
  const { t } = useI18n();
  // Version store (PUBLIC_DISTRIBUTION=play) : aucune action de téléchargement / indexers.
  const onDownloadSingleEpisode = TORRENT_UI ? onDownloadSingleEpisodeProp : undefined;
  const onDownloadAllEpisodes = TORRENT_UI ? onDownloadAllEpisodesProp : undefined;
  const seriesIndexerRefresh = TORRENT_UI ? seriesIndexerRefreshProp : undefined;
  const isMovieDetail =
    torrent.tmdbType === 'movie' && typeof torrent.tmdbId === 'number' && torrent.tmdbId > 0;
  const movieWatch = useMovieWatchState(isMovieDetail ? torrent.tmdbId : null, isMovieDetail);
  const [movieToggleBusy, setMovieToggleBusy] = useState(false);
  const isTV = isTVPlatform();
  const [showSeriesPathModal, setShowSeriesPathModal] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  // Reste vrai après le clic, jusqu'à la fin ou l'annulation. Sinon la carte
  // disparaît dès que downloadingToClient repasse à false (torrent encore à 0 %).
  const [downloadSession, setDownloadSession] = useState(false);
  useEffect(() => {
    if (downloadingToClient) {
      setDownloadSession(true);
      return;
    }
    const state = (torrentStats?.state || '').toLowerCase();
    const finished = state === 'completed' || state === 'seeding' || isAvailableLocally;
    if (!torrentStats || finished) setDownloadSession(false);
  }, [downloadingToClient, torrentStats, isAvailableLocally]);
  const hasSavedPosition = savedPlaybackPosition !== null && savedPlaybackPosition !== undefined && savedPlaybackPosition > 0;

  const stateLower = typeof torrentStats?.state === 'string' ? torrentStats.state.toLowerCase() : '';
  const phaseDerived = derivePlaybackPhase({
    playStatus: downloadingToClient
      ? 'adding'
      : torrentStats
        ? stateLower === 'queued' || stateLower === 'checking'
          ? 'adding'
          : stateLower === 'downloading'
            ? 'downloading'
            : 'idle'
        : 'idle',
    torrentStats,
    hasVideoFiles: isAvailableLocally,
    isActiveSession: downloadingToClient || !!torrentStats,
  });
  const isDownloading =
    phaseDerived.phase === 'downloading' ||
    phaseDerived.phase === 'findingPeers' ||
    phaseDerived.phase === 'resolving';
  const isChecking = phaseDerived.phase === 'checking' || stateLower === 'checking';
  const isCompleted = isTorrentReallyComplete(torrentStats, { hasVideoFiles: isAvailableLocally });
  const progressPercent =
    phaseDerived.progressPercent != null ? Math.round(phaseDerived.progressPercent) : 0;
  const isDownloadComplete = isCompleted || isAvailableLocally;
  // Après reboot : état queued/downloading à 0% sans activité → ne pas masquer Lire.
  const looksStaleQueuedZero =
    !!torrentStats &&
    !isChecking &&
    (stateLower === 'queued' || stateLower === 'downloading') &&
    (phaseDerived.progressPercent ?? 0) <= 0.1 &&
    (torrentStats.downloaded_bytes ?? 0) === 0 &&
    (torrentStats.download_speed ?? 0) === 0 &&
    (torrentStats.peers_connected ?? 0) === 0;

  // Clic « Télécharger » : afficher la carte tout de suite (queued / 0 pair / 0 %),
  // sans attendre le premier octet. looksStaleQueuedZero ne s'applique qu'au
  // rechargement de page (torrent déjà en file, sans activité).
  const userJustStartedDownload =
    downloadingToClient || (downloadSession && !!torrentStats);
  const hideAsStaleQueued = looksStaleQueuedZero && !userJustStartedDownload;

  const hasActiveDownloadStats =
    !!torrentStats &&
    !isDownloadComplete &&
    !isAvailableLocally &&
    !hideAsStaleQueued &&
    !isChecking &&
    (phaseDerived.isActivelyDownloading ||
      (userJustStartedDownload &&
        (phaseDerived.phase === 'resolving' ||
          phaseDerived.phase === 'findingPeers' ||
          phaseDerived.phase === 'downloading')));

  const isDownloadInProgress =
    ((!!torrentStats &&
      !isDownloadComplete &&
      !isAvailableLocally &&
      !hideAsStaleQueued &&
      !isChecking) ||
      downloadingToClient);
  const showProgressInButton = hasActiveDownloadStats;
  const displayProgressPercent = hasActiveDownloadStats ? progressPercent : 0;
  const showProgressNextToCancel =
    !isStreamingThisTorrent &&
    isDownloadInProgress &&
    !!onCancelDownload &&
    !!torrentStats &&
    hasActiveDownloadStats;

  const isLocalTorrent =
    torrent.id?.startsWith('local_') ||
    torrent.slug?.startsWith('local_') ||
    torrent.infoHash?.startsWith('local_') ||
    !!(torrent as any).downloadPath;

  const shouldShowButton = !isAvailableLocally || isDownloadComplete || (isAvailableLocally && hasInfoHash) || isLocalTorrent || (streamingTorrentActive && canStream) || (isChecking && hasInfoHash);
  const shouldShowPlayButton =
    isLocalTorrent ||
    (isAvailableLocally && hasInfoHash) ||
    isDownloadComplete ||
    (isChecking && hasInfoHash) ||
    (streamingTorrentActive && canStream);
  // Pendant la vérif, on préfère « Lire » (fichiers sur disque) plutôt qu'une carte de progression.
  const showCheckingStatus =
    isChecking &&
    !isDownloadComplete &&
    !isAvailableLocally &&
    !isStreamingThisTorrent &&
    !!torrentStats &&
    !shouldShowPlayButton;
  const isPlayStreamingMode = shouldShowPlayButton && streamingTorrentActive && canStream && !isAvailableLocally && !isDownloadComplete;
  const showDownloadButtonAlongsidePlay =
    TORRENT_UI &&
    streamingTorrentActive && canStream && shouldShowPlayButton &&
    !isDownloadComplete && !showProgressNextToCancel && !downloadingToClient;

  // Pack multi-fichiers : le bouton principal doit agir sur l'épisode sélectionné, jamais sur tout le pack.
  const isPackEpisodeSelected = isPackWithMultipleFiles && selectedPackEpisodePreviewIndex != null;
  /** Preview = pack listé avant ajout (pas encore d'infoHash côté client). */
  const isPackPreview = isPackWithMultipleFiles && !hasInfoHash;
  /** Série TV : lecture / téléchargement par épisode dans le carrousel — pas de pill « Lire » global (sauf pack preview). */
  const hidePrimaryPlayForTvSeries = torrent.tmdbType === 'tv' && !isPackPreview && !isPackEpisodeSelected;
  const canPlayPackPreviewEpisode = isPackEpisodeSelected && canStream && onPlaySingleEpisode != null;
  const canDownloadPackPreviewEpisode = isPackEpisodeSelected && onDownloadSingleEpisode != null;
  const primaryPackMode: 'play' | 'download' = canPlayPackPreviewEpisode ? 'play' : 'download';
  const isPrimaryPackSelectionMissing = isPackWithMultipleFiles && !isPackEpisodeSelected && !hasInfoHash;

  const showWatchLaterBtn = !!(
    watchLater &&
    torrent.tmdbId &&
    (torrent.tmdbType === 'movie' || torrent.tmdbType === 'tv')
  );
  const showMagnetBtn = TORRENT_UI && !!(
    torrent._externalMagnetUri ||
    (torrent._externalLink && torrent._externalLink.startsWith('magnet:'))
  );
  const showDeleteBtn = TORRENT_UI && (isAvailableLocally || isDownloadComplete) && hasInfoHash;
  const showPlayFromStart = !!(shouldShowPlayButton && hasSavedPosition && onPlayFromBeginning);
  const hasMoreActions = !!(
    onDownloadAllEpisodes ||
    showWatchLaterBtn ||
    showMagnetBtn ||
    showDeleteBtn ||
    seriesIndexerRefresh ||
    seriesLibraryPath ||
    onOpenMovieTechInfo ||
    (isTV && showPlayFromStart) ||
    (isTV && showDownloadButtonAlongsidePlay) ||
    (isTV && onPlayTrailer)
  );
  const hasSecondaryIconActions = !!(
    showWatchLaterBtn ||
    showMagnetBtn ||
    showDeleteBtn ||
    seriesIndexerRefresh ||
    seriesLibraryPath ||
    onOpenMovieTechInfo
  );
  const moreActionClass =
    'w-full min-h-[56px] tv:min-h-[68px] inline-flex items-center gap-3 px-4 rounded-xl bg-white/10 border border-white/15 text-white text-left text-lg tv:text-xl font-medium focus:outline-none focus:ring-4 focus:ring-primary-600/70 disabled:opacity-40';

  const showFreshDownloadCard =
    !isStreamingThisTorrent &&
    !isDownloadComplete &&
    !isAvailableLocally &&
    userJustStartedDownload;
  const showDownloadProgressCard =
    showFreshDownloadCard ||
    (!isStreamingThisTorrent &&
      (showProgressNextToCancel || hasActiveDownloadStats || showCheckingStatus) &&
      !!torrentStats);
  const hidePrimaryForDownloadCard =
    showFreshDownloadCard ||
    (isDownloadInProgress && !!onCancelDownload && showProgressNextToCancel);

  const showPrimaryActionRow =
    ((!hidePrimaryPlayForTvSeries || !shouldShowPlayButton) &&
      shouldShowButton &&
      !hidePrimaryForDownloadCard) ||
    (!isTV && !!onDownloadAllEpisodes) ||
    showDownloadButtonAlongsidePlay ||
    (isTV && hasMoreActions) ||
    (isPackWithMultipleFiles &&
      !(selectedPackEpisodePreviewIndex != null && (onDownloadSingleEpisode != null || (canStream && onPlaySingleEpisode != null))) &&
      !shouldShowPlayButton);

  const progressSurface = showDownloadProgressCard ? (
    <PlaybackStatusSurface
      variant="inline"
      playStatus={
        phaseDerived.phase === 'resolving' || phaseDerived.phase === 'checking'
          ? 'adding'
          : phaseDerived.phase === 'findingPeers' || phaseDerived.phase === 'downloading'
            ? 'downloading'
            : 'downloading'
      }
      torrentStats={torrentStats}
      posterUrl={torrent.imageUrl ?? null}
      imageUrl={torrent.heroImageUrl ?? torrent.imageUrl ?? null}
      title={torrent.cleanTitle || torrent.name || null}
      isActiveSession
      onCancel={showCheckingStatus ? undefined : onCancelDownload}
      cancelLabel={t('downloads.cancelDownload')}
      className="w-full max-w-2xl"
    />
  ) : null;

  return (
    <div
      className={`space-y-5 ${showDownloadProgressCard ? 'mb-4' : 'mb-8'}`}
      data-tv-zone="play"
      data-tv-page-action
    >
      {/* Pendant un téléchargement : la carte domine, les icônes suivent (alignées avec Info / qualité). */}
      {showDownloadProgressCard ? progressSurface : null}

      {/* ── Rangée principale ── */}
      <div className="flex flex-wrap gap-4 tv:gap-5 items-center overflow-visible">
        {!isTV && backHref ? (
          <MediaDetailBackLink
            backHref={backHref}
            backLinkRef={backLinkRef}
            label={t('common.back')}
          />
        ) : null}

        {/* Bouton Lire / Télécharger — gradient animé, rounded-full */}
        {(!hidePrimaryPlayForTvSeries || !shouldShowPlayButton) &&
          shouldShowButton &&
          !hidePrimaryForDownloadCard &&
          // Version store : uniquement « Lire » (jamais « Télécharger »).
          (TORRENT_UI ||
            (isPackEpisodeSelected ? primaryPackMode === 'play' : shouldShowPlayButton)) && (
          <button
            onClick={() => {
              // Override pack : Play/Download portent sur l'épisode sélectionné (only_files).
              if (isPackEpisodeSelected) {
                if (primaryPackMode === 'play' && canPlayPackPreviewEpisode) {
                  void onPlaySingleEpisode!(selectedPackEpisodePreviewIndex!);
                  return;
                }
                if (primaryPackMode === 'download' && canDownloadPackPreviewEpisode) {
                  void onDownloadSingleEpisode!(selectedPackEpisodePreviewIndex!);
                  return;
                }
              }
              shouldShowPlayButton ? onPlay() : onDownload();
            }}
            disabled={
              (countdownRemaining !== null && countdownRemaining > 0) ||
              isPrimaryPackSelectionMissing ||
              (isPackEpisodeSelected && !canPlayPackPreviewEpisode && !canDownloadPackPreviewEpisode)
            }
            title={
              isPackEpisodeSelected
                ? primaryPackMode === 'play'
                  ? t('mediaDetail.playThisEpisode')
                  : t('mediaDetail.downloadThisEpisode')
                : isPlayStreamingMode
                  ? t('playback.playStreamingLabel')
                  : shouldShowPlayButton && hasSavedPosition
                    ? t('dashboard.resumeWatching')
                    : undefined
            }
            data-focusable
            data-tv-initial-focus
            data-media-detail-primary-action
            data-media-detail-action={
              isPackEpisodeSelected ? primaryPackMode : shouldShowPlayButton ? 'play' : 'download'
            }
            tabIndex={0}
            className="gtv-pill-btn ed-media-primary ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 font-bold text-base min-w-[9.5rem] tv:text-2xl tv:px-10 tv:py-5 tv:min-h-[68px] disabled:opacity-50 disabled:cursor-not-allowed border border-[var(--ed-accent,#f2545b)]/50 hover:border-[var(--ed-accent,#f2545b)] hover:bg-[var(--ed-accent,#f2545b)]/15 transition-[opacity,transform,background-color,border-color] duration-200 active:scale-[0.97]"
          >
            {downloadingToClient ? (
              <>
                <DsLoader size="xs" className="shrink-0" />
                Ajout...
              </>
            ) : (isDownloading || hasActiveDownloadStats) && !onCancelDownload ? (
              <>
                <DsLoader size="xs" className="shrink-0" />
                {showProgressInButton ? `${displayProgressPercent}%` : '0%'}
              </>
            ) : countdownRemaining !== null && countdownRemaining > 0 ? (
              <>
                <DsLoader size="xs" className="shrink-0" />
                {countdownRemaining} s...
              </>
            ) : isPackEpisodeSelected ? (
              primaryPackMode === 'play' ? (
                <>
                  <Play className="h-5 w-5 tv:h-7 tv:w-7 fill-current shrink-0" size={20} />
                  {t('mediaDetail.playThisEpisode')}
                </>
              ) : (
                <>
                  <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
                  {t('mediaDetail.downloadThisEpisode')}
                </>
              )
            ) : shouldShowPlayButton ? (
              <>
                <Play className="h-5 w-5 tv:h-7 tv:w-7 fill-current shrink-0" size={20} />
                {isPlayStreamingMode && <Radio className="h-4 w-4 opacity-60 shrink-0" size={16} aria-hidden />}
                {hasSavedPosition ? t('playback.resumeLabel') : t('playback.playLabel')}
              </>
            ) : (
              <>
                <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
                {isPackPreview ? t('mediaDetail.downloadThisEpisode') : isPackWithMultipleFiles ? 'Télécharger la saison' : torrent.tmdbType === 'tv' ? "Télécharger l'épisode" : t('common.download')}
              </>
            )}
          </button>
        )}

        {/* Depuis le début — visible seulement s'il y a une position de reprise */}
        {!isTV &&
          showPlayFromStart &&
          !hidePrimaryForDownloadCard &&
          !hidePrimaryPlayForTvSeries && (
          <button
            type="button"
            onClick={() => onPlayFromBeginning()}
            disabled={countdownRemaining !== null && countdownRemaining > 0}
            title={t('playback.playFromStartLabel')}
            aria-label={t('playback.playFromStartLabel')}
            data-focusable
            data-media-detail-action="play-from-start"
            tabIndex={0}
            className="gtv-pill-btn ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 font-semibold text-base min-w-0 tv:text-xl tv:px-8 tv:py-4 tv:min-h-[68px] border border-white/20 hover:border-white/35 hover:bg-white/10 transition-[opacity,transform,background-color,border-color] duration-200 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RotateCw className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
            <span className="hidden sm:inline">{t('playback.playFromStartLabel')}</span>
          </button>
        )}

        {/* Film : vu / non vu (toutes plateformes, TV incluse) + reprise NN % */}
        {isMovieDetail && (
          <button
            type="button"
            onClick={() => {
              setMovieToggleBusy(true);
              void setMovieWatched(torrent.tmdbId, !movieWatch.watched).finally(() => setMovieToggleBusy(false));
            }}
            disabled={movieToggleBusy}
            data-focusable
            data-media-detail-action="toggle-watched"
            tabIndex={0}
            aria-pressed={movieWatch.watched}
            title={movieWatch.watched ? t('mediaDetail.markUnwatched') : t('mediaDetail.markWatched')}
            aria-label={movieWatch.watched ? t('mediaDetail.markUnwatched') : t('mediaDetail.markWatched')}
            className={`gtv-pill-btn ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 text-base min-w-0 tv:text-xl tv:px-8 tv:py-4 tv:min-h-[68px] border transition-[opacity,transform,background-color,border-color] duration-200 active:scale-[0.97] disabled:opacity-60 ${
              movieWatch.watched
                ? 'border-[var(--ed-accent,#f2545b)]/70 text-[var(--ed-accent,#f2545b)]'
                : 'border-white/20 hover:border-white/35 hover:bg-white/10'
            }`}
          >
            <Check className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} strokeWidth={1.75} />
            <span className={movieWatch.watched ? '' : 'hidden sm:inline'}>
              {movieWatch.watched ? t('playback.movieWatched') : t('mediaDetail.markWatched')}
            </span>
          </button>
        )}
        {isMovieDetail && !movieWatch.watched && movieWatch.resumePercent != null && (
          <span
            className="ed-detail-resume inline-flex flex-col justify-center gap-1 min-w-[7.5rem] self-center"
            data-movie-resume
            aria-label={`${t('playback.resumeLabel')} · ${movieWatch.resumePercent}%`}
          >
            <span className="text-[11px] tv:text-sm uppercase tracking-[0.2em] text-white/80">
              {t('playback.resumeLabel')} · {movieWatch.resumePercent}%
            </span>
            <span className="block h-[3px] w-full bg-white/15 rounded-full overflow-hidden">
              <span
                className="block h-full bg-[var(--ed-accent,#f2545b)]"
                style={{ width: `${Math.max(3, movieWatch.resumePercent)}%` }}
              />
            </span>
          </span>
        )}

        {/* Tout télécharger (séries) — mobile, desktop et TV (atteignable aux flèches) */}
        {onDownloadAllEpisodes && (
          <button
            type="button"
            onClick={onDownloadAllEpisodes}
            disabled={!!downloadAllProgress}
            aria-busy={!!downloadAllProgress}
            data-focusable
            data-media-detail-action="download-all"
            tabIndex={0}
            className="gtv-pill-btn ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 tv:text-xl tv:px-8 tv:py-4 tv:min-h-[68px] border border-[#f2545b]/50 hover:border-[#f2545b]/80 hover:bg-[#f2545b]/15 transition-[opacity,transform,background-color,border-color] duration-200 active:scale-[0.97] disabled:opacity-60 disabled:cursor-progress"
            title={t('mediaDetail.downloadAllEpisodes')}
          >
            <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
            {downloadAllProgress
              ? `${t('mediaDetail.downloadAllEpisodes')} (${downloadAllProgress.done}/${downloadAllProgress.total})`
              : t('mediaDetail.downloadAllEpisodes')}
          </button>
        )}

        {/* Télécharger à côté de Lire (streaming) — style glass pill */}
        {showDownloadButtonAlongsidePlay && !isTV && (
          <button
            type="button"
            onClick={onDownload}
            data-focusable
            data-media-detail-action="download"
            tabIndex={0}
            className="gtv-pill-btn ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 tv:text-xl tv:px-8 tv:py-4 tv:min-h-[68px] transition-[opacity,transform,background-color] duration-200 active:scale-[0.97]"
            title={isPackWithMultipleFiles ? t('playback.downloadFullSeason') : t('common.download')}
          >
            <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
            {isPackWithMultipleFiles ? t('playback.downloadFullSeason') : t('common.download')}
          </button>
        )}

        {isTV && hasMoreActions && (
          <button
            type="button"
            onClick={() => setShowMoreActions(true)}
            data-focusable
            tabIndex={0}
            aria-label={t('mediaDetail.moreActions')}
            className="gtv-pill-btn ds-focus-glow ds-active-glow inline-flex items-center gap-2.5 tv:text-xl tv:px-8 tv:py-4 tv:min-h-[68px] border border-white/20"
          >
            <MoreHorizontal className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" size={20} />
            {t('common.more')}
          </button>
        )}

        {/* Pack sans sélection */}
        {TORRENT_UI && isPackWithMultipleFiles && !(selectedPackEpisodePreviewIndex != null && (onDownloadSingleEpisode != null || (canStream && onPlaySingleEpisode != null))) && !shouldShowPlayButton && (
          <button type="button" disabled tabIndex={-1}
            className="gtv-pill-btn inline-flex items-center gap-2.5 opacity-40 cursor-not-allowed">
            <Download className="h-5 w-5 shrink-0" size={20} />
            {t('mediaDetail.downloadThisEpisode')}
          </button>
        )}

        {/* ── Actions secondaires regroupées : liste / supprimer / info ── */}
        {!isTV && (
          <>
        {showPrimaryActionRow && hasSecondaryIconActions && (
          <div className="w-px h-9 bg-white/15 mx-2 self-center max-sm:hidden" aria-hidden />
        )}

        <div className="inline-flex items-center gap-3">
        {/* À regarder plus tard */}
        {showWatchLaterBtn && watchLater && (
          <button
            type="button"
            onClick={() => void watchLater.onToggle()}
            disabled={watchLater.loading}
            data-focusable
            tabIndex={0}
            title={watchLater.isFavorite ? t('playback.watchLaterRemove') : t('playback.watchLaterAdd')}
            aria-label={watchLater.isFavorite ? t('playback.watchLaterRemove') : t('playback.watchLaterAdd')}
            aria-pressed={watchLater.isFavorite}
            className={`gtv-icon-btn ds-focus-glow ds-active-glow tv:w-16 tv:h-16 disabled:opacity-50 ${watchLater.isFavorite ? 'text-[var(--ed-accent,#f2545b)] bg-[var(--ed-accent,#f2545b)]/15' : ''}`}
          >
            {watchLater.loading ? (
              <DsLoader size="xs" />
            ) : watchLater.isFavorite ? (
              <BookmarkCheck className="h-5 w-5 tv:h-7 tv:w-7" size={20} />
            ) : (
              <Bookmark className="h-5 w-5 tv:h-7 tv:w-7" size={20} />
            )}
          </button>
        )}

        {/* Supprimer */}
        {showDeleteBtn && (
          <button
            onClick={onDeleteMedia}
            disabled={deletingMedia}
            data-focusable
            tabIndex={0}
            className="gtv-icon-btn ds-focus-glow ds-active-glow tv:w-16 tv:h-16 text-white/55 hover:text-red-400 disabled:opacity-40"
            title={isLocalTorrent ? t('mediaDetail.deleteLocalFile') : t('mediaDetail.deleteTorrent')}
            aria-label={isLocalTorrent ? t('mediaDetail.deleteLocalFile') : t('mediaDetail.deleteTorrent')}
          >
            {deletingMedia ? (
              <DsLoader size="xs" />
            ) : (
              <Trash2 className="h-5 w-5 tv:h-7 tv:w-7" size={20} />
            )}
          </button>
        )}

        {/* Info — film (tech) ou série (chemin dossier) */}
        {(onOpenMovieTechInfo || seriesLibraryPath) && (
          <button
            type="button"
            onClick={() => {
              if (onOpenMovieTechInfo) onOpenMovieTechInfo();
              else setShowSeriesPathModal(true);
            }}
            data-focusable
            tabIndex={0}
            title={onOpenMovieTechInfo ? t('mediaDetail.techInfoTitle') : t('mediaDetail.seriesPathTitle')}
            aria-label={t('mediaDetail.infoButton')}
            className="gtv-icon-btn ds-focus-glow ds-active-glow tv:w-16 tv:h-16"
          >
            <Info className="h-5 w-5 tv:h-7 tv:w-7" aria-hidden />
          </button>
        )}

        {/* Magnet */}
        {showMagnetBtn && (
          <button
            onClick={onCopyMagnet}
            data-focusable
            tabIndex={0}
            title={magnetCopied ? t('mediaDetail.magnetCopied') : t('mediaDetail.copyMagnet')}
            aria-label={magnetCopied ? t('mediaDetail.magnetCopied') : t('mediaDetail.copyMagnet')}
            className={`gtv-icon-btn ds-focus-glow ds-active-glow tv:w-16 tv:h-16 ${magnetCopied ? 'text-green-400 bg-green-900/30' : ''}`}
          >
            {magnetCopied ? (
              <Check className="h-5 w-5 tv:h-7 tv:w-7" size={20} />
            ) : (
              <Link2 className="h-5 w-5 tv:h-7 tv:w-7" size={20} />
            )}
          </button>
        )}

        {/* Nouveaux épisodes (indexeurs) */}
        {seriesIndexerRefresh && (
          <button
            type="button"
            disabled={seriesIndexerRefresh.busy}
            onClick={() => void seriesIndexerRefresh.onRefresh()}
            title={
              seriesIndexerRefresh.busy
                ? t('mediaDetail.refreshEpisodesBusy')
                : t('mediaDetail.refreshEpisodesFromIndexers')
            }
            aria-label={
              seriesIndexerRefresh.busy
                ? t('mediaDetail.refreshEpisodesBusy')
                : t('mediaDetail.refreshEpisodesFromIndexers')
            }
            aria-busy={seriesIndexerRefresh.busy}
            data-focusable
            tabIndex={0}
            className="gtv-icon-btn ds-focus-glow ds-active-glow tv:w-16 tv:h-16 disabled:opacity-50 disabled:pointer-events-none"
          >
            <RefreshCw
              className={`h-5 w-5 tv:h-7 tv:w-7 ${seriesIndexerRefresh.busy ? 'animate-spin' : ''}`}
              aria-hidden
            />
          </button>
        )}
        </div>
          </>
        )}
      </div>

      {isTV && (
        <Modal
          isOpen={showMoreActions}
          onClose={() => setShowMoreActions(false)}
          title={t('mediaDetail.moreActions')}
          size="md"
        >
          <div className="flex flex-col gap-3 pt-2">
            {(() => {
              let usedAutofocus = false;
              const autofocus = () => {
                if (usedAutofocus) return undefined;
                usedAutofocus = true;
                return true;
              };
              return (
                <>
                  {onPlayTrailer && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={() => {
                        setShowMoreActions(false);
                        onPlayTrailer();
                      }}
                    >
                      <Film className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      {t('ads.trailerPlay')}
                    </button>
                  )}
                  {showPlayFromStart && onPlayFromBeginning && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={() => {
                        setShowMoreActions(false);
                        onPlayFromBeginning();
                      }}
                    >
                      <RotateCw className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      {t('playback.playFromStartLabel')}
                    </button>
                  )}
                  {showDownloadButtonAlongsidePlay && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={() => {
                        setShowMoreActions(false);
                        onDownload();
                      }}
                    >
                      <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      {isPackWithMultipleFiles ? t('playback.downloadFullSeason') : t('common.download')}
                    </button>
                  )}
                  {onDownloadAllEpisodes && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={() => {
                        setShowMoreActions(false);
                        onDownloadAllEpisodes();
                      }}
                    >
                      <Download className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      {downloadAllProgress
                        ? `${t('mediaDetail.downloadAllEpisodes')} (${downloadAllProgress.done}/${downloadAllProgress.total})`
                        : t('mediaDetail.downloadAllEpisodes')}
                    </button>
                  )}
                  {showWatchLaterBtn && watchLater && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      disabled={watchLater.loading}
                      aria-pressed={watchLater.isFavorite}
                      className={moreActionClass}
                      onClick={() => void watchLater.onToggle()}
                    >
                      {watchLater.loading ? (
                        <DsLoader size="xs" className="shrink-0" />
                      ) : watchLater.isFavorite ? (
                        <BookmarkCheck className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      ) : (
                        <Bookmark className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      )}
                      {watchLater.isFavorite ? t('playback.watchLaterRemove') : t('playback.watchLaterAdd')}
                    </button>
                  )}
                  {showDeleteBtn && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      disabled={deletingMedia}
                      className={`${moreActionClass} text-red-300 border-red-400/30`}
                      onClick={() => {
                        setShowMoreActions(false);
                        onDeleteMedia();
                      }}
                    >
                      {deletingMedia ? (
                        <DsLoader size="xs" className="shrink-0" />
                      ) : (
                        <Trash2 className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      )}
                      {isLocalTorrent ? t('mediaDetail.deleteLocalFile') : t('mediaDetail.deleteTorrent')}
                    </button>
                  )}
                  {(onOpenMovieTechInfo || seriesLibraryPath) && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={() => {
                        setShowMoreActions(false);
                        if (onOpenMovieTechInfo) onOpenMovieTechInfo();
                        else setShowSeriesPathModal(true);
                      }}
                    >
                      <Info className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      {onOpenMovieTechInfo ? t('mediaDetail.techInfoTitle') : t('mediaDetail.seriesPathTitle')}
                    </button>
                  )}
                  {showMagnetBtn && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      className={moreActionClass}
                      onClick={onCopyMagnet}
                    >
                      {magnetCopied ? (
                        <Check className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      ) : (
                        <Link2 className="h-5 w-5 tv:h-7 tv:w-7 shrink-0" />
                      )}
                      {magnetCopied ? t('mediaDetail.magnetCopied') : t('mediaDetail.copyMagnet')}
                    </button>
                  )}
                  {seriesIndexerRefresh && (
                    <button
                      type="button"
                      data-focusable
                      data-autofocus={autofocus()}
                      tabIndex={0}
                      disabled={seriesIndexerRefresh.busy}
                      className={moreActionClass}
                      onClick={() => void seriesIndexerRefresh.onRefresh()}
                    >
                      <RefreshCw
                        className={`h-5 w-5 tv:h-7 tv:w-7 shrink-0 ${seriesIndexerRefresh.busy ? 'animate-spin' : ''}`}
                      />
                      {seriesIndexerRefresh.busy
                        ? t('mediaDetail.refreshEpisodesBusy')
                        : t('mediaDetail.refreshEpisodesFromIndexers')}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </Modal>
      )}

      {seriesLibraryPath && (
        <Modal
          isOpen={showSeriesPathModal}
          onClose={() => setShowSeriesPathModal(false)}
          title={t('mediaDetail.seriesPathTitle')}
          size="lg"
        >
          <div className="space-y-3 pt-2">
            <p className="text-sm text-white/60">{t('mediaDetail.seriesPathLabel')}</p>
            <code
              className="block w-full px-4 py-3 rounded-lg bg-white/5 border border-white/10 text-white/90 break-all font-mono text-xs sm:text-sm"
              title={seriesLibraryPath}
            >
              {seriesLibraryPath}
            </code>
          </div>
        </Modal>
      )}

    </div>
  );
}
