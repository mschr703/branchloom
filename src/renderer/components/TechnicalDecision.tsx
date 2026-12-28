import { useEffect, useRef, useState } from 'react';
import { topicKey, type DecisionTopicChange } from '../../shared/team-decision-topics';
import type { TeamDecisionScope, TeamDecisions } from '../../shared/team-decision';
import type { Detail } from '../../shared/topic-delegation';
import { decisionRowText } from './decision-row-language';
import { DELIVERY_WINDOW } from '../../shared/topic-delegation';
import { delegationText } from './delegation-language';
import { DECISIONS_CHANGED } from './DecisionDrafts';

interface Props {
  scope: TeamDecisionScope;
  detail: Detail;
  areas: string[];
  reload: () => void;
}

/** Only an open manager view can request a due decision. The coordinator checks the time and proof again. */
export function TechnicalDecision({ scope, detail, areas, reload }: Props) {
  const d = delegationText.useText(), t = decisionRowText.useText();
  const [known, setKnown] = useState<TeamDecisions>(), [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState(''), [failed, setFailed] = useState(false), writing = useRef(false);
  const [later, setLater] = useState(false), [manual, setManual] = useState(false);
  const { workspaceId, memberId, projectId } = scope;
  useEffect(() => {
    let current = true;
    const read = () => {
      if (writing.current || !window.studio?.teamDecisions) return;
      void window.studio.teamDecisions({ workspaceId, memberId, projectId }).then(data => {
        if (current && !writing.current) setKnown(data);
      }, () => { if (current) setKnown(undefined); });
    };
    read();
    window.addEventListener(DECISIONS_CHANGED, read);
    document.addEventListener('visibilitychange', read);
    return () => {
      current = false;
      window.removeEventListener(DECISIONS_CHANGED, read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [workspaceId, memberId, projectId]);
  const topics = known?.topics;
  const rules = topics?.rules.filter(item => item.topic && item.members.length &&
    areas.every(area => !area || topicKey(area) === topicKey(item.topic))) ?? [];
  const selected = picked ? rules.find(rule => rule.id === picked) : rules[0];
  const pending = topics?.questions.find(question => question.deadline?.groupId === detail.groupId && !question.decision);
  const active = pending?.deadline?.state === 'pending' && topics?.canDelegate && !failed && !busy;
  async function send(change: DecisionTopicChange) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const result = await window.studio.decideForTeam({ workspaceId, memberId, projectId, action: 'topic', change });
      setKnown(result);
      window.dispatchEvent(new Event(DECISIONS_CHANGED));
      if (change.kind === 'settle' || change.kind === 'detail' && change.timing === 'now') reload();
    } catch {
      if (change.kind === 'detail' && change.timing !== 'ask') setManual(true);
      else setFailed(true);
    }
    finally { writing.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (!active || !pending?.deadline?.remaining) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) void send({ kind: 'settle', id: pending.id });
    }, pending.deadline.remaining);
    return () => window.clearTimeout(timer);
  }, [active, pending?.id, pending?.deadline?.remaining]);
  if (!topics?.canDelegate) return null;
  if (failed) return <p role="alert">{t('Prüfe die aktuelle Frage und die Zuständigkeit vor einem neuen Versuch.')}
    <button className="text-button" type="button" onClick={reload}>{t('Erneut laden')}</button></p>;
  if (pending) return <div className="manager-actions">
    {(pending.deadline?.state === 'pending' || pending.deadline?.state === 'delivery') && pending.deadline.due ? <>
      <p>{pending.deadline.state === 'delivery'
        ? d('Eine laufende Managerantwort kann noch bis {0} eintreffen.', new Date(pending.deadline.due + DELIVERY_WINDOW).toLocaleString())
        : d('Der geöffnete Manager darf ab {0} entscheiden.', new Date(pending.deadline.due).toLocaleString())}</p>
      <button type="button" className="text-button" disabled={busy}
        onClick={() => void send({ kind: 'wait', id: pending.id, reason: 'wait' })}>{d('Warten')}</button>
      <button type="button" className="text-button" disabled={busy}
        onClick={() => void send({ kind: 'wait', id: pending.id, reason: 'object' })}>{d('Widersprechen')}</button>
    </> : <p>{pending.deadline?.state === 'expired' ? d('Wartezeit abgelaufen. Bitte selbst entscheiden.')
      : d('Automatik gestoppt. Eine zuständige Person entscheidet.')}</p>}
  </div>;
  if (!rules.length) return null;
  const policy = manual ? undefined : selected?.delegation;
  const timing = policy?.now && !(later && policy.minutes) ? 'now' : policy?.minutes ? 'later' : 'ask';
  return <details>
    <summary>{d('Anschluss im Entwurf')}</summary>
    {manual && <p role="status">{d('Automatik gestoppt. Eine zuständige Person entscheidet.')}</p>}
    <p>{d('Beide Messungen und die gemeinsame Prüfung sind bestanden.')} {d('Nur für den geprüften Anschluss. Pläne und Freigaben bleiben unverändert.')}</p>
    <div className="manager-actions">
      <label>{t('Thema')} <select value={selected?.id ?? ''} disabled={busy} onChange={event => {
        setPicked(event.target.value); setLater(false);
      }}>{rules.map(rule => <option value={rule.id} key={rule.id}>{rule.topic}</option>)}</select></label>
      {policy && <button className="text-button" type="button" disabled={busy || !selected}
        onClick={() => selected && void send({ kind: 'detail', rule: selected.id, timing: 'ask', detail })}>{d('Immer fragen')}</button>}
      {policy?.now && policy.minutes && <label><input type="checkbox" checked={later} disabled={busy}
        onChange={event => setLater(event.target.checked)} /> {d('Nach Wartezeit beibehalten')}</label>}
      <button className="secondary-button small" type="button" disabled={busy || !selected}
        onClick={() => selected && void send({ kind: 'detail', rule: selected.id, timing, detail })}>
        {timing === 'ask' ? d('Entscheidung vorlegen') : timing === 'now' ? d('Sofort beibehalten') :
          d('Nach {0} Minuten vorlegen', String(policy!.minutes))}
      </button>
    </div>
  </details>;
}
