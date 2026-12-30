import { useEffect, useState } from 'preact/hooks';
import { shouldShowHostedDemoEntryNow } from '../../lib/demo-entry';
import { useI18n } from '../../lib/i18n/useI18n';

/**
 * Bouton d'entrée du mode démo, visible sur le client hébergé.
 * Lien réel `/demo` : utilisable à la télécommande (data-focusable) sans compte.
 */
export default function HostedDemoEntry({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(shouldShowHostedDemoEntryNow());
  }, []);

  if (!visible) return null;

  return (
    <div className={`hosted-demo-entry ${className}`.trim()} data-hosted-demo-entry>
      <a
        href="/demo"
        className="hosted-demo-entry__btn"
        data-focusable
        tabIndex={0}
      >
        {t('demo.tryDemo')}
      </a>
      <p className="hosted-demo-entry__hint">{t('demo.tryDemoHint')}</p>
    </div>
  );
}
