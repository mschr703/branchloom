import { useState } from 'react';
import { Eye } from 'lucide-react';
import { WATCH_HOURS } from '../../shared/manager-watch';
import type { ChatManager } from './TeamChatManagerControl';
import { chatWatchText } from './team-chat-watch-language';
import './team-chat-watch.css';

type Text = ReturnType<typeof chatWatchText.useText>;
const rhythm = (t: Text, hours: number) => hours === 1 ? t('jede Stunde') : hours === 24 ? t('einmal am Tag') : t('alle {0} Stunden', hours);
function clock(t: Text, at: string) {
  const later = new Date(at).toDateString() !== new Date().toDateString();
  return t.date(at, { ...(later && { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });
}

/** How often the manager looks at the board by itself. The sentence in the chat does the same. */
export function TeamChatWatch({ manager, disabled, onNotice, onFailure }: { manager: ChatManager; disabled: boolean; onNotice: (text: string) => void; onFailure: (reason: unknown) => void }) {
  const t = chatWatchText.useText();
  const [busy, setBusy] = useState(false);
  const watch = manager.view?.watch;
  async function choose(value: string) {
    const everyHours = value ? Number(value) : null;
    setBusy(true); onNotice('');
    try {
      await manager.send({ action: 'watch', everyHours });
      if (everyHours) onNotice(t('Der Manager schaut jetzt nach. Gibt es etwas Neues, steht es gleich hier. Danach schaut er {0}, solange Branchloom auf diesem Gerät offen ist.', rhythm(t, everyHours)));
    } catch (reason) { onFailure(reason); } finally { setBusy(false); }
  }
  return <label className="team-chat-watch" data-on={!!watch}>
    <Eye size={14} aria-hidden="true" />
    <select aria-label={t('Von selbst nachschauen')} title={t('Meldet hier, was fertig oder gescheitert ist und was auf euch wartet.')} value={watch?.everyHours ?? ''} disabled={disabled || busy}
      onChange={event => void choose(event.currentTarget.value)}>
      <option value="">{t('Nachschauen: aus')}</option>
      {WATCH_HOURS.map(hours => <option key={hours} value={hours}>{t('Nachschauen: {0}', rhythm(t, hours))}</option>)}
    </select>
    {watch && <small>{t('nächstes Mal {0}', clock(t, watch.nextAt))}</small>}
  </label>;
}
