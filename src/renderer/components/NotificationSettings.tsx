import { useEffect, useState, useSyncExternalStore } from 'react';
import { BellRing, Bot, CalendarClock } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import type { EventNoticeChange, EventNoticeStatus } from '../../shared/event-notices';
import { keptAgents } from '../../shared/agent-removal';
import { languageLocale, type LanguagePreference } from '../language';
import type { NotificationPreferences } from '../notification-preferences';
import type { TeamReminderPreferences } from '../team-calendar-reminders';
import type { useBackgroundReminders } from '../background-reminders';
import { AgentIdentity } from './AgentIdentity';
import { BackgroundReminderSettings } from './BackgroundReminderSettings';
import { EventNoticeSettings } from './EventNoticeSettings';
import { notificationCopy } from './notification-language';
import { SettingGroup, SettingSelect, SettingSwitch } from './SettingRows';
import './notification-settings.css';

export type NotificationPreference = Exclude<keyof NotificationPreferences, 'mutedAgentIds'>;
const shown = ['teamMessages', 'teamCardDue', 'agentRuns', 'workflows', 'reviews', 'updates'] as const satisfies readonly NotificationPreference[];
const leads = [0, 5, 15, 30, 60, 1440] as const satisfies readonly TeamReminderPreferences['leadMinutes'][];

let place: HTMLElement | null = null;
const listeners = new Set<() => void>();
const setPlace = (element: HTMLElement | null) => { place = element; for (const listener of listeners) listener(); };
/** The bell is always there and knows what it shows. Its settings appear where the settings page offers them a place. */
export const NotificationSettingsPlace = () => <div className="notification-settings" ref={setPlace} />;
export const useNotificationSettingsPlace = () => useSyncExternalStore(
  listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => place, () => null);

export function NotificationSettings({ language, preferences, onPreference, onAgent, events, eventsFailed, onEvents, reminders, onReminders, background }: {
  language: LanguagePreference;
  preferences: NotificationPreferences;
  onPreference: (key: NotificationPreference, value: boolean) => void;
  onAgent: (id: string, value: boolean) => void;
  events: EventNoticeStatus | null;
  eventsFailed: boolean;
  onEvents: (change: EventNoticeChange) => void;
  reminders: TeamReminderPreferences;
  onReminders: (change: Partial<TeamReminderPreferences>) => void;
  background: ReturnType<typeof useBackgroundReminders>;
}) {
  const t = notificationCopy[language];
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentsError, setAgentsError] = useState(false);
  useEffect(() => {
    if (typeof window.studio?.agents !== 'function') return;
    let active = true;
    void window.studio.agents().then(items => { if (active) setAgents(keptAgents(items)); }, () => { if (active) setAgentsError(true); });
    return () => { active = false; };
  }, []);
  const lead = (minutes: number) => {
    const unit = minutes < 60 ? 'minute' : minutes === 60 ? 'hour' : 'day';
    return minutes ? new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit, unitDisplay: 'long' }).format(minutes < 60 ? minutes : 1) : t.atStart;
  };
  const quiet = (key: 'quietStart' | 'quietEnd') => <label><span>{t[key === 'quietStart' ? 'from' : 'until']}</span><input type="time" value={reminders[key]}
    disabled={!reminders.enabled && !preferences.teamCardDue} onChange={event => onReminders({ [key]: event.currentTarget.value })} /></label>;
  return <>
    <SettingGroup icon={BellRing} title={t.showFor} hint={t.deviceHint} className="notification-kinds">
      {shown.map(key => <SettingSwitch key={key} label={t[key]} checked={preferences[key]} onChange={value => onPreference(key, value)} />)}
    </SettingGroup>
    {events && <EventNoticeSettings status={events} failed={eventsFailed} language={language} onSave={onEvents} />}
    {(agents.length > 0 || agentsError) && <SettingGroup icon={Bot} title={t.agentNotices} hint={t.agentHint} className="notification-agent-settings">
      {agentsError ? <p role="status">{t.agentError}</p> : agents.map(agent =>
        <SettingSwitch key={agent.id} label={<AgentIdentity agent={agent} />} checked={!preferences.mutedAgentIds.includes(agent.id)} onChange={value => onAgent(agent.id, value)} />)}
    </SettingGroup>}
    <SettingGroup icon={CalendarClock} title={t.calendarReminders} hint={t.scopeHint} className="notification-calendar-settings">
      <SettingSwitch label={t.remindMe} checked={reminders.enabled} onChange={enabled => onReminders({ enabled })} />
      <SettingSelect label={t.lead} value={reminders.leadMinutes} disabled={!reminders.enabled} options={leads.map(minutes => [minutes, lead(minutes)])}
        onChange={leadMinutes => onReminders({ leadMinutes })} />
      <div className="setting-row"><span className="setting-row-label">{t.quiet}</span><span className="setting-times">{quiet('quietStart')}{quiet('quietEnd')}</span></div>
      <BackgroundReminderSettings status={background.status} paused={!reminders.enabled} language={language} onSave={background.save} onRefresh={background.refresh} />
    </SettingGroup>
  </>;
}
