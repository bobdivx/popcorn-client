import { useEffect, useRef, useState } from 'preact/hooks';
import type { ContentItem } from '../../lib/client/types';
import { isTVPlatform } from '../../lib/utils/device-detection';
import { contentItemKey } from '../dashboard/utils/browsePriority';
import { FocusableCard } from '../ui/FocusableCard';
import { computeBrowseTileHeight, TitlePreviewCard } from './TitlePreviewCard';

interface VirtualBrowseCardProps {
  item: ContentItem;
  index: number;
  onNavigate: (item: ContentItem) => void;
  progress?: number;
  downloading?: boolean;
  metaLine?: string | null;
  metaSubLine?: string | null;
  badge?: string | null;
  badgeTone?: 'ok' | 'pending' | 'bad' | 'neutral';
}

/** Premières cartes toujours montées : le hero et le début de rangée restent instantanés. */
const EAGER_COUNT = 8;
const ROOT_MARGIN = '0px 720px 240px 720px';

/**
 * Fenêtre une carte de rangée : le créneau (taille, focus, data-tv-item-key) reste dans le DOM
 * pour la télécommande, le Retour et la restauration de focus ; le contenu lourd (image, hooks,
 * bande-annonce) n'est monté que près du viewport ou dès que la carte reçoit le focus.
 */
export function VirtualBrowseCard({
  item,
  index,
  onNavigate,
  progress,
  downloading,
  metaLine,
  metaSubLine,
  badge,
  badgeTone,
}: VirtualBrowseCardProps) {
  const slotRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(index < EAGER_COUNT);
  const tileH = computeBrowseTileHeight();
  const tv = typeof window !== 'undefined' && isTVPlatform();
  const tileW = tv ? Math.round((tileH * 16) / 9) : Math.round((tileH * 2) / 3);
  const key = contentItemKey(item);

  useEffect(() => {
    if (active) return undefined;
    const el = slotRef.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setActive(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setActive(true);
          observer.disconnect();
        }
      },
      { root: null, rootMargin: ROOT_MARGIN, threshold: 0.01 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const el = slotRef.current;
    if (!el) return;
    if (el.contains(document.activeElement) || document.activeElement === el) {
      const next = el.querySelector<HTMLElement>('[data-focusable], [tabindex="0"]');
      next?.focus();
    }
  }, [active]);

  if (active) {
    return (
      <TitlePreviewCard
        item={item}
        onNavigate={onNavigate}
        progress={progress}
        downloading={downloading}
        metaLine={metaLine}
        metaSubLine={metaSubLine}
        badge={badge}
        badgeTone={badgeTone}
      />
    );
  }

  return (
    <div
      ref={slotRef}
      className="relative flex flex-col shrink-0"
      style={{
        flex: `0 0 ${tileW}px`,
        width: `${tileW}px`,
        minWidth: `${tileW}px`,
        maxWidth: `${tileW}px`,
      }}
      data-browse-tile
      data-browse-slot
      data-tv-item-key={key}
      data-browse-virtual="pending"
    >
      <FocusableCard
        className="ed-browse-card block w-full outline-none relative overflow-hidden rounded-md bg-[#141414]"
        style={{ width: '100%', height: tileH }}
        ariaLabel={item.title}
        noScale
        asTorrentCard
        onFocus={() => setActive(true)}
        onClick={() => onNavigate(item)}
      >
        <div className="absolute inset-0 bg-[#141414]" aria-hidden />
      </FocusableCard>
    </div>
  );
}
