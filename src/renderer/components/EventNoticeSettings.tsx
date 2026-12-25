import { Volume2 } from 'lucide-react';
import { eventNoticeText } from '../../shared/event-notice-text';
import { EVENT_KINDS, NOTICE_SOUNDS, type EventChoice, type EventKind, type EventNoticeChange, type EventNoticeStatus, type NoticeSound, type QuietHours } from '../../shared/event-notices';
import { inTeamReminderQuietHours } from '../../shared/team-reminder-rules';
import type { LanguagePreference } from '../language';
import { playNoticeSound } from '../notice-sounds';
import { eventNoticeCopy } from './event-notice-language';
import { SettingGroup, SettingSwitch } from './SettingRows';
import './event-notice-settings.css';

export function EventNoticeSettings({ status, failed, language, onSave }: {
  status: EventNoticeStatus; failed: boolean; language: LanguagePreference; onSave: (change: EventNoticeChange) => void;
}) {
  const t = eventNoticeCopy[language], names = eventNoticeText[language];
  const { events, volume, quiet } = status.preferences;
  const change = (kind: EventKind, patch: Partial<EventChoice>) => onSave({ events: { [kind]: { ...events[kind], ...patch } } });
  const rest = (patch: Partial<QuietHours>) => onSave({ quiet: { ...quiet, ...patch } });
  const chosen = EVENT_KINDS.map((kind) => events[kind].sound).find((sound) => sound !== 'off');
  return <SettingGroup icon={Volume2} title={t.heading} hint={t.hint} className="event-notice-settings">
    <table>
      <thead><tr><th scope="col">{t.event}</th><th scope="col">{t.notice}</th><th scope="col">{t.sound}</th></tr></thead>
      <tbody>{EVENT_KINDS.map((kind) => <tr key={kind}>
        <th scope="row">{names[kind]}{kind === 'silent' && <small>{t.silent}</small>}</th>
        <td><input type="checkbox" className="setting-switch" aria-label={`${t.notice}: ${names[kind]}`} checked={events[kind].notify}
          onChange={(event) => change(kind, { notify: event.currentTarget.checked })} /></td>
        <td><select aria-label={`${t.sound}: ${names[kind]}`} value={events[kind].sound} onChange={(event) => {
          const sound = event.currentTarget.value as NoticeSound;
          playNoticeSound({ sound, volume });
          change(kind, { sound });
        }}>{NOTICE_SOUNDS.map((sound) => <option key={sound} value={sound}>{t.sounds[sound]}</option>)}</select></td>
      </tr>)}</tbody>
    </table>
    {failed ? <p className="event-notice-problem" role="alert">{t.saveError}</p> : null}
    {status.failed ? <p className="event-notice-problem">{t.failed}</p> : null}
    {chosen ? <div className="setting-row event-notice-volume">
      <label><span>{t.volume}</span><input type="range" min={0} max={100} step={10} value={volume}
        onChange={(event) => onSave({ volume: Number(event.currentTarget.value) })} /></label>
      <button type="button" className="secondary-button" onClick={() => playNoticeSound({ sound: chosen, volume })}><Volume2 size={14} aria-hidden="true" />{t.listen}</button>
    </div> : null}
    <SettingSwitch className="event-notice-quiet" label={t.quiet} checked={quiet.enabled} onChange={enabled => rest({ enabled })}
      hint={quiet.enabled && inTeamReminderQuietHours(new Date(), quiet.start, quiet.end) ? t.quietNow(quiet.end) : undefined} />
    {quiet.enabled ? <div className="setting-times">
      <label><span>{t.from}</span><input type="time" value={quiet.start} onChange={(event) => { if (event.currentTarget.value) rest({ start: event.currentTarget.value }); }} /></label>
      <label><span>{t.until}</span><input type="time" value={quiet.end} onChange={(event) => { if (event.currentTarget.value) rest({ end: event.currentTarget.value }); }} /></label>
    </div> : null}
  </SettingGroup>;
}
