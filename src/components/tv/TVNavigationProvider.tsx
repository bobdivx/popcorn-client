import { useEffect, useRef } from 'preact/hooks';
import { stampTvPlatformHints } from '../../lib/utils/device-detection';
import { isRemoteFocusTrapActive } from '../../lib/tv/useRemoteFocusTrap';
import {
  clearTvBrowseRestore,
  findTvBrowseRestoreCard,
  isTvBrowsePath,
  peekTvBrowseRestore,
  saveTvBrowseRestoreFromElement,
} from '../../lib/tv-browse-restore';
import { ensureBrowseRowInView, reanchorBrowseSlot } from '../page-model/browseCarouselAnchor';

/** Hero plein écran : ancien bandeau dashboard et hero éditorial (accueil, Films, Séries, Plateformes…). */
const TV_HERO_SELECTOR = '.hero-dashboard, [data-editorial-hero]';

const TV_MODAL_CLOSE_SELECTOR =
  '[data-close], [aria-label*="Fermer"], [aria-label*="Close"], [aria-label*="close"], [aria-label*="Retour"], [aria-label*="Back"], .close-button';

function isPopcornnPlayerOpen(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.documentElement.getAttribute('data-tv-player-open') === 'true') return true;
  const wrap = document.getElementById('video-player-wrapper');
  if (!wrap) return false;
  const display = (wrap as HTMLElement).style.display;
  return display !== 'none';
}

function isTvBackKey(e: KeyboardEvent): boolean {
  const key = e.key;
  const code = e.keyCode ?? e.which;
  return (
    key === 'Escape' ||
    key === 'Backspace' ||
    key === 'Back' ||
    key === 'BrowserBack' ||
    key === 'GoBack' ||
    code === 8 ||
    code === 27 ||
    code === 461 ||
    code === 10009 ||
    code === 4 ||
    code === 166 ||
    code === 457
  );
}

/** webOS / Tizen : `e.key` est souvent vide, seul `keyCode` est renseigné. */
function tvArrowKey(e: KeyboardEvent): 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | '' {
  const key = e.key;
  if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') return key;
  const code = e.keyCode ?? e.which;
  if (code === 37 || code === 21) return 'ArrowLeft';
  if (code === 39 || code === 22) return 'ArrowRight';
  if (code === 38 || code === 19) return 'ArrowUp';
  if (code === 40 || code === 20) return 'ArrowDown';
  return '';
}

/** webOS / Android TV : OK et Entrée n’ont souvent que le keyCode (13, 23, 66). */
function tvActivateKey(e: KeyboardEvent): 'Enter' | ' ' | '' {
  const key = e.key;
  if (key === 'Enter' || key === 'NumpadEnter' || key === 'OK' || key === 'Select') return 'Enter';
  if (key === ' ') return ' ';
  const code = e.keyCode ?? e.which;
  if (code === 13 || code === 23 || code === 66 || code === 160) return 'Enter';
  if (code === 32) return ' ';
  return '';
}

