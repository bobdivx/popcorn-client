import { useEffect, useState } from 'preact/hooks';
import { exitDemoMode, isDemoMode } from '../../lib/backend-config';
import { useI18n } from '../../lib/i18n/useI18n';

/**
 * Barre fixe en bas sur mobile. Le bouton « Démo » de la navbar poussait
 * le menu hors de l'écran (overflow-x caché) : plus aucun moyen de sortir.
 */
export default function DemoExitBar() {
  const { t } = useI18n();
  const [active, setActive] = useState(false);

  useEffect(() => {
    const on = isDemoMode();
    setActive(on);
    const root = document.documentElement;
    const mobile = window.matchMedia('(max-width: 1279px)').matches;
    if (on && mobile) root.setAttribute('data-demo-exit-bar-visible', '1');
    else root.removeAttribute('data-demo-exit-bar-visible');
    return () => root.removeAttribute('data-demo-exit-bar-visible');
  }, []);

  if (!active) return null;

  return (
    <div
      data-demo-exit-bar
      className="xl:hidden fixed inset-x-0 bottom-0 z-[10001] px-3 pt-2 border-t border-[rgba(242,84,91,0.4)] bg-black/85 backdrop-blur-md"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
    >
      <button
        type="button"
        onClick={() => exitDemoMode()}
        className="w-full min-h-12 rounded-xl bg-[#f2545b] hover:bg-[#e03a42] text-white font-semibold text-base"
        data-focusable
        tabIndex={0}
      >
        {t('demo.exitDemo')}
      </button>
    </div>
  );
}
