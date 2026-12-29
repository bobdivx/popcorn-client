import { useEffect, useState } from 'preact/hooks';
import { Tv } from 'lucide-preact';
import { useI18n } from '../../lib/i18n/useI18n';
import {
  handoffClientAddressToLauncher,
  isWebOSLiteRuntime,
  stampWebOSLauncherSession,
} from '../../lib/webos/relaunch-launcher';
import { parseClientAddress } from '../../lib/webos/client-address';
import { POPCORNN_CLIENT_ORIGIN } from '../../lib/domains';

export default function WebOSClientAddressCard() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(POPCORNN_CLIENT_ORIGIN);
  const [message, setMessage] = useState('');

  useEffect(() => {
    stampWebOSLauncherSession();
    setVisible(isWebOSLiteRuntime());
    if (typeof window !== 'undefined') {
      setValue(window.location.origin || POPCORNN_CLIENT_ORIGIN);
    }
  }, []);

  if (!visible) return null;

  const onSave = () => {
    const parsed = parseClientAddress(value);
    if (!parsed.ok) {
      setMessage(parsed.error);
      return;
    }
    void handoffClientAddressToLauncher(parsed.url).then((ok) => {
      if (!ok) setMessage(t('serverSettings.webosClientAddress.unavailable'));
    });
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
        <label className="block text-sm font-medium text-[var(--ds-text-secondary)] mb-2">
          {t('serverSettings.webosClientAddress.field')}
        </label>
        <input
          type="text"
          value={value}
          onInput={(e) => {
            setValue((e.target as HTMLInputElement).value);
            setMessage('');
          }}
          placeholder={t('serverSettings.webosClientAddress.placeholder')}
          data-tv-focusable
          className="w-full min-h-[48px] px-4 py-3 mb-4 bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-[var(--ds-radius-sm)] text-[var(--ds-text-primary)]"
        />
        <button
          type="button"
          onClick={onSave}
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