/** Nombre de colonnes d'une liste TV (grille CSS ou attribut). 1 = liste verticale. */
function getListColumnCount(list: HTMLElement): number {
  const attr = list.getAttribute('data-tv-list-cols');
  if (attr) {
    const n = parseInt(attr, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  try {
    const style = window.getComputedStyle(list);
    if (style.display.includes('grid')) {
      const cols = style.gridTemplateColumns.split(/\s+/).filter((s) => s && s !== 'none');
      if (cols.length > 1) return cols.length;
    }
  } catch {
    // ignore
  }
  return 1;
}

/** Focusables d'une ligne liste — sans scan viewport page entière. */
function getListItemFocusables(item: HTMLElement): HTMLElement[] {
  return Array.from(
    item.querySelectorAll<HTMLElement>(
      'a[href]:not([disabled]):not([aria-hidden="true"]):not([tabindex="-1"]), button:not([disabled]):not([aria-hidden="true"]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"]):not([aria-hidden="true"]), [data-focusable]:not([tabindex="-1"])'
    )
  ).filter((el) => {
    if (el.closest('[data-tv-nav-skip]')) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function pickListItemFocusable(item: HTMLElement, preferSlot: number): HTMLElement | null {
  const primary = item.querySelector<HTMLElement>('[data-tv-list-primary]');
  const focusables = getListItemFocusables(item);
  if (preferSlot <= 0 && primary && (focusables.length === 0 || focusables.includes(primary))) {
    return primary;
  }
  if (focusables.length === 0) return primary;
  return focusables[Math.min(Math.max(0, preferSlot), focusables.length - 1)] ?? primary ?? focusables[0];
}

/**
 * Navigation liste/grille TV (téléchargements, etc.).
 * Grille : Bas/Haut = ±colonnes ; Gauche/Droite = ±1 dans la même rangée.
 * Retourne undefined si le cas n'est pas géré (laisser le spatial).
 */
function resolveListNeighbor(
  list: HTMLElement,
  listItem: HTMLElement,
  current: HTMLElement,
  direction: 'up' | 'down' | 'left' | 'right'
): HTMLElement | null | undefined {
  const items = Array.from(list.querySelectorAll<HTMLElement>('[data-tv-list-item]'));
  const itemIdx = items.indexOf(listItem);
  if (itemIdx < 0) return undefined;

  const cols = getListColumnCount(list);
  const rowFocusables = getListItemFocusables(listItem);
  const slot = Math.max(0, rowFocusables.indexOf(current));

  if (direction === 'left' || direction === 'right') {
    const nextSlot = direction === 'left' ? slot - 1 : slot + 1;
    if (nextSlot >= 0 && nextSlot < rowFocusables.length) return rowFocusables[nextSlot];

    const adj = direction === 'left' ? itemIdx - 1 : itemIdx + 1;
    if (adj < 0 || adj >= items.length) return null;
    if (cols > 1) {
      const row = Math.floor(itemIdx / cols);
      if (Math.floor(adj / cols) !== row) return null;
    }
    return pickListItemFocusable(items[adj], direction === 'left' ? 999 : 0);
  }

  const delta = cols > 1 ? cols : 1;
  const nextItemIdx = direction === 'down' ? itemIdx + delta : itemIdx - delta;
  if (nextItemIdx >= 0 && nextItemIdx < items.length) {
    return pickListItemFocusable(items[nextItemIdx], slot);
  }

  // Première rangée + haut → laisser le chemin header (undefined)
  if (direction === 'up' && itemIdx < cols) return undefined;
  return null;
}

/**
 * Fournisseur de navigation TV global - Style Netflix
 * 
 * Supporte TOUS les éléments focusables sur toutes les pages:
 * - Cartes torrent dans les carrousels
 * - Cartes de paramètres dans les grilles
 * - Boutons et liens
 * - Formulaires (inputs, selects)
 * 
 * Navigation:
 * - Gauche/Droite/Haut/Bas: Navigation spatiale
 * - Enter: Sélectionne l'élément
 * - Escape/Back: Retour
 * 
 * Indicateur de position (focus):
 * - Masqué au chargement de la page. N'apparaît qu'au premier mouvement
 *   sur la télécommande (flèches), puis reste visible.
 * 
 * Effet visuel:
 * - Cartes: scale 1.08, ring lumineux, z-index élevé
 * - Autres éléments: outline violet
 */
export default function TVNavigationProvider() {
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  /** Dernier élément auquel on a appliqué l’effet visuel (pour retrait ciblé, évite querySelectorAll). */
  const lastEffectTargetRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // App simple webOS (URL hébergée) : stamp data-webos / data-tv-platform depuis l’UA LG.
    stampTvPlatformHints();
  }, []);

  useEffect(() => {
    // Sélecteur universel pour tous les éléments interactifs
    const FOCUSABLE_SELECTOR = `
      a[href]:not([disabled]):not([aria-hidden="true"]):not([tabindex="-1"]),
      button:not([disabled]):not([aria-hidden="true"]):not([tabindex="-1"]),
      input:not([disabled]):not([type="hidden"]),
      select:not([disabled]),
      textarea:not([disabled]),
      [tabindex]:not([tabindex="-1"]):not([aria-hidden="true"]),
      [data-focusable]:not([tabindex="-1"])
    `.replace(/\s+/g, ' ').trim();

    // Sélecteurs pour les cartes (effet Netflix)
    const CARD_SELECTOR = '[data-torrent-card], .torrent-poster, [data-settings-card], [data-focusable-card]';
    const CAROUSEL_SELECTOR = '[data-carousel]';
    const LIST_SELECTOR = '[data-tv-list]';
    const LIST_ITEM_SELECTOR = '[data-tv-list-item]';
    const LIST_HEADER_SELECTOR = '[data-tv-list-header]';
    const SETTINGS_CONTAINER_SELECTOR = '[data-tv-settings-container]';
    const SITE_HEADER_SELECTOR = '[data-tv-site-header]';

    const isTvDoc = () =>
      typeof document !== 'undefined' && document.documentElement.getAttribute('data-tv-platform') === 'true';

    /** Mobile tactile : ne pas appliquer le focus Netflix (scale/z-index) ni l’auto-focus settings. */
    const isCoarsePointer = () =>
      typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    const isWebOSCheck = () =>
      typeof document !== 'undefined' && document.documentElement.getAttribute('data-webos') === 'true';

    /** Cache des nœuds focusables par carrousel (invalidé si le DOM du carrousel change). */
    const carouselRawFocusablesCache = new WeakMap<HTMLElement, HTMLElement[]>();

    const invalidateCarouselCachesForNode = (node: Node | null) => {
      if (!node) return;
      if (node instanceof HTMLElement && node.matches(CAROUSEL_SELECTOR)) {
        carouselRawFocusablesCache.delete(node);
        return;
      }
      let el: Element | null = node instanceof Element ? node : node.parentElement;
      while (el) {
        if (el.matches(CAROUSEL_SELECTOR)) {
          carouselRawFocusablesCache.delete(el as HTMLElement);
          return;
        }
        el = el.parentElement;
      }
    };

    const getCarouselRawFocusables = (carousel: HTMLElement): HTMLElement[] => {
      let list = carouselRawFocusablesCache.get(carousel);
      if (list) return list;
      list = Array.from(carousel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      carouselRawFocusablesCache.set(carousel, list);
      return list;
    };

    /** webOS : union de quelques racines — carrousels via cache (pas de querySelectorAll complet sur main à chaque touche). */
    const collectFocusablesFromWebOSRoots = (): HTMLElement[] => {
      const seen = new Set<HTMLElement>();
      const out: HTMLElement[] = [];
      const main = document.querySelector('main.app-main');
      if (main) {
        for (const carousel of Array.from(main.querySelectorAll<HTMLElement>(CAROUSEL_SELECTOR))) {
          for (const el of getCarouselRawFocusables(carousel)) {
            if (seen.has(el)) continue;
            seen.add(el);
            out.push(el);
          }
        }
        for (const el of Array.from(main.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))) {
          if (el.closest(CAROUSEL_SELECTOR)) continue;
          if (seen.has(el)) continue;
          seen.add(el);
          out.push(el);
        }
      }
      const siteHeader = document.querySelector(SITE_HEADER_SELECTOR);
      const dialog = document.querySelector('[role="dialog"]:not([aria-hidden="true"])');
      for (const r of [siteHeader, dialog]) {
        if (!r) continue;
        for (const el of Array.from(r.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))) {
          if (seen.has(el)) continue;
          seen.add(el);
          out.push(el);
        }
      }
      if (out.length === 0 && document.body) {
        return Array.from(document.body.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      }
      return out;
    };

    // Obtenir tous les éléments focusables visibles (optionnellement limités à un conteneur, ex. modal)
    // Exclut les éléments hors viewport. Sur webOS on évite getComputedStyle pour réduire la latence.
    const getFocusableElements = (scope?: HTMLElement | null): HTMLElement[] => {
      const pad = 1;
      // Zone sous/au-dessus l’écran pour inclure des lignes voisines lors des flèches
      const belowViewport = typeof window !== 'undefined' ? Math.min(500, window.innerHeight * 0.6) : 0;
      // TV : zone « au-dessus » large pour joindre le hero après scroll. webOS : plafonner (2400px = scan énorme à chaque touche).
      const webos = isWebOSCheck();
      const tv = isTvDoc();
      // webOS + TV : assez large pour le hero, sans inclure toute la page comme avec 2400px
      const aboveViewport =
        typeof window !== 'undefined'
          ? webos && tv
            ? Math.min(1800, window.innerHeight * 1.5)
            : tv
              ? Math.min(2400, window.innerHeight * 2)
              : Math.min(500, window.innerHeight * 0.35)
          : 0;

      let raw: HTMLElement[];
      if (scope) {
        raw = scope.matches(CAROUSEL_SELECTOR)
          ? getCarouselRawFocusables(scope)
          : Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      } else if (webos) {
        raw = collectFocusablesFromWebOSRoots();
      } else {
        raw = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      }

      const isCarouselScope = !!(scope && scope.matches(CAROUSEL_SELECTOR));
      const rectForSort = isCarouselScope ? new Map<HTMLElement, { left: number; top: number }>() : null;

      const filtered = raw.filter((el) => {
        if (scope && !scope.contains(el)) return false;
        const rect = el.getBoundingClientRect();
        if (rectForSort) {
          rectForSort.set(el, { left: rect.left, top: rect.top });
        }
        const inViewportX = rect.right >= -pad && rect.left <= window.innerWidth + pad;
        const inViewportY = rect.bottom >= -pad - aboveViewport && rect.top <= window.innerHeight + pad + belowViewport;
        if (rect.width <= 0 || rect.height <= 0 || !inViewportX || !inViewportY) return false;
        if (el.closest('[aria-hidden="true"]')) return false;
        if (el.closest('[data-tv-nav-skip]')) return false;
        if (el.getAttribute('tabindex') === '-1') return false;
        if (!webos) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        }
        return true;
      });

      // Carrousel : ordre gauche → droite stable (réutilise les rects du filtre, pas de second getBoundingClientRect)
      if (isCarouselScope && rectForSort && filtered.length > 1) {
        filtered.sort((a, b) => {
          const ra = rectForSort.get(a)!;
          const rb = rectForSort.get(b)!;
          return ra.left - rb.left || ra.top - rb.top;
        });
      }

      // Fiche média TV : haut/bas ne voit que Lecture, métadonnées et épisodes.
      if (tv && !scope && !document.querySelector('[role="dialog"]:not([aria-hidden="true"])')) {
        const detail = document.querySelector('[data-tv-media-detail]');
        if (detail) {
          // Tout contenu focusable de la fiche reste candidat (sections ajoutées hors zones incluses) :
          // seuls les éléments hors fiche et hors header (barres flottantes…) sont écartés.
          return filtered.filter((el) =>
            !!el.closest('[data-tv-site-header], [data-tv-zone], [data-tv-episode-row], [role="menu"], [data-tv-media-detail]')
          );
        }
      }
      return filtered;
    };

    // Détecter le contexte de navigation
    const getNavigationContext = (element: HTMLElement): 'carousel' | 'form' | 'grid' | 'page' => {
      if (element.closest(CAROUSEL_SELECTOR)) return 'carousel';
      if (element.closest('form')) return 'form';
      if (element.closest('.grid')) return 'grid';
      return 'page';
    };

    // Vérifier si un élément est une carte
    const isCard = (element: HTMLElement): boolean => {
      return element.matches(CARD_SELECTOR) || !!element.closest(CARD_SELECTOR);
    };

    // Éléments à ignorer en navigation verticale depuis les carrousels (ex. bouton flottant Feedback)
    const FAB_SKIP_SELECTOR = '[data-tv-nav-skip]';
    const VIDEO_CONTROLS_ROW = '[data-tv-video-controls-row]';
    const VIDEO_PROGRESS = '[data-tv-video-progress]';

    // Restreindre les candidats selon le contexte (éviter changement de ligne en carousel, etc.)
    const getCandidatesForDirection = (
      current: HTMLElement,
      elements: HTMLElement[],
      direction: 'up' | 'down' | 'left' | 'right'
    ): HTMLElement[] => {
      // Menu ouvert (notif avatar, badge serveur…) : rester dans le menu
      const openMenu = current.closest('[role="menu"]');
      if (openMenu) {
        const inMenu = elements.filter((el) => openMenu.contains(el));
        if (inMenu.length > 0) return inMenu;
      }

      // Header global (logo Popcorn, nav) : gauche/droite restent dans le header
      const siteHeader = current.closest(SITE_HEADER_SELECTOR);
      if (siteHeader && (direction === 'left' || direction === 'right')) {
        const inHeader = elements.filter((el) => siteHeader.contains(el));
        if (inHeader.length > 0) return inHeader;
      }

      // Dans le lecteur vidéo : gauche/droite uniquement dans la même ligne de boutons (pas la barre de progression)
      const videoWrapper = current.closest('#video-player-wrapper');
      const controlsRow = current.closest(VIDEO_CONTROLS_ROW);
      if (videoWrapper && (direction === 'left' || direction === 'right')) {
        const inRow = elements.filter((el) => {
          if (el.closest(VIDEO_PROGRESS)) return false;
          const elRow = el.closest(VIDEO_CONTROLS_ROW);
          return elRow && controlsRow && elRow === controlsRow;
        });
        if (inRow.length > 0) return inRow;
      }
      // Liste verticale (téléchargements, etc.) : gauche/droite restent dans la même ligne
      const currentListItem = current.closest(LIST_ITEM_SELECTOR);
      if (currentListItem && (direction === 'left' || direction === 'right')) {
        const inRow = elements.filter((el) => currentListItem.contains(el));
        if (inRow.length > 0) return inRow;
      }
      // Dans un carousel : gauche/droite dans le même carrousel
      const currentCarousel = current.closest(CAROUSEL_SELECTOR);
      if (currentCarousel && (direction === 'left' || direction === 'right')) {
        return elements.filter((el) => currentCarousel.contains(el));
      }
      // Depuis un carousel, haut/bas : exclure le FAB et autres [data-tv-nav-skip] pour garder le focus dans les lignes
      if (currentCarousel && (direction === 'up' || direction === 'down')) {
        return elements.filter((el) => !el.closest(FAB_SKIP_SELECTOR));
      }
      // Menu paramètres (nav) sur TV : flèche gauche → header (hors [data-tv-settings-container])
      const settingsNav = current.closest('[data-tv-settings-nav]');
      const settingsContainerForNav = current.closest(SETTINGS_CONTAINER_SELECTOR);
      if (settingsNav && settingsContainerForNav && direction === 'left' && isTvDoc()) {
        const header = document.querySelector(SITE_HEADER_SELECTOR);
        if (header) {
          return elements.filter((el) => settingsContainerForNav.contains(el) || header.contains(el));
        }
      }
      // Menu latéral settings : haut/bas restent dans la nav (évite de sauter vers une carte contenu)
      if (settingsNav && (direction === 'up' || direction === 'down')) {
        if (direction === 'down') {
          return elements.filter((el) => settingsNav.contains(el));
        }
        const header = document.querySelector(SITE_HEADER_SELECTOR);
        if (header) {
          return elements.filter((el) => settingsNav.contains(el) || header.contains(el));
        }
        return elements.filter((el) => settingsNav.contains(el));
      }
      // Contenu settings : haut/bas restent dans le panneau (évite de retomber dans la sidebar)
      const settingsContent = current.closest('[data-tv-settings-content]');
      if (settingsContent && (direction === 'up' || direction === 'down')) {
        return elements.filter((el) => settingsContent.contains(el) && !el.closest('[data-tv-settings-nav]'));
      }
      // À l'intérieur du menu settings : gauche/droite uniquement dans le même conteneur
      const settingsContainer = current.closest(SETTINGS_CONTAINER_SELECTOR);
      if (settingsContainer && (direction === 'left' || direction === 'right')) {
        return elements.filter((el) => settingsContainer.contains(el));
      }
      return elements;
    };

    // Trouver l'élément le plus proche dans une direction
    // `fullOrderedInScope` = liste complète du scope courant (inclut l’élément actif), requis pour le voisin L/R dans les carrousels.
    const findClosestElement = (
      current: HTMLElement,
      elements: HTMLElement[],
      direction: 'up' | 'down' | 'left' | 'right',
      fullOrderedInScope?: HTMLElement[] | null
    ): HTMLElement | null => {
      const DIRECTION_THRESHOLD = 5;
      let candidates = getCandidatesForDirection(current, elements, direction);

      // TV : en remontant depuis le contenu, ne pas sauter au header tant qu’un focus existe au-dessus dans <main>
      // (sinon le score spatial privilégie souvent un onglet du header aligné en X avec la carte courante)
      if (direction === 'up' && isTvDoc()) {
        const main = document.querySelector('main.app-main');
        const header = document.querySelector(SITE_HEADER_SELECTOR);
        if (main?.contains(current) && !header?.contains(current)) {
          const curRect = current.getBoundingClientRect();
          const cy = curRect.top + curRect.height / 2;
          const aboveInMain = candidates.filter((el) => {
            if (header?.contains(el)) return false;
            if (!main?.contains(el)) return false;
            const r = el.getBoundingClientRect();
            return r.top + r.height / 2 < cy - DIRECTION_THRESHOLD;
          });
          if (aboveInMain.length > 0) {
            candidates = aboveInMain;
          }
        }
      }

      // Préférence pour [data-tv-page-action] (toggle Bibliothèque, etc.) quand il se trouve
      // entre la position courante et la cible naturelle dans la direction. Permet de
      // l'atteindre même s'il est éloigné horizontalement (sinon le score spatial le rate
      // car le voisin direct vertical aligné en X gagne presque toujours).
      // Actif sur toutes les plateformes (TV + desktop avec flèches), pas seulement TV.
      if (
        (direction === 'up' || direction === 'down') &&
        !current.closest(LIST_ITEM_SELECTOR) &&
        !current.closest('[data-tv-settings-nav]')
      ) {
        const curRect = current.getBoundingClientRect();
        const cy = curRect.top + curRect.height / 2;
        const inAction = !!current.closest('[data-tv-page-action]');
        if (!inAction) {
          const pageActionCands = candidates.filter((el) => {
            if (!el.closest('[data-tv-page-action]')) return false;
            const r = el.getBoundingClientRect();
            const ay = r.top + r.height / 2;
            return direction === 'up' ? ay < cy - DIRECTION_THRESHOLD : ay > cy + DIRECTION_THRESHOLD;
          });
          if (pageActionCands.length > 0) {
            // Prendre l'élément le plus proche en Y (entrée/sortie de la barre d'action).
            const closest = pageActionCands.reduce((best, el) => {
              const r = el.getBoundingClientRect();
              const ay = r.top + r.height / 2;
              const dist = Math.abs(ay - cy);
              if (!best || dist < best.dist) return { el, dist };
              return best;
            }, null as null | { el: HTMLElement; dist: number });
            if (closest) {
              const paY = closest.el.getBoundingClientRect();
              const paCy = paY.top + paY.height / 2;
              // Vérifier qu'il n'y a aucune autre rangée focalisable strictement entre nous et la page-action.
              // On considère qu'un élément est "sur la même ligne" qu'un autre s'il est à moins de 30px en Y.
              const SAME_ROW_TOLERANCE = 30;
              const blocking = candidates.some((el) => {
                if (el === closest.el || el === current) return false;
                if (el.closest('[data-tv-page-action]')) return false;
                const r = el.getBoundingClientRect();
                const ey = r.top + r.height / 2;
                // Ignorer les éléments quasi sur la même ligne que current (ex : autres
                // boutons du hero) — ils ne bloquent pas verticalement.
                if (Math.abs(ey - cy) < SAME_ROW_TOLERANCE) return false;
                if (direction === 'up') {
                  return ey < cy - DIRECTION_THRESHOLD && ey > paCy + SAME_ROW_TOLERANCE;
                }
                return ey > cy + DIRECTION_THRESHOLD && ey < paCy - SAME_ROW_TOLERANCE;
              });
              if (!blocking) {
                return closest.el;
              }
            }
          }
        }
      }

      // Liste verticale / grille : haut/bas/gauche/droite selon colonnes (évite Bas → droite en grid)
      const listItem = current.closest(LIST_ITEM_SELECTOR) as HTMLElement | null;
      const list = (listItem?.closest(LIST_SELECTOR) as HTMLElement | null) ?? (current.closest(LIST_SELECTOR) as HTMLElement | null);
      if (listItem && list) {
        const neighbor = resolveListNeighbor(list, listItem, current, direction);
        if (neighbor) return neighbor;
        if (neighbor === null) return null;
        // undefined = première rangée + haut → header
        if (direction === 'up') {
          const items = Array.from(list.querySelectorAll<HTMLElement>(LIST_ITEM_SELECTOR));
          const itemIdx = items.indexOf(listItem);
          const cols = getListColumnCount(list);
          if (itemIdx >= 0 && itemIdx < cols) {
            const page = list.closest('[data-page]') ?? list.parentElement;
            const header = page?.querySelector<HTMLElement>(LIST_HEADER_SELECTOR);
            if (header) {
              const inAction = header.querySelector<HTMLElement>(
                '[data-tv-page-action] button:not([disabled]), [data-tv-page-action] [data-focusable]'
              );
              if (inAction) return inAction;
              const headerEls = getFocusableElements(header);
              if (headerEls.length > 0) return headerEls[headerEls.length - 1];
            }
          }
          return null;
        }
      }
      const listHeader = current.closest(LIST_HEADER_SELECTOR) as HTMLElement | null;
      if (listHeader && direction === 'down') {
        const page = listHeader.closest('[data-page]') ?? listHeader.parentElement;
        const listEl = page?.querySelector<HTMLElement>(LIST_SELECTOR);
        const firstItem = listEl?.querySelector<HTMLElement>(LIST_ITEM_SELECTOR);
        if (firstItem) {
          const primary = firstItem.querySelector<HTMLElement>('[data-tv-list-primary]');
          if (primary) return primary;
          const firsts = getListItemFocusables(firstItem);
          if (firsts[0]) return firsts[0];
        }
      }

      // Sidebar settings : haut/bas = item précédent/suivant (ordre DOM), pas le score spatial
      const settingsNavEl = current.closest('[data-tv-settings-nav]') as HTMLElement | null;
      if (settingsNavEl && (direction === 'up' || direction === 'down')) {
        const navItems = getFocusableElements(settingsNavEl);
        const navIdx = navItems.indexOf(current);
        if (navIdx !== -1) {
          const nextNavIdx = direction === 'up' ? navIdx - 1 : navIdx + 1;
          if (nextNavIdx >= 0 && nextNavIdx < navItems.length) return navItems[nextNavIdx];
          if (direction === 'down') {
            const contentArea = document.querySelector('[data-tv-settings-content]') as HTMLElement | null;
            if (contentArea) {
              const first = getInitialFocusElement(contentArea);
              if (first && !settingsNavEl.contains(first)) return first;
            }
            return current;
          }
          // Haut depuis le 1er item : laisser le spatial atteindre le header
        }
      }

      // Header : gauche/droite = voisin DOM (onglets → recherche / téléchargements / réglages / avatar).
      // Les onglets centrés peuvent chevaucher les icônes : le score spatial ne trouve alors
      // plus aucun candidat à droite de « Demandes ».
      if (
        (direction === 'left' || direction === 'right') &&
        current.closest(SITE_HEADER_SELECTOR)
      ) {
        const header = current.closest(SITE_HEADER_SELECTOR) as HTMLElement;
        const full =
          fullOrderedInScope && fullOrderedInScope.length > 0 && fullOrderedInScope.every((el) => header.contains(el))
            ? fullOrderedInScope
            : getFocusableElements(header);
        const idx = full.indexOf(current);
        if (idx !== -1) {
          const nextIdx = direction === 'left' ? idx - 1 : idx + 1;
          if (nextIdx >= 0 && nextIdx < full.length) {
            return full[nextIdx];
          }
        }
        return null;
      }

      // TV + carrousel : gauche/droite = voisin sur la même ligne (liste déjà ordonnée dans getFocusableElements)
      if (
        isTvDoc() &&
        (direction === 'left' || direction === 'right') &&
        current.closest(CAROUSEL_SELECTOR)
      ) {
        const carousel = current.closest(CAROUSEL_SELECTOR) as HTMLElement;
        const full =
          fullOrderedInScope && fullOrderedInScope.length > 0 && fullOrderedInScope.every((el) => carousel.contains(el))
            ? fullOrderedInScope
            : getFocusableElements(carousel);
        const idx = full.indexOf(current);
        if (idx !== -1) {
          const nextIdx = direction === 'left' ? idx - 1 : idx + 1;
          if (nextIdx >= 0 && nextIdx < full.length) {
            return full[nextIdx];
          }
        }
      }

      const currentRect = current.getBoundingClientRect();
      const currentCenterX = currentRect.left + currentRect.width / 2;
      const currentCenterY = currentRect.top + currentRect.height / 2;
      const context = getNavigationContext(current);

      // Pénalité pour la distance sur l'axe secondaire
      const SECONDARY_PENALTY = context === 'carousel' ? 3 : 2;

      let bestElement: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of candidates) {
        if (el === current) continue;

        const rect = el.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        let isInDirection = false;
        let primaryDistance = 0;
        let secondaryDistance = 0;

        switch (direction) {
          case 'up':
            isInDirection = centerY < currentCenterY - DIRECTION_THRESHOLD;
            primaryDistance = currentCenterY - centerY;
            secondaryDistance = Math.abs(centerX - currentCenterX);
            break;
          case 'down':
            isInDirection = centerY > currentCenterY + DIRECTION_THRESHOLD;
            primaryDistance = centerY - currentCenterY;
            secondaryDistance = Math.abs(centerX - currentCenterX);
            break;
          case 'left':
            isInDirection = centerX < currentCenterX - DIRECTION_THRESHOLD;
            primaryDistance = currentCenterX - centerX;
            secondaryDistance = Math.abs(centerY - currentCenterY);
            break;
          case 'right':
            isInDirection = centerX > currentCenterX + DIRECTION_THRESHOLD;
            primaryDistance = centerX - currentCenterX;
            secondaryDistance = Math.abs(centerY - currentCenterY);
            break;
        }

        if (!isInDirection) continue;

        // Score: priorité à la direction primaire, pénalité pour la distance secondaire
        const score = primaryDistance + secondaryDistance * SECONDARY_PENALTY;

        if (score < bestScore) {
          bestScore = score;
          bestElement = el;
        }
      }

      // Logique spéciale pour les carrousels: quand on monte/descend, aller à la première carte visible
      if (bestElement && (direction === 'down' || direction === 'up')) {
        const currentCarousel = current.closest(CAROUSEL_SELECTOR);
        const targetCarousel = bestElement.closest(CAROUSEL_SELECTOR);
        
        if (targetCarousel && (!currentCarousel || !currentCarousel.isSameNode(targetCarousel))) {
          // Entrer dans un nouveau carousel : 1re tuile browse (FocusableCard), sinon 1re carte visible
          const firstBrowseSlot = targetCarousel.querySelector<HTMLElement>('[data-browse-slot]');
          if (firstBrowseSlot) {
            const focusable =
              (firstBrowseSlot.querySelector('[data-focusable]') as HTMLElement) ||
              (firstBrowseSlot.querySelector('a[href], button, [tabindex="0"]') as HTMLElement) ||
              firstBrowseSlot;
            return focusable;
          }

          const cardsInCarousel = Array.from(targetCarousel.querySelectorAll<HTMLElement>(CARD_SELECTOR))
            .filter(el => {
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0 && rect.left < window.innerWidth && rect.right > 0;
            })
            .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
          
          if (cardsInCarousel.length > 0) {
            const firstCard = cardsInCarousel[0];
            const slot = firstCard.closest('[data-browse-slot]') as HTMLElement | null;
            const focusableInCard = (
              (slot?.querySelector('[data-focusable]') as HTMLElement) ||
              (firstCard.querySelector('a[href], button, [data-focusable], [tabindex="0"]') as HTMLElement) ||
              firstCard
            );
            return focusableInCard;
          }
        }
      }

      return bestElement;
    };

    // TV (toutes plateformes) : scroll instantané — smooth = lag sur télécommande
    const isWebOS = typeof document !== 'undefined' && document.documentElement.getAttribute('data-webos') === 'true';
    const isInstantScroll = isWebOS || isTvDoc();
    const scrollBehavior: ScrollBehavior = isInstantScroll ? 'auto' : 'smooth';

    /** webOS / TV : limiter le débit des keydown en répétition (sinon la pile de travaux sature la télécommande). */
    let lastTvArrowAt = 0;
    const TV_ARROW_REPEAT_MS = 32;

    // Navigation synchrone (pas de throttle ici : déjà géré sur e.repeat dans handleKeyDown).
    const scheduleOrRunNavigate = (direction: 'up' | 'down' | 'left' | 'right', scope?: HTMLElement | null): boolean => {
      return navigate(direction, scope);
    };

    // Position d'ancrage = bord gauche du contenu du carrousel (padding).
    // Le paysage actif reste à gauche ; les portraits défilent.
    const getFocusAnchorX = (carousel?: HTMLElement | null) => {
      if (typeof window === 'undefined') return 120;
      if (carousel) {
        const rect = carousel.getBoundingClientRect();
        const padLeft = parseFloat(getComputedStyle(carousel).paddingLeft) || 0;
        return rect.left + padLeft;
      }
      return window.innerWidth * 0.08;
    };

    // Browse : cibler [data-browse-slot] (largeur in-flow) plutôt que la carte interne.
    const resolveCarouselScrollTarget = (el: HTMLElement): HTMLElement => {
      return (el.closest('[data-browse-slot]') as HTMLElement) || el;
    };

    /** Scroll carousel : 1 ancrage sync. Vertical uniquement si changement de rangée. */
    const scrollCarouselToElement = (
      carousel: HTMLElement,
      el: HTMLElement,
      opts?: { vertical?: boolean }
    ) => {
      const target = resolveCarouselScrollTarget(el);
      if (target.hasAttribute('data-browse-slot')) {
        reanchorBrowseSlot(target);
        if (opts?.vertical) ensureBrowseRowInView(target);
        return;
      }

      const elRect = target.getBoundingClientRect();
      const carouselRect = carousel.getBoundingClientRect();
      const maxScroll = carousel.scrollWidth - carousel.clientWidth;
      if (maxScroll <= 0) return;

      const anchorX = getFocusAnchorX(carousel);
      const cardLeftInScroll = elRect.left - carouselRect.left + carousel.scrollLeft;
      let newScrollLeft = cardLeftInScroll + carouselRect.left - anchorX;
      newScrollLeft = Math.max(0, Math.min(maxScroll, newScrollLeft));

      if (Math.abs(carousel.scrollLeft - newScrollLeft) < 4) {
        return;
      }

      carousel.scrollLeft = newScrollLeft;
    };

    /** Après expand paysage : 1 rAF (L/R) ou 2 (changement de rangée). */
    const scheduleBrowseReanchor = (
      carousel: HTMLElement,
      el: HTMLElement,
      opts?: { vertical?: boolean }
    ) => {
      const target = resolveCarouselScrollTarget(el);
      if (!target.hasAttribute('data-browse-slot')) {
        if (opts?.vertical) {
          requestAnimationFrame(() => ensureBrowseRowInView(el));
        }
        return;
      }
      if (!opts?.vertical) return;
      requestAnimationFrame(() => {
        reanchorBrowseSlot(target);
        ensureBrowseRowInView(target);
      });
    };

    // Focus un élément
    const focusElement = (element: HTMLElement) => {
      // Hero éditorial (en haut de page) : remonter tout en haut pour l'afficher en entier.
      if (element.closest('[data-editorial-hero]')) {
        try {
          element.focus({ preventScroll: true });
        } catch {
          element.focus();
        }
        window.scrollTo({ top: 0, behavior: scrollBehavior });
        lastFocusedRef.current = element;
        return;
      }
      const inHeroDashboard = element.closest(TV_HERO_SELECTOR);
      const inListItem = element.closest(LIST_ITEM_SELECTOR);
      // TV / webOS : éviter scrollIntoView(center) coûteux ; nearest limite les reflows.
      // Liste verticale : nearest pour ne pas recentrer la page à chaque flèche.
      const scrollOpts =
        isInstantScroll || inHeroDashboard || inListItem
          ? {
              behavior: scrollBehavior,
              block: 'nearest' as ScrollLogicalPosition,
              inline: 'nearest' as ScrollLogicalPosition,
            }
          : { behavior: scrollBehavior, block: 'center' as ScrollLogicalPosition, inline: 'center' as ScrollLogicalPosition };
      const targetToScroll = element.closest(CARD_SELECTOR) as HTMLElement || element;
      const carousel = targetToScroll.closest(CAROUSEL_SELECTOR) as HTMLElement | null
        || element.closest(CAROUSEL_SELECTOR) as HTMLElement | null;
      const prevCarousel = lastFocusedRef.current?.closest?.(CAROUSEL_SELECTOR) as HTMLElement | null;
      const crossCarousel = !!(carousel && prevCarousel && carousel !== prevCarousel)
        || !!(carousel && !prevCarousel);

      const applyCarouselScroll = (cardOrEl: HTMLElement) => {
        if (!carousel) {
          cardOrEl.scrollIntoView(scrollOpts);
          return;
        }
        // Horizontal immédiat ; vertical + re-ancre après paint (expand paysage)
        scrollCarouselToElement(carousel, cardOrEl, { vertical: false });
        scheduleBrowseReanchor(carousel, cardOrEl, { vertical: crossCarousel });
      };

      // Si c'est une carte, privilégier un élément réellement focusable
      if (isCard(element)) {
        const card = element.closest(CARD_SELECTOR) as HTMLElement || element;

        if (element.matches(FOCUSABLE_SELECTOR)) {
          element.focus();
          applyCarouselScroll(card);
          lastFocusedRef.current = element;
          return;
        }

        const focusable = card.querySelector(FOCUSABLE_SELECTOR) as HTMLElement;
        if (focusable) {
          focusable.focus();
          applyCarouselScroll(card);
          lastFocusedRef.current = focusable;
          return;
        }

        if (!card.hasAttribute('tabindex')) {
          card.setAttribute('tabindex', '0');
        }
        card.focus();
        applyCarouselScroll(card);
        lastFocusedRef.current = card;
        return;
      }

      element.focus();
      applyCarouselScroll(targetToScroll);
      lastFocusedRef.current = element;
    };

    // Appliquer l'effet visuel (retrait ciblé pour limiter la latence sur webOS)
    const resolveFocusCard = (element: HTMLElement): HTMLElement | null => {
      const slot = element.closest('[data-browse-slot]') as HTMLElement | null;
      if (slot) {
        return (
          (slot.querySelector('[data-torrent-card], [data-focusable-card]') as HTMLElement) ||
          (element.matches(CARD_SELECTOR) ? element : null) ||
          slot
        );
      }
      const up = element.closest(CARD_SELECTOR) as HTMLElement | null;
      if (up) return up;
      const down = element.querySelector?.(CARD_SELECTOR) as HTMLElement | null;
      return down;
    };

    const applyFocusEffect = (element: HTMLElement) => {
      const prev = lastEffectTargetRef.current;
      if (prev) {
        prev.classList.remove('tv-card-focused', 'tv-element-focused');
        lastEffectTargetRef.current = null;
      }
      const card = resolveFocusCard(element);
      if (card) {
        card.classList.add('tv-card-focused');
        lastEffectTargetRef.current = card;
      } else {
        element.classList.add('tv-element-focused');
        lastEffectTargetRef.current = element;
      }
    };

    // Retirer l'effet visuel
    const removeFocusEffect = (element: HTMLElement) => {
      const card = resolveFocusCard(element);
      if (card) card.classList.remove('tv-card-focused');
      element.classList.remove('tv-element-focused');
      if (lastEffectTargetRef.current === card || lastEffectTargetRef.current === element) {
        lastEffectTargetRef.current = null;
      }
    };

    // Premier élément à focuser (selon la page ou la modal)
    const getInitialFocusElement = (scope?: HTMLElement | null): HTMLElement | null => {
      const focusableElements = getFocusableElements(scope);
      if (focusableElements.length === 0) return null;

      // Modale (scope = dialog) : ne pas utiliser le 1er nœud DOM (souvent « Retour ») — respecter data-autofocus (ex. « Lire » dans la modal Téléchargements)
      if (scope) {
        const autofocus = focusableElements.find((el) => el.hasAttribute('data-autofocus'));
        if (autofocus) return autofocus;
        return focusableElements[0];
      }

      // Retour d’une fiche : restaurer la carte avant le hero / data-tv-initial-focus
      if (isTvDoc() && isTvBrowsePath()) {
        const restore = peekTvBrowseRestore();
        if (restore) {
          const card = findTvBrowseRestoreCard(restore.itemKey);
          if (card) {
            const inner = card.matches(FOCUSABLE_SELECTOR)
              ? card
              : card.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
            if (inner && (focusableElements.includes(inner) || inner.offsetWidth > 0)) return inner;
          }
          return null;
        }
      }

      const marked = document.querySelector<HTMLElement>('[data-tv-initial-focus]');
      if (marked && !document.querySelector('[data-episode-card]')) {
        if (focusableElements.includes(marked)) return marked;
        const inner = marked.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        if (inner && (focusableElements.includes(inner) || inner.offsetWidth > 0)) return inner;
        if (marked.matches(FOCUSABLE_SELECTOR)) return marked;
      }

      // TV + Pages avec hero (Dashboard / Films / Séries) : commencer sur le hero
      // (évite de scroller vers les carrousels et de « perdre » le bandeau).
      if (isTvDoc() && typeof window !== 'undefined') {
        const path = window.location.pathname.replace(/\/$/, '') || '/';
        if (path === '/dashboard' || path === '/films' || path === '/series' || path === '/demandes') {
          const heroBtn = document.querySelector<HTMLElement>(
            '.hero-dashboard button[data-focusable], [data-editorial-hero] button[data-focusable]'
          );
          if (heroBtn && focusableElements.includes(heroBtn)) return heroBtn;
        }
      }

      // Fiche média : Lire / Télécharger, pas Retour (Retour = Escape / Back)
      const mediaDetailPrimary =
        document.querySelector<HTMLElement>('[data-media-detail-primary-action]') ||
        document.querySelector<HTMLElement>('[data-media-detail-action="play"]') ||
        document.querySelector<HTMLElement>('[data-media-detail-action="download"]');
      if (mediaDetailPrimary && focusableElements.includes(mediaDetailPrimary)) return mediaDetailPrimary;

      // Page Settings : priorité au contenu (première carte ou premier focusable) sur toute sous-page
      const settingsContainer = document.querySelector(SETTINGS_CONTAINER_SELECTOR);
      if (settingsContainer) {
        const contentArea = document.querySelector('[data-tv-settings-content]');
        const inContainer = focusableElements.filter((el) => settingsContainer.contains(el));
        if (contentArea && inContainer.length > 0) {
          const firstInContent = inContainer.find((el) => contentArea.contains(el));
          if (firstInContent) return firstInContent;
        }
        if (inContainer.length > 0) {
          const nav = settingsContainer.querySelector('[data-tv-settings-nav]');
          const firstInNav = nav ? inContainer.find((el) => nav.contains(el)) : null;
          if (firstInNav) return firstInNav;
          return inContainer[0];
        }
      }

      // Priorité aux cartes sur les autres pages
      const firstCard = document.querySelector(`${CARD_SELECTOR} a, ${CARD_SELECTOR} button`) as HTMLElement;
      if (firstCard) return firstCard;
      return focusableElements[0];
    };

    /**
     * TV : haut/bas entre rangées browse sans mesurer toute la page.
     * On ne regarde que la rangée voisine et on aligne par index de tuile.
     */
    type BrowseStep =
      | { kind: 'target'; el: HTMLElement }
      | { kind: 'header' }
      | { kind: 'stop' }
      | { kind: 'skip' };

    const rowCarousel = (row: HTMLElement): HTMLElement => {
      if (row.matches('[data-carousel], [data-browse-carousel]')) return row;
      return row.querySelector<HTMLElement>('[data-browse-carousel], [data-carousel]') ?? row;
    };

    const rowItems = (row: HTMLElement): HTMLElement[] => {
      const carousel = rowCarousel(row);
      const slots = Array.from(carousel.querySelectorAll<HTMLElement>(':scope > [data-browse-slot]'));
      if (slots.length > 0) return slots;
      return Array.from(
        carousel.querySelectorAll<HTMLElement>('[data-focusable], a[href], button:not([disabled])')
      ).filter((el) => !el.closest('[data-browse-scroll-spacer]') && !el.closest('[aria-hidden="true"]'));
    };

    const focusOfRowItem = (item: HTMLElement): HTMLElement => {
      if (!item.hasAttribute('data-browse-slot')) return item;
      return (
        item.querySelector<HTMLElement>('[data-focusable]') ||
        item.querySelector<HTMLElement>('a[href], button:not([disabled])') ||
        item
      );
    };

    const indexInRow = (current: HTMLElement, row: HTMLElement): number => {
      const items = rowItems(row);
      const slot = current.closest('[data-browse-slot]') as HTMLElement | null;
      if (slot) {
        const slotIdx = items.indexOf(slot);
        if (slotIdx >= 0) return slotIdx;
      }
      const direct = items.indexOf(current);
      if (direct >= 0) return direct;
      for (let i = 0; i < items.length; i++) {
        if (items[i].contains(current)) return i;
      }
      return 0;
    };

    const collectBrowseRows = (): HTMLElement[] => {
      const nodes = document.querySelectorAll<HTMLElement>('[data-browse-row], [data-browse-carousel], [data-carousel]');
      const out: HTMLElement[] = [];
      for (const el of nodes) {
        if (el.closest('[data-tv-nav-skip], [role="dialog"], [data-tv-media-detail]')) continue;
        if (!el.hasAttribute('data-browse-row') && el.closest('[data-browse-row]')) continue;
        if (el.classList.contains('grid')) continue;
        const carousel = rowCarousel(el);
        if (!carousel.querySelector('[data-browse-slot], [data-focusable], a[href], button:not([disabled])')) continue;
        out.push(el);
      }
      return out;
    };

    const browseRowOf = (el: HTMLElement): HTMLElement | null => {
      const marked = el.closest('[data-browse-row]') as HTMLElement | null;
      if (marked) return marked;
      const carousel = el.closest('[data-browse-carousel], [data-carousel]') as HTMLElement | null;
      if (!carousel || carousel.classList.contains('grid')) return null;
      return carousel;
    };

    const pageActionFocusable = (action: HTMLElement): HTMLElement | null => {
      // Le marqueur peut être posé sur le contrôle lui-même (bouton Genres, champ de recherche Demandes)
      // ou sur un conteneur (bascule Catalogue / Bibliothèque).
      if (
        action.matches('button:not([disabled]), a[href], input:not([disabled]), [data-focusable]') &&
        action.getAttribute('tabindex') !== '-1' &&
        !action.closest('[data-tv-nav-skip]')
      ) {
        return action;
      }
      return action.querySelector<HTMLElement>('button:not([disabled]), a[href], [data-focusable]');
    };

    /** Premier élément focusable d'une liste [data-tv-list] située après `from` dans le DOM (grille d'un genre…). */
    const firstListFocusableAfter = (from: HTMLElement): HTMLElement | null => {
      const lists = document.querySelectorAll<HTMLElement>(LIST_SELECTOR);
      for (const list of lists) {
        if (list.closest('[role="dialog"]')) continue;
        if (!(from.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const first = list.querySelector<HTMLElement>(
          '[data-tv-list-item] [data-focusable], [data-tv-list-item] button:not([disabled]), [data-tv-list-item] a[href]'
        );
        if (first && isNavigableTarget(first)) return first;
      }
      return null;
    };

    /** Action de page (bouton Genres…) située avant `from`, la plus proche dans le DOM. */
    const pageActionBefore = (from: HTMLElement): HTMLElement | null => {
      const actions = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-page-action]'));
      let best: HTMLElement | null = null;
      for (const action of actions) {
        if (action.closest('[role="dialog"], [data-browse-row], [data-carousel]')) continue;
        if (!(from.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
        if (!best || (best.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING)) best = action;
      }
      return best ? pageActionFocusable(best) : null;
    };

    /** Action de page située strictement entre `from` et `toward` dans l'ordre du DOM. */
    const pageActionBetween = (
      from: HTMLElement,
      toward: HTMLElement | null,
      direction: 'up' | 'down'
    ): HTMLElement | null => {
      const actions = document.querySelectorAll<HTMLElement>('[data-tv-page-action]');
      let bestAction: HTMLElement | null = null;
      for (const action of actions) {
        if (action.closest('[data-browse-row], [data-carousel]')) continue;
        if (action.contains(from) || from.contains(action)) continue;
        if (!pageActionFocusable(action)) continue;
        if (direction === 'down') {
          const afterFrom = !!(from.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING);
          if (!afterFrom) continue;
          if (toward && !(toward.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
          if (!bestAction || (bestAction.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING)) {
            bestAction = action;
          }
        } else {
          const beforeFrom = !!(from.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING);
          if (!beforeFrom) continue;
          if (toward && !(toward.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
          if (!bestAction || (bestAction.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING)) {
            bestAction = action;
          }
        }
      }
      return bestAction ? pageActionFocusable(bestAction) : null;
    };

    /** Cibles déjà essayées sans succès pendant l’appui en cours (focus() refusé). */
    let navAttemptExclude: Set<HTMLElement> | null = null;

    /**
     * Cible réellement focusable et visible : un élément listé mais masqué (display:none, taille 0),
     * désactivé ou sans tabIndex (div data-focusable) fait échouer focus() en silence — la flèche
     * était alors « consommée » et le focus restait bloqué (ex. fiche média TV : bloqué sur « Plus »).
     */
    const isNavigableTarget = (el: HTMLElement | null | undefined): el is HTMLElement => {
      if (!el || !el.isConnected) return false;
      if (navAttemptExclude?.has(el)) return false;
      if ((el as HTMLButtonElement).disabled) return false;
      if (el.getAttribute('tabindex') === '-1' || el.tabIndex < 0) return false;
      if (el.closest('[aria-hidden="true"], [data-tv-nav-skip], [inert]')) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (!isWebOSCheck()) {
        const style = window.getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
      }
      return true;
    };

    const zoneFocusables = (root: HTMLElement): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>('[data-focusable], a[href], button:not([disabled])')).filter(
        (el) =>
          el.getAttribute('tabindex') !== '-1' &&
          !el.closest('[aria-hidden="true"]') &&
          !el.closest('[data-tv-nav-skip]') &&
          isNavigableTarget(el)
      );

    const closestHeaderFocusable = (current: HTMLElement): HTMLElement | null => {
      const header = document.querySelector(SITE_HEADER_SELECTOR) as HTMLElement | null;
      if (!header) return null;
      const els = getFocusableElements(header);
      if (els.length === 0) return null;
      const rect = current.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      let best = els[0];
      let bestDist = Infinity;
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const dist = Math.abs(r.left + r.width / 2 - x);
        if (dist < bestDist) {
          bestDist = dist;
          best = el;
        }
      }
      return best;
    };

    const firstNavigableCard = (scroller: HTMLElement): HTMLElement | null => {
      const cards = scroller.querySelectorAll<HTMLElement>('[data-episode-card]');
      for (let i = 0; i < cards.length; i++) if (isNavigableTarget(cards[i])) return cards[i];
      return zoneFocusables(scroller)[0] ?? null;
    };

    const collectMediaDetailStops = (detail: HTMLElement): HTMLElement[] => {
      const stops: HTMLElement[] = [];
      const play = detail.querySelector<HTMLElement>('[data-tv-zone="play"]');
      if (play && zoneFocusables(play).length > 0) stops.push(play);
      const meta = detail.querySelector<HTMLElement>('[data-tv-zone="meta"]');
      if (meta && zoneFocusables(meta).length > 0) stops.push(meta);
      detail.querySelectorAll<HTMLElement>('[data-tv-episode-row]').forEach((row) => {
        const select = row.querySelector<HTMLElement>('select:not([disabled])');
        if (select && isNavigableTarget(select)) stops.push(select);
        const scroller = row.querySelector<HTMLElement>('[data-tv-episode-scroller]');
        if (scroller && firstNavigableCard(scroller)) stops.push(scroller);
      });

      // Tout autre contenu focusable de la fiche (boutons de section, carrousels ajoutés hors zones…) devient
      // un arrêt, dans l'ordre du document : rien sous la rangée d'actions ne peut rester inaccessible.
      const content = detail.querySelector<HTMLElement>('[data-tv-back-handler]') ?? detail;
      const covered = (el: HTMLElement) => stops.some((st) => st === el || st.contains(el));
      const extras: HTMLElement[] = [];
      const raw = content.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      for (let i = 0; i < raw.length; i++) {
        const el = raw[i];
        if (covered(el)) continue;
        if (el.closest('[role="dialog"], [role="menu"], [data-tv-site-header]')) continue;
        const group = el.closest(CAROUSEL_SELECTOR) as HTMLElement | null;
        const stop = group && content.contains(group) ? group : el;
        if (extras.includes(stop) || covered(stop)) continue;
        if (stop === el ? !isNavigableTarget(el) : !firstNavigableCard(stop)) continue;
        extras.push(stop);
      }
      if (extras.length === 0) return stops;
      return stops
        .concat(extras)
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    };

    const focusMediaDetailStop = (stop: HTMLElement, from: HTMLElement): HTMLElement | null => {
      if (stop.matches('[data-tv-episode-scroller], [data-carousel]')) {
        const cards = Array.from(stop.querySelectorAll<HTMLElement>('[data-episode-card]')).filter(isNavigableTarget);
        if (cards.length === 0) return zoneFocusables(stop)[0] ?? null;
        const fromCard = from.closest('[data-episode-card]') as HTMLElement | null;
        const fromScroller = fromCard?.closest('[data-tv-episode-scroller]');
        if (fromCard && fromScroller) {
          const siblings = Array.from(fromScroller.querySelectorAll<HTMLElement>('[data-episode-card]'));
          const idx = siblings.indexOf(fromCard);
          if (idx >= 0) return cards[Math.min(idx, cards.length - 1)] ?? cards[0];
        }
        return cards[0];
      }
      if (!stop.hasAttribute('data-tv-zone')) return isNavigableTarget(stop) ? stop : null;
      const primary = stop.querySelector<HTMLElement>('[data-media-detail-primary-action]:not([disabled])');
      if (isNavigableTarget(primary)) return primary;
      return zoneFocusables(stop)[0] ?? null;
    };

    const resolveMediaDetailVertical = (
      current: HTMLElement,
      direction: 'up' | 'down',
      detail: HTMLElement
    ): BrowseStep => {
      const stops = collectMediaDetailStops(detail);
      if (stops.length === 0) return { kind: 'skip' };
      const inHeader = !!current.closest(SITE_HEADER_SELECTOR);
      if (inHeader) {
        if (direction !== 'down') return { kind: 'skip' };
        for (let i = 0; i < stops.length; i++) {
          const el = focusMediaDetailStop(stops[i], current);
          if (el) return { kind: 'target', el };
        }
        return { kind: 'skip' };
      }
      if (!detail.contains(current)) return { kind: 'skip' };

      let idx = -1;
      for (let i = stops.length - 1; i >= 0; i--) {
        if (stops[i] === current || stops[i].contains(current)) {
          idx = i;
          break;
        }
      }
      const step = direction === 'up' ? -1 : 1;
      let from: number;
      if (idx >= 0) {
        from = idx + step;
      } else if (direction === 'down') {
        // Hors arrêt : premier arrêt situé après l'élément courant dans le document.
        from = stops.findIndex((st) => !!(current.compareDocumentPosition(st) & Node.DOCUMENT_POSITION_FOLLOWING));
        if (from < 0) return { kind: 'stop' };
      } else {
        from = -1;
        for (let i = stops.length - 1; i >= 0; i--) {
          if (current.compareDocumentPosition(stops[i]) & Node.DOCUMENT_POSITION_PRECEDING) {
            from = i;
            break;
          }
        }
        if (from < 0) return { kind: 'header' };
      }
      // Sauter les arrêts sans cible focusable au lieu de consommer la touche sans bouger.
      for (let i = from; i >= 0 && i < stops.length; i += step) {
        const el = focusMediaDetailStop(stops[i], current);
        if (el && el !== current) return { kind: 'target', el };
      }
      return direction === 'up' ? { kind: 'header' } : { kind: 'stop' };
    };

    const resolveTvBrowseVertical = (current: HTMLElement, direction: 'up' | 'down'): BrowseStep => {
      if (!isTvDoc()) return { kind: 'skip' };
      if (document.querySelector('[role="dialog"]:not([aria-hidden="true"])')) return { kind: 'skip' };
      if (
        current.closest(
          '#video-player-wrapper, [data-tv-settings-nav], [data-tv-settings-content], [role="menu"], [data-tv-list]'
        )
      ) {
        return { kind: 'skip' };
      }

      const mediaDetail = document.querySelector<HTMLElement>('[data-tv-media-detail]');
      if (
        mediaDetail &&
        (mediaDetail.contains(current) ||
          (direction === 'down' && !!current.closest(SITE_HEADER_SELECTOR)))
      ) {
        const step = resolveMediaDetailVertical(current, direction, mediaDetail);
        if (step.kind !== 'skip') return step;
      }

      const rows = collectBrowseRows();
      const inHeader = !!current.closest(SITE_HEADER_SELECTOR);
      const inAction = current.closest('[data-tv-page-action]') as HTMLElement | null;
      const row = browseRowOf(current);
      const hero = current.closest(TV_HERO_SELECTOR) as HTMLElement | null;

      const firstRowAfter = (from: HTMLElement): HTMLElement | null =>
        rows.find((r) => from.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) ?? null;

      if (hero) {
        const heroEls = zoneFocusables(hero);
        const hi = heroEls.findIndex((el) => el === current || el.contains(current));
        if (hi >= 0) {
          const nextIdx = direction === 'up' ? hi - 1 : hi + 1;
          if (nextIdx >= 0 && nextIdx < heroEls.length) return { kind: 'target', el: heroEls[nextIdx] };
        }
        if (direction === 'up') return { kind: 'header' };
        const next = firstRowAfter(current);
        const action = pageActionBetween(current, next, 'down');
        if (action) return { kind: 'target', el: action };
        if (!next) return { kind: 'stop' };
        const items = rowItems(next);
        const el = items[0] ? focusOfRowItem(items[0]) : null;
        return el ? { kind: 'target', el } : { kind: 'stop' };
      }

      if (inHeader && direction === 'down') {
        const heroEl = document.querySelector<HTMLElement>(TV_HERO_SELECTOR);
        const first = rows[0] ?? null;
        const heroBeforeRows =
          !!heroEl && (!first || !!(heroEl.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING));
        if (heroEl && heroBeforeRows) {
          const beforeHero = pageActionBetween(current, heroEl, 'down');
          if (beforeHero) return { kind: 'target', el: beforeHero };
          const heroEls = zoneFocusables(heroEl);
          if (heroEls[0]) return { kind: 'target', el: heroEls[0] };
        }
        const action = pageActionBetween(current, first, 'down');
        if (action) return { kind: 'target', el: action };
        if (!first) return { kind: 'skip' };
        const items = rowItems(first);
        const el = items[0] ? focusOfRowItem(items[0]) : null;
        return el ? { kind: 'target', el } : { kind: 'skip' };
      }
      if (inHeader) return { kind: 'skip' };

      if (inAction && !row) {
        if (direction === 'down') {
          const next = rows.find((r) => current.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) ?? null;
          if (!next) {
            // Pas de carrousel dessous (ex. genre sélectionné sans rangée perso) : grille [data-tv-list].
            const grid = firstListFocusableAfter(current);
            return grid ? { kind: 'target', el: grid } : { kind: 'stop' };
          }
          const items = rowItems(next);
          const el = items[0] ? focusOfRowItem(items[0]) : null;
          return el ? { kind: 'target', el } : { kind: 'stop' };
        }
        let prev: HTMLElement | null = null;
        for (const r of rows) {
          if (current.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING) prev = r;
          else break;
        }
        if (!prev) return { kind: 'header' };
        const items = rowItems(prev);
        const el = items[0] ? focusOfRowItem(items[0]) : null;
        return el ? { kind: 'target', el } : { kind: 'header' };
      }

      if (!row) return { kind: 'skip' };
      const idx = rows.indexOf(row);
      if (idx < 0) return { kind: 'skip' };

      const neighbor = direction === 'up' ? rows[idx - 1] ?? null : rows[idx + 1] ?? null;
      if (!neighbor && direction === 'up') {
        const heroEl = document.querySelector<HTMLElement>(TV_HERO_SELECTOR);
        const heroBefore =
          !!heroEl && !!(current.compareDocumentPosition(heroEl) & Node.DOCUMENT_POSITION_PRECEDING);
        if (heroBefore && heroEl) {
          const between = pageActionBetween(current, heroEl, 'up');
          if (between) return { kind: 'target', el: between };
          const heroEls = zoneFocusables(heroEl);
          const last = heroEls[heroEls.length - 1];
          if (last) return { kind: 'target', el: last };
        }
        const action = pageActionBetween(current, null, 'up');
        if (action) return { kind: 'target', el: action };
        return { kind: 'header' };
      }
      const action = neighbor ? pageActionBetween(current, neighbor, direction) : null;
      if (action) return { kind: 'target', el: action };
      if (!neighbor) {
        if (direction === 'down') {
          const lists = document.querySelectorAll<HTMLElement>('[data-tv-list]');
          for (const list of lists) {
            if (!(current.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
            const first = list.querySelector<HTMLElement>(
              '[data-tv-list-item] [data-focusable], [data-tv-list-item] button:not([disabled]), [data-tv-list-item] a[href]'
            );
            if (first) return { kind: 'target', el: first };
          }
        }
        if (direction === 'up') {
          const action = pageActionBefore(current);
          if (action) return { kind: 'target', el: action };
        }
        return { kind: 'stop' };
      }

      const items = rowItems(neighbor);
      if (items.length === 0) return { kind: 'skip' };
      const at = Math.min(indexInRow(current, row), items.length - 1);
      const el = focusOfRowItem(items[at]);
      return el ? { kind: 'target', el } : { kind: 'skip' };
    };

    // Navigation dans une direction (scope optionnel = modal ou conteneur pour piège à focus, fromEl = élément de référence pour la recherche spatiale, ex. input qu'on quitte)
    const navigate = (direction: 'up' | 'down' | 'left' | 'right', scope?: HTMLElement | null, fromEl?: HTMLElement | null): boolean => {
      const activeElement = (fromEl ?? document.activeElement) as HTMLElement;

      // Chemin rapide listes/grilles (téléchargements) : pas de scan page entière à chaque touche
      if (
        !scope &&
        activeElement &&
        activeElement !== document.body &&
        activeElement.closest?.(LIST_ITEM_SELECTOR)
      ) {
        const listItem = activeElement.closest(LIST_ITEM_SELECTOR) as HTMLElement;
        const list = listItem.closest(LIST_SELECTOR) as HTMLElement | null;
        if (list) {
          const neighbor = resolveListNeighbor(list, listItem, activeElement, direction);
          if (neighbor) {
            focusElement(neighbor);
            return true;
          }
          if (direction === 'up') {
            const items = Array.from(list.querySelectorAll<HTMLElement>(LIST_ITEM_SELECTOR));
            const itemIdx = items.indexOf(listItem);
            const cols = getListColumnCount(list);
            if (itemIdx >= 0 && itemIdx < cols) {
              const page = list.closest('[data-page]') ?? list.parentElement;
              const header = page?.querySelector<HTMLElement>(LIST_HEADER_SELECTOR);
              if (header) {
                const actionEl = header.matches('[data-tv-page-action]')
                  ? header
                  : header.querySelector<HTMLElement>('[data-tv-page-action]');
                const inAction = actionEl ? pageActionFocusable(actionEl) : null;
                const headerEls = inAction ? [inAction] : getFocusableElements(header);
                const target = headerEls[headerEls.length - 1];
                if (target) {
                  focusElement(target);
                  return true;
                }
              }
            }
          }
          if (direction === 'up') {
            const rows = collectBrowseRows().filter(
              (row) => row.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING
            );
            const prev = rows[rows.length - 1];
            if (prev) {
              const items = rowItems(prev);
              const slot = Math.max(0, Array.from(list.querySelectorAll(LIST_ITEM_SELECTOR)).indexOf(listItem));
              const el = items.length > 0 ? focusOfRowItem(items[Math.min(slot, items.length - 1)]) : null;
              if (el) {
                focusElement(el);
                return true;
              }
            }
          }
          if (direction === 'up') {
            // Aucune rangée au-dessus (ex. grille d'un genre) : remonter au bouton Genres / action de page.
            const items = Array.from(list.querySelectorAll<HTMLElement>(LIST_ITEM_SELECTOR));
            const itemIdx = items.indexOf(listItem);
            if (itemIdx >= 0 && itemIdx < getListColumnCount(list)) {
              const action = pageActionBefore(list);
              if (action && isNavigableTarget(action)) {
                focusElement(action);
                return true;
              }
            }
          }
          return false;
        }
      }

      if (
        !scope &&
        activeElement &&
        activeElement !== document.body &&
        activeElement.closest?.(LIST_HEADER_SELECTOR) &&
        direction === 'down'
      ) {
        const listHeader = activeElement.closest(LIST_HEADER_SELECTOR) as HTMLElement;
        const page = listHeader.closest('[data-page]') ?? listHeader.parentElement;
        const listEl = page?.querySelector<HTMLElement>(LIST_SELECTOR);
        const firstItem = listEl?.querySelector<HTMLElement>(LIST_ITEM_SELECTOR);
        if (firstItem) {
          const primary =
            firstItem.querySelector<HTMLElement>('[data-tv-list-primary]') ||
            getListItemFocusables(firstItem)[0];
          if (primary) {
            focusElement(primary);
            return true;
          }
        }
      }

      // TV : haut/bas entre rangées — une seule rangée voisine, pas de scan de page
      if (
        !scope &&
        activeElement &&
        activeElement !== document.body &&
        (direction === 'up' || direction === 'down')
      ) {
        let step = resolveTvBrowseVertical(activeElement, direction);
        if (step.kind === 'target') {
          // focus() peut échouer en silence : vérifier et passer à la cible suivante plutôt que rester bloqué.
          const tried = new Set<HTMLElement>();
          navAttemptExclude = tried;
          try {
            for (let attempt = 0; attempt < 6 && step.kind === 'target'; attempt++) {
              const el: HTMLElement = step.el;
              focusElement(el);
              const now = document.activeElement as HTMLElement | null;
              if (now && now !== activeElement && (now === el || el.contains(now))) return true;
              tried.add(el);
              step = resolveTvBrowseVertical(activeElement, direction);
            }
          } finally {
            navAttemptExclude = null;
          }
          if (step.kind === 'target') return true;
        }
        if (step.kind === 'stop' && direction === 'down' && activeElement.closest('[data-tv-media-detail]')) {
          // Bas de fiche sans autre cible : faire défiler pour révéler le contenu restant,
          // sans jamais sortir l'élément focusé de l'écran.
          const maxY = document.documentElement.scrollHeight - window.innerHeight;
          const room = Math.round(activeElement.getBoundingClientRect().top - window.innerHeight * 0.12);
          const delta = Math.min(Math.round(window.innerHeight * 0.45), room, Math.round(maxY - window.scrollY));
          if (delta > 4) window.scrollBy({ top: delta, behavior: scrollBehavior });
          return true;
        }
        if (step.kind === 'header') {
          const target = closestHeaderFocusable(activeElement);
          if (target) {
            focusElement(target);
            return true;
          }
          return true;
        }
        if (step.kind === 'stop') return true;
      }

      // Sur webOS / TV : gauche/droite uniquement dans le carousel ou la zone de la fiche
      let effectiveScope = scope;
      if (!effectiveScope && activeElement && (direction === 'left' || direction === 'right')) {
        const carousel = activeElement.closest(CAROUSEL_SELECTOR) as HTMLElement | null;
        const detailZone =
          isTvDoc() && activeElement.closest('[data-tv-media-detail]')
            ? (activeElement.closest('[data-tv-zone], [data-tv-episode-scroller]') as HTMLElement | null)
            : null;
        // Header global : gauche/droite restent dans le header (cf. getCandidatesForDirection) —
        // ne mesurer que le header, pas toutes les cartes de la page (rects + getComputedStyle par touche).
        const siteHeader = activeElement.closest(SITE_HEADER_SELECTOR) as HTMLElement | null;
        if (carousel) effectiveScope = carousel;
        else if (detailZone) effectiveScope = detailZone;
        else if (siteHeader) effectiveScope = siteHeader;
      }

      // webOS : haut/bas depuis une carte torrent — le <main> suffit pour passer d’une ligne à l’autre
      if (
        !scope &&
        isWebOSCheck() &&
        activeElement &&
        activeElement !== document.body &&
        (direction === 'up' || direction === 'down') &&
        activeElement.closest(CAROUSEL_SELECTOR)
      ) {
        const mainEl = document.querySelector('main.app-main');
        if (mainEl) effectiveScope = mainEl as HTMLElement;
      }

      const focusableElements = getFocusableElements(effectiveScope);

      if (focusableElements.length === 0) return false;
      
      // Si scope défini et focus hors scope, focuser le premier élément du scope
      if (scope && (!activeElement || activeElement === document.body || !scope.contains(activeElement))) {
        const first = getInitialFocusElement(scope);
        if (first) {
          focusElement(first);
          return true;
        }
        return false;
      }
      
      // Si pas de focus actuel et pas de fromEl, focus le premier élément (priorité Settings = 1er menu)
      if ((!activeElement || activeElement === document.body) && !fromEl) {
        const first = getInitialFocusElement(scope);
        if (first) {
          focusElement(first);
          return true;
        }
        return false;
      }

      // Exclure l'élément actuel (ou fromEl) des candidats pour éviter de se re-focuser
      const candidates = focusableElements.filter((el) => el !== activeElement);
      const nextElement = findClosestElement(activeElement, candidates, direction, focusableElements);
      if (nextElement) {
        focusElement(nextElement);
        return true;
      }

      if (
        isTvDoc() &&
        activeElement?.closest?.('[data-tv-media-detail]') &&
        (direction === 'left' || direction === 'right' || direction === 'up' || direction === 'down')
      ) {
        return true;
      }

      return false;
    };

    /** TV : premier lien / bouton du header (touche Menu). */
    const focusTVHeaderFirst = (): boolean => {
      const header = document.querySelector(SITE_HEADER_SELECTOR);
      if (!header) return false;
      const first =
        header.querySelector<HTMLElement>(
          'a[href]:not([disabled]), button:not([disabled]), [data-focusable], [tabindex]:not([tabindex="-1"])'
        ) ?? undefined;
      if (!first) return false;
      first.focus();
      return true;
    };

    /** TV : premier focusable d'un bloc [data-tv-page-action] (toggle Bibliothèque, etc.). */
    const focusPageAction = (): boolean => {
      const action = document.querySelector<HTMLElement>('[data-tv-page-action]');
      if (!action) return false;
      const first =
        action.querySelector<HTMLElement>(
          'a[href]:not([disabled]), button:not([disabled]), [data-focusable], [tabindex]:not([tabindex="-1"])'
        ) ?? (action.matches(FOCUSABLE_SELECTOR) ? action : null);
      if (!first) return false;
      first.focus();
      return true;
    };

    /**
     * Touche Menu : cycle Header → Page-action → Contenu (1ère carte).
     * Permet d'atteindre le toggle Bibliothèque même quand il est hors du parcours
     * spatial naturel (placé à droite du titre, sous le hero).
     */
    const cycleTopFocus = (): boolean => {
      const active = document.activeElement as HTMLElement | null;
      const inHeader = !!active && !!active.closest(SITE_HEADER_SELECTOR);
      const inAction = !!active && !!active.closest('[data-tv-page-action]');
      if (!inHeader && !inAction) {
        // Depuis le contenu : aller au header.
        if (focusTVHeaderFirst()) return true;
        return focusPageAction();
      }
      if (inHeader) {
        // Header → page-action si présente, sinon on reste.
        if (focusPageAction()) return true;
        return false;
      }
      // inAction → revenir au header.
      return focusTVHeaderFirst();
    };

    /**
     * Retour télécommande : un seul retour par appui.
     * handleKeyDown et handleWebOSBack écoutent tous deux `keydown` (capture) sur document — stopPropagation
     * ne bloque pas un 2e écouteur du même nœud : sans garde, history.back() partait deux fois
     * (page plateforme → accueil au lieu de /plateformes/). webOS peut aussi émettre `webosback` en plus du keydown.
     */
    let lastTvBackAt = 0;
    const TV_BACK_DEDUPE_MS = 450;
    const markTvBackHandled = (e: Event) => {
      (e as Event & { __popcornnTvBack?: boolean }).__popcornnTvBack = true;
      lastTvBackAt = Date.now();
    };
    const tvBackAlreadyHandled = (e: Event) =>
      !!(e as Event & { __popcornnTvBack?: boolean }).__popcornnTvBack || Date.now() - lastTvBackAt < TV_BACK_DEDUPE_MS;

    /** Fallback déclaré par la page ([data-tv-back-href]) quand il n'y a pas d'historique (lien direct, app relancée). */
    const pageBackFallback = (): string | null => {
      const el = document.querySelector<HTMLElement>('[data-tv-back-href]');
      const href = el?.getAttribute('data-tv-back-href')?.trim();
      return href && href.startsWith('/') ? href : null;
    };

    /** Suit l'historique ; à défaut, le fallback de la page. Jamais de redirection codée en dur vers l'accueil. */
    const goBackInHistory = (): boolean => {
      const fallback = pageBackFallback();
      const firstLiteEntry = (window as unknown as { __popcornWebosFirstEntry?: () => boolean }).__popcornWebosFirstEntry;
      const returnToLauncher = (window as unknown as { __popcornReturnToLauncher?: () => boolean }).__popcornReturnToLauncher;
      if (typeof firstLiteEntry === 'function' && firstLiteEntry() && typeof returnToLauncher === 'function') {
        return returnToLauncher();
      }
      if (window.history.length > 1) {
        const before = window.location.href;
        window.history.back();
        if (fallback) {
          // Première entrée de l'historique (history.length > 1 mais rien avant) : l'URL ne change pas.
          setTimeout(() => {
            if (window.location.href === before) window.location.href = fallback;
          }, 600);
        }
        return true;
      }
      if (fallback) {
        window.location.href = fallback;
        return true;
      }
      return false;
    };

    // Gestionnaire de touches
    const handleKeyDown = (e: KeyboardEvent) => {
      // Lecteur ouvert : ne pas focus le header (z-200) par-dessus la vidéo.
      if (isPopcornnPlayerOpen()) return;
      // Carte d'erreur / confirmation (useRemoteFocusTrap) : elle gère seule les touches.
      if (isRemoteFocusTrapActive()) return;

      const target = e.target as HTMLElement;
      
      // Détecter le bouton retour (webOS, Android TV, etc.)
      const isBackButton = isTvBackKey(e);
      
      // Vérifier si le focus est dans un champ éditable (saisie texte)
      const isEditableElement = (el: HTMLElement | null) =>
        el && (
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable
        );
      const inEditable = isEditableElement(target);
      
      // Dans un input/textarea/contenteditable :
      // - Backspace = supprimer du texte, ne jamais interpréter comme "retour"
      // - Escape = quitter le champ et naviguer vers le haut
      // - ArrowUp/ArrowDown = quitter le champ et naviguer (les télécommandes TV n'ont souvent pas Escape)
      if (inEditable) {
        if (e.key === 'Backspace' || e.keyCode === 8) {
          return; // Laisser le comportement par défaut (suppression du caractère)
        }
        if (e.key === 'Escape' || e.keyCode === 27) {
          const handled = navigate('up', undefined, target);
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          } else {
            target.blur();
          }
          return;
        }
        if (e.key === 'ArrowUp') {
          const handled = navigate('up', undefined, target);
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          const handled = navigate('down', undefined, target);
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          return; // Laisser le curseur se déplacer dans le texte
        }
      }

      // Même appui déjà traité (doublon keydown / webosback) : ne pas reculer deux fois.
      if (isBackButton && tvBackAlreadyHandled(e)) {
        e.preventDefault();
        return;
      }

      // Clavier à l'écran : Backspace télécommande = effacer un caractère (quitter si vide)
      const tvKeyboard = target.closest?.('[data-tv-keyboard]') as HTMLElement | null;
      if (tvKeyboard && (e.key === 'Backspace' || e.keyCode === 8)) {
        const backspaceBtn = tvKeyboard.querySelector<HTMLButtonElement>('[data-tv-keyboard-backspace]');
        if (backspaceBtn && !backspaceBtn.disabled) {
          e.preventDefault();
          e.stopPropagation();
          backspaceBtn.click();
          return;
        }
      }

      // Modal ouverte : navigation D-pad limitée à l'intérieur de la modal (piège à focus)
      const modal = document.querySelector<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])');
      if (modal && !isBackButton) {
        const focusInModal = modal.contains(document.activeElement);
        if (!focusInModal) {
          const first = getInitialFocusElement(modal);
          if (first) {
            focusElement(first);
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        const modalArrow = tvArrowKey(e);
        if (modalArrow) {
          const dir = modalArrow.replace('Arrow', '').toLowerCase() as 'up' | 'down' | 'left' | 'right';
          const handled = navigate(dir, modal);
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
      }

      // TV : touche Menu / ContextMenu / Android KEYCODE_MENU (82) → cycle Header → Page action → Contenu
      if (
        document.documentElement.getAttribute('data-tv-platform') === 'true' &&
        !modal &&
        (e.key === 'ContextMenu' ||
          e.key === 'Menu' ||
          (e as KeyboardEvent & { keyCode?: number }).keyCode === 82)
      ) {
        if (cycleTopFocus()) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Raccourci direct toggle Bibliothèque / page-action :
      // - Desktop : touche « b » (lettre, hors champ texte).
      // - TV : touche couleur Verte (Tizen/webOS keyCode 404, key=ColorF1) — la plus accessible
      //   sur la majorité des télécommandes.
      const evKeyCode = (e as KeyboardEvent & { keyCode?: number }).keyCode;
      const isPageActionShortcut =
        !modal &&
        !inEditable &&
        ((e.key === 'b' || e.key === 'B') ||
          e.key === 'ColorF1' ||
          evKeyCode === 404);
      if (isPageActionShortcut) {
        if (focusPageAction()) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Lecteur ouvert (même sans focus-within : après overlay webOS le focus est perdu).
      if (
        !document.querySelector('[data-playback-overlay]') &&
        document.querySelector(
          '#video-player-wrapper[data-tv-player-active], [data-tv-player-active], .hls-player-container:focus-within, #lucie-player-container:focus-within, #video-player-wrapper:focus-within, [data-tv-player-active]:focus-within'
        )
      ) {
        return;
      }

      // Hero TV : gauche/droite cycle les titres au lieu de changer de bouton
      const heroArrow = tvArrowKey(e);
      if (
        isTvDoc() &&
        !modal &&
        (heroArrow === 'ArrowLeft' || heroArrow === 'ArrowRight')
      ) {
        const activeHero = document.activeElement as HTMLElement | null;
        const heroCycle = activeHero?.closest?.('[data-tv-hero-cycle]') as HTMLElement | null;
        if (heroCycle) {
          heroCycle.dispatchEvent(
            new CustomEvent('tv-hero-cycle', {
              bubbles: true,
              detail: { delta: heroArrow === 'ArrowRight' ? 1 : -1 },
            })
          );
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      const arrowKey = tvArrowKey(e);
      if ((isWebOS || isTvDoc()) && arrowKey) {
        const now = performance.now();
        if (e.repeat && now - lastTvArrowAt < TV_ARROW_REPEAT_MS) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        lastTvArrowAt = now;
      }

      let handled = false;

      const keyForSwitch =
        isBackButton && e.key !== 'Escape' && e.key !== 'Backspace'
          ? 'Escape'
          : arrowKey || tvActivateKey(e) || e.key;

      switch (keyForSwitch) {
        case 'ArrowLeft': {
          // Settings : gauche dans le contenu d'abord (grille, pastilles thème) ;
          // seulement s'il n'y a plus de voisin à gauche → menu latéral.
          const settingsContainer = document.querySelector(SETTINGS_CONTAINER_SELECTOR);
          const contentArea = document.querySelector('[data-tv-settings-content]');
          const nav = document.querySelector<HTMLElement>('[data-tv-settings-nav]');
          const active = document.activeElement as HTMLElement;
          if (settingsContainer && contentArea && nav && active && contentArea.contains(active) && !nav.contains(active)) {
            const movedInContent = navigate('left', contentArea as HTMLElement);
            if (movedInContent) {
              handled = true;
            } else {
              const navRect = nav.getBoundingClientRect();
              const navOffScreen = navRect.right < 0 || navRect.left > window.innerWidth;
              const focusNav = () => {
                const currentItem = nav.querySelector<HTMLElement>('[aria-current="page"]');
                const firstInNav = nav.querySelector<HTMLElement>('a[href], button, [data-focusable], [tabindex]:not([tabindex="-1"])');
                const toFocus = currentItem || firstInNav;
                if (toFocus) toFocus.focus();
              };
              if (navOffScreen) {
                document.dispatchEvent(new CustomEvent('open-settings-drawer'));
                requestAnimationFrame(() => requestAnimationFrame(focusNav));
              } else {
                focusNav();
              }
              handled = true;
            }
          }
          if (!handled) {
            const moved = navigate('left');
            handled = moved;
          }
          break;
        }
        case 'ArrowRight': {
          const settingsNav = document.querySelector<HTMLElement>('[data-tv-settings-nav]');
          const contentArea = document.querySelector<HTMLElement>('[data-tv-settings-content]');
          const activeRight = document.activeElement as HTMLElement;
          if (settingsNav && contentArea && activeRight && settingsNav.contains(activeRight)) {
            handled = navigate('right', contentArea);
            break;
          }
          handled = scheduleOrRunNavigate('right');
          break;
        }
        case 'ArrowUp':
          handled = scheduleOrRunNavigate('up');
          break;
        case 'ArrowDown':
          handled = scheduleOrRunNavigate('down');
          break;
        case 'Enter':
        case 'NumpadEnter':
        case 'OK':
        case 'Select':
        case ' ': {
          // Liens et boutons natifs s'activent tout seuls. Une carte (div) ne doit pas
          // déclencher un bouton interne masqué (pause au survol).
          const active = document.activeElement as HTMLElement;
          if (!active || active === document.body) break;
          const tag = active.tagName;
          if (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
            break;
          }
          const activatesSelf =
            active.getAttribute('role') === 'button' ||
            active.hasAttribute('data-focusable') ||
            active.hasAttribute('data-tv-list-primary');
          if (activatesSelf) {
            active.click();
            handled = true;
            break;
          }
          const clickable = active.querySelector<HTMLElement>(
            'a[href]:not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]):not([data-tv-nav-skip])'
          );
          if (clickable) {
            clickable.click();
            handled = true;
          }
          break;
        }
        case 'Escape':
        case 'Backspace':
          // Fermer modal si ouverte
          if (modal) {
            const closeBtn = modal.querySelector(TV_MODAL_CLOSE_SELECTOR) as HTMLElement;
            if (closeBtn) {
              closeBtn.click();
              handled = true;
            } else {
              // Si pas de bouton de fermeture trouvé, déclencher un événement personnalisé
              // que les composants peuvent écouter pour fermer la modal
              const closeEvent = new CustomEvent('tv-back-button', { 
                bubbles: true, 
                cancelable: true,
                detail: { modal }
              });
              modal.dispatchEvent(closeEvent);
              
              if (!closeEvent.defaultPrevented) {
                // Si l'événement n'a pas été géré, essayer de trouver un bouton X ou fermer
                const xBtn = modal.querySelector('button svg, button[class*="close"], button[class*="X"]')?.closest('button') as HTMLElement;
                if (xBtn) {
                  xBtn.click();
                  handled = true;
                } else {
                  // Dernier recours : essayer de trouver n'importe quel bouton dans le header de la modal
                  const modalHeader = modal.querySelector('div:first-child, header');
                  if (modalHeader) {
                    const headerBtn = modalHeader.querySelector('button') as HTMLElement;
                    if (headerBtn) {
                      headerBtn.click();
                      handled = true;
                    }
                  }
                }
              } else {
                handled = true;
              }
            }
          } else {
            // Vérifier si un sous-menu Settings peut gérer le retour (le plus profond contenant le focus)
            const handlers = Array.from(document.querySelectorAll('[data-tv-back-handler]')) as (HTMLElement & { _tvBack?: () => void })[];
            const active = document.activeElement;
            const containing = handlers.filter((el) => active && el.contains(active));
            const deepest = containing.length
              ? containing.reduce((a, b) => (a.contains(b) ? b : a))
              : null;
            if (deepest?._tvBack) {
              deepest._tvBack();
              handled = true;
            } else if (goBackInHistory()) {
              handled = true;
            }
          }
          if (handled) markTvBackHandled(e);
          break;
      }

      const activeAfter = document.activeElement as HTMLElement | null;
      const trapSettingsArrows =
        !!activeAfter &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
        !!activeAfter.closest?.(SETTINGS_CONTAINER_SELECTOR);

      if (handled || trapSettingsArrows) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    // Gestionnaire de focus pour effet visuel
    const handleFocusIn = (e: FocusEvent) => {
      // Sur mobile, le tap focus une carte : le scale/z-index recouvre les voisines et bloque le swipe.
      if (!isTvDoc() && isCoarsePointer()) return;
      const target = e.target as HTMLElement;
      applyFocusEffect(target);
    };

    const handleFocusOut = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      const delay = isWebOS ? 0 : 10;
      setTimeout(() => {
        const card = resolveFocusCard(target);
        const active = document.activeElement as HTMLElement | null;
        if (card && active && (card === active || card.contains(active))) return;
        if (target.closest('[data-browse-slot]')?.contains(active)) return;
        removeFocusEffect(target);
      }, delay);
    };

    /** Mobile : les styles injectés (scale 1.08) passent après global.css — il faut les désactiver ici. */
    const MOBILE_TOUCH_CSS = `
      @media (hover: none) and (pointer: coarse) {
        html:not([data-tv-platform="true"]) .tv-card-focused {
          transform: none !important;
          z-index: auto !important;
          outline: none !important;
          box-shadow: none !important;
          animation: none !important;
        }
        html:not([data-tv-platform="true"]) .grid:has(.tv-card-focused) [data-settings-card]:not(.tv-card-focused):not(:focus-within) {
          opacity: 1 !important;
        }
        html:not([data-tv-platform="true"]) .carousel-container {
          scroll-behavior: auto !important;
        }
      }
    `;

    /** TV : pas d’anim sur posters / carrousels (GPU). Loader, ds-enter et UI restent actifs. */
    const TV_PLATFORM_PERF_CSS = `
      html[data-tv-platform="true"] [data-carousel],
      html[data-tv-platform="true"] [data-carousel] *:not(.ds-loader-spin):not(.ds-progress-bar):not(.animate-spin),
      html[data-tv-platform="true"] .carousel-container,
      html[data-tv-platform="true"] .carousel-container *:not(.ds-loader-spin):not(.ds-progress-bar):not(.animate-spin) {
        animation: none !important;
        transition: none !important;
      }
      html[data-tv-platform="true"] [data-torrent-card],
      html[data-tv-platform="true"] .torrent-poster,
      html[data-tv-platform="true"] [data-settings-card],
      html[data-tv-platform="true"] [data-focusable-card] {
        transition: none !important;
        animation: none !important;
      }
      html[data-tv-platform="true"] .tv-card-focused {
        transform: none !important;
        box-shadow: none !important;
        animation: none !important;
      }
      html[data-tv-platform="true"] [data-torrent-card].tv-card-focused,
      html[data-tv-platform="true"] .torrent-poster.tv-card-focused,
      html[data-tv-platform="true"] [data-settings-card].tv-card-focused {
        animation: none !important;
        outline: 3px solid rgba(255, 255, 255, 0.75) !important;
        outline-offset: -3px !important;
        box-shadow: none !important;
      }
      /* Browse : anneau inset (outline clipé par overflow-x carousel) — après les resets box-shadow */
      html[data-tv-platform="true"] [data-browse-slot]:focus-within [data-torrent-card],
      html[data-tv-platform="true"] [data-browse-slot]:focus-within [data-focusable-card],
      html[data-tv-platform="true"] [data-browse-slot] [data-torrent-card].tv-card-focused,
      html[data-tv-platform="true"] [data-browse-tile][data-torrent-card].tv-card-focused,
      html[data-tv-platform="true"] [data-browse-slot] .tv-card-focused {
        outline: none !important;
        box-shadow: none !important;
        transform: none !important;
        animation: none !important;
      }
      html[data-tv-platform="true"] [data-torrent-card].tv-card-focused::after,
      html[data-tv-platform="true"] [data-focusable-card].tv-card-focused::after,
      html[data-tv-platform="true"] [data-browse-slot]:focus-within > [data-torrent-card]::after,
      html[data-tv-platform="true"] [data-browse-slot]:focus-within > [data-focusable-card]::after {
        content: '' !important;
        position: absolute !important;
        inset: 0 !important;
        border-radius: inherit !important;
        pointer-events: none !important;
        z-index: 8 !important;
        box-shadow: inset 0 0 0 4px #fff, inset 0 0 0 8px rgba(242, 84, 91, 0.95) !important;
      }
      html[data-tv-platform="true"] [data-torrent-card]:focus-visible,
      html[data-tv-platform="true"] [data-torrent-card]:focus-within,
      html[data-tv-platform="true"] .torrent-poster:focus-visible,
      html[data-tv-platform="true"] .torrent-poster:focus-within {
        animation: none !important;
        box-shadow: none !important;
      }
      html[data-tv-platform="true"] [data-browse-slot] [data-torrent-card]:focus-visible,
      html[data-tv-platform="true"] [data-browse-slot] [data-torrent-card]:focus-within,
      html[data-tv-platform="true"] [data-browse-slot] [data-focusable-card]:focus-visible,
      html[data-tv-platform="true"] [data-browse-slot] [data-focusable-card]:focus-within {
        box-shadow: inset 0 0 0 3px rgba(255, 255, 255, 0.92) !important;
      }
      html[data-tv-platform="true"] [data-carousel]:has(.tv-card-focused) [data-torrent-card]:not(.tv-card-focused),
      html[data-tv-platform="true"] [data-carousel]:has(.tv-card-focused) .torrent-poster:not(.tv-card-focused) {
        opacity: 1 !important;
      }
      html[data-tv-platform="true"] .grid:has(.tv-card-focused) [data-settings-card]:not(.tv-card-focused):not(:focus-within) {
        opacity: 1 !important;
      }
    `;

    // Styles CSS pour la navigation TV
    const style = document.createElement('style');
    style.id = 'tv-navigation-styles';
    style.textContent = `
      /* Marquer le body comme TV active — halo blanc (même norme que cartes) */
      body {
        --tv-focus-color: rgba(255, 255, 255, 0.75);
        --tv-focus-shadow: 0 4px 20px rgba(0, 0, 0, 0.45);
      }
      
      /* Style « Netflix » (desktop / mobile) — pas sur html[data-tv-platform] (mode perf ci-dessous) */
      html:not([data-tv-platform="true"]) [data-torrent-card],
      html:not([data-tv-platform="true"]) .torrent-poster,
      html:not([data-tv-platform="true"]) [data-settings-card],
      html:not([data-tv-platform="true"]) [data-focusable-card] {
        transition: transform 0.2s ease-out, box-shadow 0.2s ease-out, opacity 0.2s ease-out;
      }
      
      html:not([data-tv-platform="true"]) .tv-card-focused {
        transform: scale(1.08) !important;
        z-index: 10 !important;
        box-shadow: var(--tv-focus-shadow) !important;
      }

      /* Tuiles browse : pas de scale / anim (chevauchement) — le slot élargit en paysage. */
      html:not([data-tv-platform="true"]) [data-browse-tile].tv-card-focused,
      html:not([data-tv-platform="true"]) [data-browse-tile] .tv-card-focused,
      html:not([data-tv-platform="true"]) [data-browse-tile][data-torrent-card].tv-card-focused,
      html:not([data-tv-platform="true"]) [data-browse-tile] .torrent-poster.tv-card-focused,
      html:not([data-tv-platform="true"]) [data-browse-slot] .tv-card-focused,
      html:not([data-tv-platform="true"]) [data-browse-slot]:focus-within [data-torrent-card],
      html:not([data-tv-platform="true"]) [data-browse-slot]:focus-within [data-focusable-card] {
        transform: none !important;
        animation: none !important;
        z-index: 2 !important;
        overflow: hidden !important;
        outline: none !important;
        box-shadow: inset 0 0 0 3px rgba(255, 255, 255, 0.92) !important;
      }
      html[data-tv-platform="true"] [data-browse-tile].tv-card-focused,
      html[data-tv-platform="true"] [data-browse-tile] .tv-card-focused,
      html[data-tv-platform="true"] [data-browse-tile][data-torrent-card].tv-card-focused,
      html[data-tv-platform="true"] [data-browse-slot] .tv-card-focused,
      html[data-tv-platform="true"] [data-browse-slot]:focus-within [data-torrent-card],
      html[data-tv-platform="true"] [data-browse-slot]:focus-within [data-focusable-card] {
        transform: none !important;
        animation: none !important;
        z-index: 2 !important;
        overflow: hidden !important;
        outline: none !important;
        box-shadow: none !important;
      }
      html[data-tv-platform="true"] button:focus:not([data-torrent-card]):not([data-focusable-card]),
      html[data-tv-platform="true"] a:focus:not([data-torrent-card]):not([data-focusable-card]),
      html[data-tv-platform="true"] [data-focusable]:focus:not([data-torrent-card]):not([data-focusable-card]),
      html[data-tv-platform="true"] .tv-element-focused {
        outline: 3px solid #fff !important;
        outline-offset: -3px !important;
        box-shadow: inset 0 0 0 3px #fff, inset 0 0 0 7px rgba(242, 84, 91, 0.9) !important;
      }
      
      html:not([data-tv-platform="true"]) [data-torrent-card].tv-card-focused,
      html:not([data-tv-platform="true"]) .torrent-poster.tv-card-focused,
      html:not([data-tv-platform="true"]) [data-settings-card].tv-card-focused {
        box-shadow: unset !important;
        outline: 2px solid var(--tv-focus-color) !important;
        outline-offset: -2px !important;
        border-radius: 0.5rem !important;
      }
      html:not([data-tv-platform="true"]) [data-settings-card].tv-card-focused {
        border-radius: var(--ds-radius-lg) !important;
      }
      html:not([data-tv-platform="true"]) [data-torrent-card]:focus-visible,
      html:not([data-tv-platform="true"]) [data-torrent-card]:focus-within,
      html:not([data-tv-platform="true"]) .torrent-poster:focus-visible,
      html:not([data-tv-platform="true"]) .torrent-poster:focus-within {
        outline: 2px solid var(--tv-focus-color) !important;
        outline-offset: -2px !important;
        border-radius: 0.5rem !important;
      }
      
      html:not([data-tv-platform="true"]) [data-carousel]:has(.tv-card-focused) [data-torrent-card]:not(.tv-card-focused),
      html:not([data-tv-platform="true"]) [data-carousel]:has(.tv-card-focused) .torrent-poster:not(.tv-card-focused),
      html:not([data-tv-platform="true"]) .grid:has(.tv-card-focused) [data-settings-card]:not(.tv-card-focused):not(:focus-within) {
        opacity: 0.7;
      }
      /* Browse : jamais d’assombrissement / blanchiment de la rangée */
      html:not([data-tv-platform="true"]) [data-carousel]:has([data-browse-slot]) [data-torrent-card],
      html:not([data-tv-platform="true"]) [data-carousel]:has([data-browse-slot]) .torrent-poster,
      html:not([data-tv-platform="true"]) [data-carousel]:has([data-browse-tile]) [data-torrent-card] {
        opacity: 1 !important;
        filter: none !important;
      }
      
      html:not([data-tv-platform="true"]) .tv-element-focused,
      html:not([data-tv-platform="true"]) a:focus-visible,
      html:not([data-tv-platform="true"]) button:focus-visible,
      html:not([data-tv-platform="true"]) input:focus-visible,
      html:not([data-tv-platform="true"]) select:focus-visible,
      html:not([data-tv-platform="true"]) textarea:focus-visible,
      html:not([data-tv-platform="true"]) [tabindex]:focus-visible {
        outline: 2px solid var(--tv-focus-color) !important;
        outline-offset: -2px !important;
      }
      
      html:not([data-tv-platform="true"]) .tv-card-focused a:focus-visible,
      html:not([data-tv-platform="true"]) .tv-card-focused button:focus-visible,
      html:not([data-tv-platform="true"]) [data-torrent-card] a:focus-visible,
      html:not([data-tv-platform="true"]) [data-torrent-card] button:focus-visible,
      html:not([data-tv-platform="true"]) .torrent-poster a:focus-visible,
      html:not([data-tv-platform="true"]) .torrent-poster button:focus-visible {
        outline: none !important;
        box-shadow: none !important;
        animation: none !important;
      }
      
      html:not([data-tv-platform="true"]) a,
      html:not([data-tv-platform="true"]) button,
      html:not([data-tv-platform="true"]) input,
      html:not([data-tv-platform="true"]) select,
      html:not([data-tv-platform="true"]) textarea,
      html:not([data-tv-platform="true"]) [tabindex],
      html:not([data-tv-platform="true"]) [data-focusable] {
        transition: outline 0.15s ease-out, outline-offset 0.15s ease-out;
      }

      /* webOS : posters sans scale/transition coûteuse ; le loader et l’UI restent animés */
      html[data-webos="true"] [data-torrent-card],
      html[data-webos="true"] .torrent-poster,
      html[data-webos="true"] [data-settings-card],
      html[data-webos="true"] [data-focusable-card] {
        transition: none !important;
      }
      html[data-webos="true"] .tv-card-focused {
        transform: scale(1.02) !important;
      }
      html[data-webos="true"] [data-browse-tile].tv-card-focused,
      html[data-webos="true"] [data-browse-tile] .tv-card-focused,
      html[data-webos="true"] [data-browse-slot] .tv-card-focused,
      html[data-webos="true"] [data-browse-slot]:focus-within [data-torrent-card],
      html[data-webos="true"] [data-browse-slot]:focus-within [data-focusable-card] {
        transform: none !important;
        animation: none !important;
        outline: none !important;
        box-shadow: inset 0 0 0 3px rgba(255, 255, 255, 0.92) !important;
      }
      html[data-webos="true"] [data-torrent-card].tv-card-focused,
      html[data-webos="true"] .torrent-poster.tv-card-focused,
      html[data-webos="true"] [data-settings-card].tv-card-focused {
        animation: none !important;
      }
    ` + TV_PLATFORM_PERF_CSS + MOBILE_TOUCH_CSS;

    // Version sans :has() pour les navigateurs plus anciens
    if (!CSS.supports('selector(:has(*))')) {
      style.textContent = `
        body {
          --tv-focus-color: rgba(255, 255, 255, 0.75);
          --tv-focus-shadow: 0 4px 20px rgba(0, 0, 0, 0.45);
        }
        
        html:not([data-tv-platform="true"]) [data-torrent-card],
        html:not([data-tv-platform="true"]) .torrent-poster,
        html:not([data-tv-platform="true"]) [data-settings-card],
        html:not([data-tv-platform="true"]) [data-focusable-card] {
          transition: transform 0.2s ease-out, box-shadow 0.2s ease-out, opacity 0.2s ease-out;
        }
        
        html:not([data-tv-platform="true"]) .tv-card-focused {
          transform: scale(1.08) !important;
          z-index: 10 !important;
          box-shadow: var(--tv-focus-shadow) !important;
        }

        html:not([data-tv-platform="true"]) [data-browse-tile].tv-card-focused,
        html:not([data-tv-platform="true"]) [data-browse-tile] .tv-card-focused,
        html:not([data-tv-platform="true"]) [data-browse-tile][data-torrent-card].tv-card-focused,
        html:not([data-tv-platform="true"]) [data-browse-slot] .tv-card-focused {
          transform: none !important;
          animation: none !important;
          z-index: 2 !important;
          box-shadow: none !important;
          overflow: hidden !important;
        }
        
        html:not([data-tv-platform="true"]) [data-torrent-card].tv-card-focused,
        html:not([data-tv-platform="true"]) .torrent-poster.tv-card-focused,
        html:not([data-tv-platform="true"]) [data-settings-card].tv-card-focused {
          box-shadow: unset !important;
          outline: 2px solid rgba(255, 255, 255, 0.85) !important;
          outline-offset: -2px !important;
          border-radius: 0.5rem !important;
        }
        html:not([data-tv-platform="true"]) [data-settings-card].tv-card-focused {
          border-radius: var(--ds-radius-lg) !important;
        }
        
        html:not([data-tv-platform="true"]) .tv-element-focused,
        html:not([data-tv-platform="true"]) a:focus-visible,
        html:not([data-tv-platform="true"]) button:focus-visible,
        html:not([data-tv-platform="true"]) input:focus-visible,
        html:not([data-tv-platform="true"]) select:focus-visible,
        html:not([data-tv-platform="true"]) textarea:focus-visible,
        html:not([data-tv-platform="true"]) [tabindex]:focus-visible {
          outline: 2px solid var(--tv-focus-color) !important;
          outline-offset: -2px !important;
        }
        
        html:not([data-tv-platform="true"]) .tv-card-focused a:focus-visible,
        html:not([data-tv-platform="true"]) .tv-card-focused button:focus-visible {
          outline: none !important;
          box-shadow: none !important;
          animation: none !important;
        }
        
        html:not([data-tv-platform="true"]) a,
        html:not([data-tv-platform="true"]) button,
        html:not([data-tv-platform="true"]) input,
        html:not([data-tv-platform="true"]) select,
        html:not([data-tv-platform="true"]) textarea,
        html:not([data-tv-platform="true"]) [tabindex],
        html:not([data-tv-platform="true"]) [data-focusable] {
          transition: outline 0.15s ease-out, outline-offset 0.15s ease-out;
        }

        html[data-webos="true"] [data-torrent-card],
        html[data-webos="true"] .torrent-poster,
        html[data-webos="true"] [data-settings-card],
        html[data-webos="true"] [data-focusable-card] {
          transition: none !important;
        }
        html[data-webos="true"] .tv-card-focused {
          transform: scale(1.02) !important;
        }
        html[data-webos="true"] [data-torrent-card].tv-card-focused,
        html[data-webos="true"] .torrent-poster.tv-card-focused,
        html[data-webos="true"] [data-settings-card].tv-card-focused {
          animation: none !important;
        }
        html[data-tv-player-open] [data-tv-site-header] {
          visibility: hidden !important;
          pointer-events: none !important;
          opacity: 0 !important;
        }
      ` + TV_PLATFORM_PERF_CSS + MOBILE_TOUCH_CSS;
    }

    if (!document.getElementById('tv-navigation-styles')) {
      document.head.appendChild(style);
    }

    // Gestionnaire pour le bouton retour webOS (peut être envoyé via différents événements)
    const handleWebOSBack = (e: Event) => {
      if (isPopcornnPlayerOpen()) return;
      if (isRemoteFocusTrapActive()) return; // Retour déjà consommé par la carte (même appui)
      const event = e as KeyboardEvent | CustomEvent;
      // Si c'est un KeyboardEvent Backspace et que le focus est dans un champ de saisie, ne pas faire retour
      if (event instanceof KeyboardEvent && (event.key === 'Backspace' || event.keyCode === 8)) {
        const active = document.activeElement as HTMLElement | null;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
          return;
        }
        const tvKeyboard = active?.closest?.('[data-tv-keyboard]') as HTMLElement | null;
        if (tvKeyboard) {
          const backspaceBtn = tvKeyboard.querySelector<HTMLButtonElement>('[data-tv-keyboard-backspace]');
          if (backspaceBtn && !backspaceBtn.disabled) {
            backspaceBtn.click();
            e.preventDefault();
            e.stopPropagation();
            return;
          }
        }
      }
      // webOS peut envoyer un événement personnalisé ou un KeyboardEvent
      if (event.type === 'webosback' || (event instanceof KeyboardEvent && isTvBackKey(event))) {
        // Déjà traité par handleKeyDown (même appui) ou doublon webosback/keydown.
        if (tvBackAlreadyHandled(e)) {
          e.preventDefault();
          return;
        }
        const modal = document.querySelector('[role="dialog"]:not([aria-hidden="true"])');
        if (modal) {
          const closeEvent = new CustomEvent('tv-back-button', { 
            bubbles: true, 
            cancelable: true,
            detail: { modal }
          });
          modal.dispatchEvent(closeEvent);
          if (!closeEvent.defaultPrevented) {
            // Si pas géré, essayer de fermer via le bouton de fermeture
            const closeBtn = modal.querySelector(TV_MODAL_CLOSE_SELECTOR) as HTMLElement;
            if (closeBtn) {
              closeBtn.click();
            }
          }
          markTvBackHandled(e);
          e.preventDefault();
          e.stopPropagation();
        } else {
          // Même logique que Escape/Backspace : priorité aux handlers data-tv-back-handler (ex. MediaDetail)
          const handlers = Array.from(document.querySelectorAll('[data-tv-back-handler]')) as (HTMLElement & { _tvBack?: () => void })[];
          const active = document.activeElement;
          const containing = handlers.filter((el) => active && el.contains(active));
          const deepest = containing.length
            ? containing.reduce((a, b) => (a.contains(b) ? b : a))
            : null;
          if (deepest?._tvBack) {
            deepest._tvBack();
            markTvBackHandled(e);
            e.preventDefault();
            e.stopPropagation();
          } else if (goBackInHistory()) {
            markTvBackHandled(e);
            e.preventDefault();
            e.stopPropagation();
          }
        }
      }
    };

    // Invalider le cache carrousel quand le DOM du dashboard change (sync, infinite scroll, etc.)
    const mainForCarouselObserver = document.querySelector('main.app-main');
    const carouselDomObserver =
      mainForCarouselObserver &&
      new MutationObserver((mutations) => {
        for (const m of mutations) {
          invalidateCarouselCachesForNode(m.target);
          m.addedNodes.forEach((n) => invalidateCarouselCachesForNode(n));
          m.removedNodes.forEach((n) => invalidateCarouselCachesForNode(n));
        }
      });
    if (carouselDomObserver && mainForCarouselObserver) {
      carouselDomObserver.observe(mainForCarouselObserver, { childList: true, subtree: true });
    }

    // Ajouter les event listeners
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keydown', handleWebOSBack, true);
    // Écouter les événements webOS spécifiques si disponibles
    if (typeof window !== 'undefined' && (window as any).webOS) {
      document.addEventListener('webosback', handleWebOSBack);
    }
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);

    // Page Settings : après navigation (ou chargement), focus sur la première carte avec délai 1 s (l'utilisateur peut parcourir le menu)
    const SETTINGS_FOCUS_DELAY_MS = 1000;
    let settingsFocusTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const maybeFocusSettingsContent = () => {
      if (typeof window === 'undefined') return;
      // Mobile : ne pas voler le focus (scale + scrollIntoView bloquent le swipe et le scroll).
      if (!isTvDoc()) return;
      const pathname = window.location.pathname.replace(/\/$/, '') || '/';
      if (!pathname.startsWith('/settings')) return;
      if (settingsFocusTimeoutId) {
        clearTimeout(settingsFocusTimeoutId);
        settingsFocusTimeoutId = null;
      }
      const run = () => {
        const first = getInitialFocusElement();
        if (first) focusElement(first);
      };
      settingsFocusTimeoutId = setTimeout(() => {
        settingsFocusTimeoutId = null;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            run();
            // Nouveau contenu possiblement rendu en différé (LazyCategoryPanel) : réessayer une fois
            setTimeout(run, 120);
          });
        });
      }, SETTINGS_FOCUS_DELAY_MS);
    };
    maybeFocusSettingsContent();
    window.addEventListener('popstate', maybeFocusSettingsContent);
    document.addEventListener('astro:page-load', maybeFocusSettingsContent);

    // Fiche média : focus Lire / Télécharger (pas Retour). Les séries gèrent le carrousel d’épisodes elles-mêmes.
    const maybeFocusMediaDetailPrimary = () => {
      if (typeof window === 'undefined') return;
      if (!isTvDoc()) return;
      if (window.location.pathname !== '/torrents' && window.location.pathname !== '/media') return;
      const params = new URLSearchParams(window.location.search);
      if (!params.get('slug') && !params.get('tmdbId')) return;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (document.querySelector('[data-episode-card]')) return;
          const primary =
            document.querySelector<HTMLElement>('[data-media-detail-primary-action]') ||
            document.querySelector<HTMLElement>('[data-media-detail-action="play"]') ||
            document.querySelector<HTMLElement>('[data-media-detail-action="download"]');
          if (primary) focusElement(primary);
        });
      });
    };
    const tMediaDetail = setTimeout(maybeFocusMediaDetailPrimary, 200);
    window.addEventListener('popstate', maybeFocusMediaDetailPrimary);
    document.addEventListener('astro:page-load', maybeFocusMediaDetailPrimary);

    const onBrowseCardActivate = (e: Event) => {
      if (!isTvDoc()) return;
      const el = (e.target as HTMLElement | null)?.closest?.('[data-tv-item-key]') as HTMLElement | null;
      if (el) saveTvBrowseRestoreFromElement(el);
    };
    document.addEventListener('click', onBrowseCardActivate, true);

    let browseRestoreTimeouts: ReturnType<typeof setTimeout>[] = [];
    const tryRestoreBrowseFocus = (): boolean => {
      if (!isTvDoc() || !isTvBrowsePath()) return false;
      const restore = peekTvBrowseRestore();
      if (!restore) return false;
      window.scrollTo(0, restore.scrollY);
      const card = findTvBrowseRestoreCard(restore.itemKey);
      if (!card) return false;
      const focusable = card.matches(FOCUSABLE_SELECTOR)
        ? card
        : card.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (!focusable) return false;
      focusElement(focusable);
      clearTvBrowseRestore();
      return true;
    };
    const scheduleBrowseRestore = () => {
      browseRestoreTimeouts.forEach(clearTimeout);
      browseRestoreTimeouts = [];
      if (!isTvDoc() || !isTvBrowsePath() || !peekTvBrowseRestore()) return;
      let attempts = 0;
      const tick = () => {
        if (tryRestoreBrowseFocus()) return;
        attempts += 1;
        if (attempts >= 30) {
          clearTvBrowseRestore();
          const first = getInitialFocusElement();
          if (first) focusElement(first);
          return;
        }
        browseRestoreTimeouts.push(setTimeout(tick, 120));
      };
      browseRestoreTimeouts.push(
        setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(tick)), 50)
      );
    };
    scheduleBrowseRestore();
    document.addEventListener('astro:page-load', scheduleBrowseRestore);

    return () => {
      if (settingsFocusTimeoutId) clearTimeout(settingsFocusTimeoutId);
      clearTimeout(tMediaDetail);
      browseRestoreTimeouts.forEach(clearTimeout);
      document.removeEventListener('click', onBrowseCardActivate, true);
      document.removeEventListener('astro:page-load', scheduleBrowseRestore);
      window.removeEventListener('popstate', maybeFocusMediaDetailPrimary);
      document.removeEventListener('astro:page-load', maybeFocusMediaDetailPrimary);
      window.removeEventListener('popstate', maybeFocusSettingsContent);
      document.removeEventListener('astro:page-load', maybeFocusSettingsContent);
      if (carouselDomObserver) carouselDomObserver.disconnect();
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keydown', handleWebOSBack, true);
      if (typeof window !== 'undefined' && (window as any).webOS) {
        document.removeEventListener('webosback', handleWebOSBack);
      }
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      
      const existingStyle = document.getElementById('tv-navigation-styles');
      if (existingStyle) {
        existingStyle.remove();
      }
    };
  }, []);

  return null;
}
