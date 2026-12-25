import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AGENT_CONTEXT_WITHHELD, AGENT_RULE_LENGTH, AGENT_RULES, type AgentRule, type AgentRules } from '../../shared/team-agent-context';
import { TASK_RULES } from '../../shared/team-card-task';
import { failureText } from '../failure-text';
import { useAgentContextText } from './agent-context-language';
import { RULES_CHANGED, RuleSuggestions } from './RuleSuggestions';
import './review-rules.css';

/** The rules of a hosted project. Its agents run on the devices of the members, so the team server keeps the rules for all of them. */
export function TeamProjectRules({ workspaceId, projectId, expectedMemberId, canChange, refresh, onEditing }: {
  workspaceId: string; projectId: string; expectedMemberId: string;
  /** Only the owner. The server checks it again. */
  canChange: boolean; refresh: number; onEditing: (open: boolean) => void;
}) {
  const t = useAgentContextText(), scope = { workspaceId, projectId, expectedMemberId }, key = JSON.stringify(scope);
  const [read, setRead] = useState<AgentRules & { key: string } | null>(null), [round, setRound] = useState(0);
  /** The rule in the form. An empty text is a new one. */
  const [open, setOpen] = useState<string | null>(null), [draft, setDraft] = useState(''), [remove, setRemove] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [outdated, setOutdated] = useState(false);
  const turn = useRef(0);
  useEffect(() => {
    const own = ++turn.current;
    window.studio.teamAgentRules(scope).then((rules) => { if (own === turn.current) { setRead({ ...rules, key }); setError(''); setOutdated(false); } },
      (reason) => { if (own === turn.current) { setError(t.message(reason)); setOutdated(true); } });
    return () => { turn.current += 1; };
  }, [key, refresh, round]);
  useEffect(() => {
    // The owner can also accept a suggestion in the chat.
    const again = () => setRound((value) => value + 1);
    window.addEventListener(RULES_CHANGED, again);
    return () => window.removeEventListener(RULES_CHANGED, again);
  }, []);
  const unsaved = open !== null && draft.trim() !== '' && draft !== open;
  useEffect(() => { onEditing(unsaved); }, [unsaved]);
  useEffect(() => () => onEditing(false), []);

  const known = read?.key === key ? read : null, rules = known?.rules ?? [];
  const failure = error && <p className="inline-error" role="alert">{error}{(outdated || !known) && <>{' '}<button type="button" className="text-button" disabled={busy} onClick={() => setRound((value) => value + 1)}>{t('Neu laden')}</button></>}</p>;
  if (!known) return failure || null;

  async function save(next: AgentRule[]) {
    if (busy || !known) return;
    const own = ++turn.current;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.setTeamAgentRules({ ...scope, expectedRevision: known.revision, rules: next });
      if (own === turn.current) { setRead({ ...saved, key }); setOpen(null); setRemove(null); }
    } catch (reason) { if (own === turn.current) { setError(t.message(reason)); setOutdated(!failureText(reason).includes(AGENT_CONTEXT_WITHHELD)); } }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    if (body !== open && rules.some((rule) => rule.body === body)) { setOutdated(false); return setError(t('Diese Regel gibt es schon.')); }
    // The newest one comes first, as on the device of an owner.
    void save(open ? rules.map((rule) => rule.body === open ? { ...rule, body } : rule) : [{ body, enabled: true }, ...rules]);
  }
  const edit = (body: string) => { setOpen(body); setDraft(body); setRemove(null); setError(''); };
  const form = <form onSubmit={submit}><label>{t('Regeltext')}<textarea autoFocus rows={3} maxLength={AGENT_RULE_LENGTH} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} /></label>
    <div><button type="button" className="secondary-button" onClick={() => { setOpen(null); setError(''); }}>{t('Abbrechen')}</button><button type="submit" className="primary-button" disabled={busy || !draft.trim()}>{t('Speichern')}</button></div></form>;

  const on = rules.filter(({ enabled }) => enabled);
  if (!canChange && !on.length) return null;
  return <section className="review-rules" aria-label={t('Projektregeln')}>
    <div className="review-rules-head"><div><h3>{t('Projektregeln')}</h3>
      <p>{t('Eingeschaltete Regeln bekommt jeder Agent, den ein Mitglied hier startet. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen.')}{!canChange && ` ${t('Ändern kann sie der Team-Owner.')}`}</p>
      {on.length > TASK_RULES && <p>{t('Agenten bekommen die ersten {0} eingeschalteten Regeln.', TASK_RULES)}</p>}</div>
      {canChange && <span>{rules.length} / {AGENT_RULES}</span>}</div>
    {failure}
    {canChange && <RuleSuggestions projectId={projectId} team={{ workspaceId, projectId, memberId: expectedMemberId }} />}
    {canChange && (open === '' ? <div className="review-rules-list">{form}</div>
      : rules.length < AGENT_RULES && <button type="button" className="secondary-button" disabled={busy} onClick={() => edit('')}>{t('Regel hinzufügen')}</button>)}
    {rules.length > 0 && <ul className="review-rules-list">{(canChange ? rules : on).map((rule) => <li key={rule.body}>
      {open === rule.body ? form : <p>{rule.body}</p>}
      {canChange && <div className="review-rules-actions"><label><input type="checkbox" checked={rule.enabled} disabled={busy} onChange={() => void save(rules.map((item) => item === rule ? { ...rule, enabled: !rule.enabled } : item))} /> {t('An Agenten geben')}</label>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => edit(rule.body)}>{t('Bearbeiten')}</button>
        {remove === rule.body ? <><button type="button" className="secondary-button" onClick={() => setRemove(null)}>{t('Abbrechen')}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void save(rules.filter((item) => item !== rule))}>{t('Endgültig entfernen')}</button></>
          : <button type="button" className="secondary-button" disabled={busy} onClick={() => { setRemove(rule.body); setOpen(null); }}>{t('Entfernen')}</button>}</div>}
    </li>)}</ul>}
  </section>;
}
