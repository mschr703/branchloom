import { useEffect, useState } from 'react';
import type { BackgroundReminderStatus } from '../../shared/background-reminders';
import { languageLocale, type LanguagePreference } from '../language';
import { backgroundReminderText } from './background-reminder-language';
import { SettingSwitch } from './SettingRows';

const REFRESH_MS = 3_000;

export function BackgroundReminderSettings({ status, paused, language, onSave, onRefresh }: {
  status: BackgroundReminderStatus | null;
  /** The general calendar reminders are off. */
  paused: boolean;
  language: LanguagePreference;
  onSave: (enabled: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const t = backgroundReminderText(language);
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    const refresh = () => { void onRefresh().catch(() => undefined); };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  if (!status) return null;

  const time = (at: string) => new Date(at).toLocaleString(languageLocale(language),
    { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const active = status.enabled && !paused;
  const problem = unsaved ? t('unsaved') : active && status.problem ? t(status.problem) : '';
  const state = !active || problem ? '' : status.startedByWindowsAt
    ? [t('works'), status.lastCheck && `${t('checked')}: ${time(status.lastCheck.at)}.`,
      status.lastCheck?.complete === false && t('incomplete')].filter(Boolean).join(' ')
    : t('waiting');
  return <div className="notification-background">
    <SettingSwitch label={t('toggle')} checked={status.enabled} disabled={!status.supported || paused || busy}
      hint={status.supported ? `${t('how')}${active && status.quiet ? '' : ` ${t('quietRule')}`}` : t('unsupported')}
      onChange={enabled => {
        setBusy(true); setUnsaved(false);
        void onSave(enabled).catch(() => setUnsaved(true)).finally(() => setBusy(false));
      }} />
    <div role="status">{problem ? <p className="notification-background-problem">{problem}</p> : state ? <p>{state}</p> : null}
      {active && status.quiet && <p className="notification-background-quiet">{t('quiet')}</p>}</div>
  </div>;
}
