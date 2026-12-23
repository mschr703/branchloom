import { useState, type ReactNode } from 'react';
import type { DeviceLeftover, DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { leftoverCopy } from './leftover-language';

interface Props {
  language: LanguagePreference; items: DeviceLeftover[]; time: (value: string) => ReactNode;
  onEnded: (next: DeviceRunOverview) => void; onReload: () => void | Promise<void>;
}

/** Only the proven process of a run can be ended here, and only after a second click. */
export function LeftoverProcesses({ language, items, time, onEnded, onReload }: Props) {
  const t = leftoverCopy(language);
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState({ sessionId: '', text: '' });
  async function end(item: DeviceLeftover) {
    setBusy(true); setError({ sessionId: '', text: '' });
    try { onEnded(await window.studio.endLeftoverProcess({ projectId: item.projectId, sessionId: item.sessionId })); }
    catch (reason) { setError({ sessionId: item.sessionId, text: `${t.failed} ${shownFailure(language, reason)}` }); void onReload(); }
    finally { setBusy(false); setAsked(null); }
  }
  if (!items.length) return null;
  return <section>
    <h3>{t.title} <span>{items.length}</span></h3>
    <ul>{items.map(item => <li key={`${item.sessionId}:${item.certain}`}>
      <div className="device-run-work"><strong>{item.title}</strong><small>{item.projectName}</small></div>
      <div className="device-run-state">
        <span className={item.certain ? 'device-run-attention' : undefined}>{item.certain ? t.own : t.maybe}</span>
        {item.processes.map(process => <small key={process.pid}>{process.program}, PID {process.pid} · {t.since} {time(process.startedAt)}</small>)}
        <small>{asked === item.sessionId && item.certain ? t.confirmHint : item.certain ? t.ownHint : t.maybeHint}</small>
        {item.certain && error.sessionId === item.sessionId && <p role="alert">{error.text}</p>}
      </div>
      {item.certain && (asked === item.sessionId ? <div className="device-run-actions">
        <button type="button" className="danger-button small" disabled={busy} aria-label={`${t.confirm}: ${item.title}`} onClick={() => void end(item)}>{t.confirm}</button>
        <button type="button" className="secondary-button small" disabled={busy} aria-label={`${t.cancel}: ${item.title}`} onClick={() => setAsked(null)}>{t.cancel}</button>
      </div> : <button type="button" className="secondary-button small" aria-label={`${t.end}: ${item.title}`} onClick={() => setAsked(item.sessionId)}>{t.end}</button>)}
    </li>)}</ul>
  </section>;
}
