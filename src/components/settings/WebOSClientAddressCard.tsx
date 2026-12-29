import { useEffect, useState } from 'preact/hooks';
import { Tv } from 'lucide-preact';
import { useI18n } from '../../lib/i18n/useI18n';
import { isWebOSLiteRuntime, returnToWebOSLauncher, stampWebOSLauncherSession } from '../../lib/webos/relaunch-launcher';
import { POPCORNN_CLIENT_ORIGIN } from '../../lib/domains';

export default function WebOSClientAddressCard() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    stampWebOSLauncherSession();
    setVisible(isWebOSLiteRuntime());
  }, []);

  if (!visible) return null;

  const onChange = () => {
    const ok = returnToWebOSLauncher();
    if (!ok) setMessage(t('serverSettings.webosClientAddress.unavailable'));
  };

  return (
    <div class="sc-frame">
      <div class="sc-frame-body">
        <div className="flex items-center gap-2 mb-3">
          <Tv className="w-5 h-5 text-[var(--ds-accent-violet)]" />
          <h3 className="ds-title-section text-[var(--ds-text-primary)]">{t('serverSettings.webosClientAddress.title')}</h3>
        </div>
        <p className="text-sm text-[var(--ds-text-secondary)] mb-4">
          {t('serverSettings.webosClientAddress.description', { url: POPCORNN_CLIENT_ORIGIN })}
        </p>
        <button
          type="button"
          onClick={onChange}
          data-tv-focusable
          className="min-h-[48px] px-6 py-3 rounded-[var(--ds-radius-sm)] font-semibold bg-[var(--ds-accent-violet)] text-[var(--ds-text-on-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent-violet)]"
        >
          {t('serverSettings.webosClientAddress.action')}
        </button>
        {message && (
          <p className="mt-3 text-sm text-[var(--ds-text-secondary)]" role="status">
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
