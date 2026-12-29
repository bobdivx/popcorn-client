import { useEffect, useState } from 'preact/hooks';
import { Check, Copy, Download, Globe, Loader2, Tv } from 'lucide-preact';
import { serverApi } from '../../lib/client/server-api';
import { useI18n } from '../../lib/i18n/useI18n';
import { SettingsCard } from './SettingsCard';
import { APP_DOWNLOAD_LINKS } from '../../lib/app-download-links';
import {
  normalizeWebosDeployTarget,
  readStoredWebosDeployTarget,
  storeWebosDeployTarget,
} from '../../lib/webos/deploy-target';

const fieldClass =
  'w-full min-h-[48px] px-3 rounded-xl bg-[var(--ds-surface-elevated)] text-[var(--ds-text-primary)] border border-[var(--ds-border)] font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent-violet)]';
const btnPrimary =
  'inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl font-medium bg-[var(--ds-accent-violet)] text-[var(--ds-text-on-accent)] disabled:opacity-50';
const btnGhost =
  'inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl font-medium bg-[var(--ds-surface-elevated)] text-[var(--ds-text-primary)] border border-[var(--ds-border)] disabled:opacity-50';

export default function WebOSDeploymentPanel() {
  const { t } = useI18n();
  const [clientUrl, setClientUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const [device, setDevice] = useState('lgtv');
  const [deviceIp, setDeviceIp] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [installing, setInstalling] = useState(false);
  const [relaunching, setRelaunching] = useState(false);
  /** Paquet choisi : relancer cible l'app correspondante (lite ou native). */
  const [pkg, setPkg] = useState<'simple' | 'native'>('simple');
  const [installingPkg, setInstallingPkg] = useState<'simple' | 'native' | null>(null);
  const [status, setStatus] = useState<'idle' | 'ok' | 'err'>('idle');
  const [message, setMessage] = useState('');
  const [logs, setLogs] = useState('');
  const [showLogs, setShowLogs] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setClientUrl(window.location.origin);
      const stored = readStoredWebosDeployTarget();
      if (stored) {
        if (stored.device) setDevice(stored.device);
        if (stored.ip) setDeviceIp(stored.ip);
      }
    }
  }, []);

  const applyNormalizedFields = () => {
    const normalized = normalizeWebosDeployTarget({ device, ip: deviceIp, passphrase });
    if (normalized.device !== device) setDevice(normalized.device);
    if (normalized.ip && normalized.ip !== deviceIp) setDeviceIp(normalized.ip);
    if (normalized.passphrase !== passphrase) setPassphrase(normalized.passphrase);
    return normalized;
  };

  const copyClientUrl = async () => {
    const url = clientUrl || (typeof window !== 'undefined' ? window.location.origin : '');
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        /* ignore */
      }
    }
  };

  const runInstall = async (choice: 'simple' | 'native' = 'simple') => {
    const target = applyNormalizedFields();
    if (!target.ipValid) {
      setStatus('err');
      setMessage(t('settingsPages.webosDeployment.ipRequired'));
      return;
    }
    if (!target.deviceValid) {
      setStatus('err');
      setMessage(t('settingsPages.webosDeployment.deviceInvalid'));
      return;
    }
    const name = target.device;
    const ip = target.ip;

    setPkg(choice);
    setInstallingPkg(choice);
    setInstalling(true);
    setStatus('idle');
    setMessage('');
    setLogs('');
    try {
      const res = await serverApi.installWebOSSimple({
        device: name,
        ip,
        passphrase: target.passphrase || undefined,
        package: choice,
      });
      const payload = res.data;
      const combined =
        [payload?.logs, payload?.stderr].filter(Boolean).join('\n---\n') ||
        res.message ||
        res.error ||
        '';
      setLogs(combined);
      if (res.success && payload?.success) {
        storeWebosDeployTarget(name, ip);
        setStatus('ok');
        setMessage(
          payload.ipk_path
            ? `${payload.message}\n${payload.ipk_path}`
            : payload.message || t('settingsPages.webosDeployment.installOk')
        );
      } else {
        setStatus('err');
        setMessage(payload?.message || res.error || res.message || t('common.error'));
      }
    } catch (e) {
      setStatus('err');
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setInstalling(false);
      setInstallingPkg(null);
    }
  };

  const runRelaunch = async () => {
    const target = applyNormalizedFields();
    if (!target.deviceValid) {
      setStatus('err');
      setMessage(t('settingsPages.webosDeployment.deviceInvalid'));
      return;
    }
    setRelaunching(true);
    setStatus('idle');
    setMessage('');
    setLogs('');
    try {
      storeWebosDeployTarget(target.device, target.ip || deviceIp);
      const res = await serverApi.relaunchWebOSApp(target.device, pkg);
      const payload = res.data;
      setLogs(payload?.logs || '');
      if (res.success && payload?.success) {
        setStatus('ok');
        setMessage(payload.message || t('settingsPages.webosDeployment.relaunchOk'));
      } else {
        setStatus('err');
        setMessage(res.error || res.message || t('common.error'));
      }
    } catch (e) {
      setStatus('err');
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setRelaunching(false);
    }
  };

  const busy = installing || relaunching;

  return (
    <div class="space-y-6">
      <SettingsCard
        icon={Globe}
        title={t('settingsPages.webosDeployment.noInstallTitle')}
        description={t('settingsPages.webosDeployment.noInstallIntro')}
      >
        <ol class="list-decimal list-inside space-y-2 text-sm text-[var(--ds-text-secondary)] mb-6 pl-1">
          <li>{t('settingsPages.webosDeployment.noInstallStep1')}</li>
          <li>{t('settingsPages.webosDeployment.noInstallStep2')}</li>
          <li>{t('settingsPages.webosDeployment.noInstallStep3')}</li>
        </ol>

        <label class="block w-full">
          <span class="block text-sm font-medium text-[var(--ds-text-primary)] mb-2">
            {t('settingsPages.webosDeployment.clientUrlLabel')}
          </span>
          <div class="flex flex-col sm:flex-row gap-2 sm:items-stretch max-w-3xl">
            <input
              type="text"
              readOnly
              class={fieldClass + ' flex-1'}
              value={clientUrl}
              aria-readonly
              data-tv-focusable
            />
            <button
              type="button"
              class={btnPrimary + ' sm:shrink-0'}
              onClick={copyClientUrl}
              data-tv-focusable
            >
              {copied ? <Check class="h-5 w-5" /> : <Copy class="h-5 w-5" />}
              {copied ? t('settingsPages.webosDeployment.copied') : t('settingsPages.webosDeployment.copyLink')}
            </button>
          </div>
        </label>
      </SettingsCard>

      <SettingsCard
        icon={Download}
        title="Télécharger l'application webOS"
        description="Dernières versions publiées (liens toujours à jour). Installez-les avec ares-install / Developer Mode, ou directement depuis le formulaire ci-dessous."
      >
        <div class="flex flex-col sm:flex-row flex-wrap gap-3">
          <a
            class={btnPrimary}
            href={APP_DOWNLOAD_LINKS.webosNative}
            target="_blank"
            rel="noopener noreferrer"
            data-tv-focusable
            title="com.popcorn.client.webos.native — UI embarquée (beta)"
          >
            <Download class="h-5 w-5" />
            IPK native (beta)
          </a>
          <a
            class={btnGhost}
            href={APP_DOWNLOAD_LINKS.webosLite}
            target="_blank"
            rel="noopener noreferrer"
            data-tv-focusable
            title="com.popcorn.client.webos — lanceur qui ouvre client-popcornn.jeser.app"
          >
            <Download class="h-5 w-5" />
            IPK lite
          </a>
          <a
            class={btnGhost}
            href={APP_DOWNLOAD_LINKS.page}
            target="_blank"
            rel="noopener noreferrer"
            data-tv-focusable
          >
            Toutes les plateformes
          </a>
        </div>
        <p class="text-xs text-[var(--ds-text-tertiary)] mt-3 font-mono break-all">
          ares-install -d &lt;tv&gt; com.popcorn.client.webos.native_&lt;version&gt;_all.ipk
        </p>
      </SettingsCard>

      <SettingsCard
        icon={Tv}
        title={t('settingsPages.webosDeployment.adminTitle')}
        description={t('settingsPages.webosDeployment.adminIntro')}
      >
        <p class="text-sm text-[var(--ds-text-secondary)] mb-3">{t('settingsPages.webosDeployment.lead')}</p>
        <p class="text-xs text-[var(--ds-text-tertiary)] mb-4">{t('settingsPages.webosDeployment.prereq')}</p>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl mb-4">
          <label class="block w-full">
            <span class="block text-sm font-medium text-[var(--ds-text-primary)] mb-2">
              {t('settingsPages.webosDeployment.deviceLabel')}
            </span>
            <input
              type="text"
              class={fieldClass}
              value={device}
              onInput={(e) => setDevice((e.target as HTMLInputElement).value)}
              onBlur={() => applyNormalizedFields()}
              disabled={busy}
              placeholder={t('settingsPages.webosDeployment.devicePlaceholder')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-tv-focusable
            />
            <span class="block text-xs text-[var(--ds-text-tertiary)] mt-1.5">
              {t('settingsPages.webosDeployment.deviceHelp')}
            </span>
          </label>

          <label class="block w-full">
            <span class="block text-sm font-medium text-[var(--ds-text-primary)] mb-2">
              {t('settingsPages.webosDeployment.ipLabel')}
            </span>
            <input
              type="text"
              class={fieldClass}
              value={deviceIp}
              onInput={(e) => setDeviceIp((e.target as HTMLInputElement).value)}
              onBlur={() => applyNormalizedFields()}
              disabled={busy}
              placeholder={t('settingsPages.webosDeployment.ipPlaceholder')}
              inputMode="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-tv-focusable
            />
            <span class="block text-xs text-[var(--ds-text-tertiary)] mt-1.5">
              {t('settingsPages.webosDeployment.ipHelp')}
            </span>
          </label>

          <label class="block w-full sm:col-span-2">
            <span class="block text-sm font-medium text-[var(--ds-text-primary)] mb-2">
              {t('settingsPages.webosDeployment.passphraseLabel')}
            </span>
            <input
              type="text"
              class={fieldClass + ' max-w-md'}
              value={passphrase}
              onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
              disabled={busy}
              placeholder={t('settingsPages.webosDeployment.passphrasePlaceholder')}
              autoComplete="off"
              data-tv-focusable
            />
            <span class="block text-xs text-[var(--ds-text-tertiary)] mt-1.5">
              {t('settingsPages.webosDeployment.passphraseHelp')}
            </span>
          </label>
        </div>

        <div class="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            class={btnPrimary}
            disabled={busy}
            onClick={() => runInstall('simple')}
            data-tv-focusable
          >
            {installingPkg === 'simple' ? <Loader2 class="h-5 w-5 animate-spin" /> : null}
            {installingPkg === 'simple'
              ? t('settingsPages.webosDeployment.installing')
              : t('settingsPages.webosDeployment.installSimple')}
          </button>
          <button
            type="button"
            class={btnPrimary}
            disabled={busy}
            onClick={() => runInstall('native')}
            data-tv-focusable
            title="com.popcorn.client.webos.native — UI embarquée (beta), n'écrase pas l'app simple"
          >
            {installingPkg === 'native' ? <Loader2 class="h-5 w-5 animate-spin" /> : null}
            {installingPkg === 'native' ? t('settingsPages.webosDeployment.installing') : 'Installer (native)'}
          </button>
          <button
            type="button"
            class={btnGhost}
            disabled={busy}
            onClick={runRelaunch}
            data-tv-focusable
          >
            {relaunching ? <Loader2 class="h-5 w-5 animate-spin" /> : null}
            {t('settingsPages.webosDeployment.relaunch')}
            {pkg === 'native' ? ' (native)' : ''}
          </button>
          <select
            class={fieldClass + ' sm:w-auto'}
            value={pkg}
            disabled={busy}
            onChange={(e) => setPkg((e.target as HTMLSelectElement).value === 'native' ? 'native' : 'simple')}
            aria-label="Application ciblée par Relancer"
            data-tv-focusable
          >
            <option value="simple">com.popcorn.client.webos (simple)</option>
            <option value="native">com.popcorn.client.webos.native (native)</option>
          </select>
        </div>

        {status !== 'idle' && (
          <div
            role="status"
            class={`mt-4 rounded-xl px-4 py-3 text-sm whitespace-pre-wrap ${
              status === 'ok'
                ? 'bg-[#dcfce7] text-[#14532d]'
                : 'bg-[#fee2e2] text-[#991b1b]'
            }`}
          >
            {message}
          </div>
        )}

        {logs && (
          <div class="mt-4">
            <button
              type="button"
              class="text-sm font-medium text-[var(--ds-accent-violet)] hover:underline"
              onClick={() => setShowLogs(!showLogs)}
              data-tv-focusable
            >
              {showLogs ? t('settingsPages.webosDeployment.hideLogs') : t('settingsPages.webosDeployment.showLogs')}
            </button>
            {showLogs && (
              <pre class="mt-2 max-h-64 overflow-auto rounded-xl bg-[var(--ds-surface)] text-[var(--ds-text-primary)] border border-[var(--ds-border)] p-3 text-xs font-mono whitespace-pre-wrap break-all">
                {logs}
              </pre>
            )}
          </div>
        )}
      </SettingsCard>
    </div>
  );
}
