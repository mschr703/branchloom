import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { DeviceManagerScope } from '../../shared/device-manager';
import type { CorrectionSource, RuleSuggestion } from '../../shared/rule-suggestions';
import { useVisibleInboxRefresh } from '../inbox-refresh';
import { useDecisionPart } from './DecisionParts';
import { ruleSuggestionText, type RuleSuggestionPhrase } from './rule-suggestion-language';
import './rule-suggestions.css';

/** One suggestion can be seen in several places. Whoever decides tells the others, and the list of rules. */
export const RULES_CHANGED = 'branchloom:rules-changed';

const spoken = { message: 'Du an den Agenten', comment: 'Dein Kommentar zur Änderung', change: 'Dein Grund für die neue Aufgabe', manager: 'Du an den Manager' } as const satisfies Record<CorrectionSource, RuleSuggestionPhrase>;

/** Rules that rest on a correction of the person. Nothing holds until the person accepts it here. */
export function RuleSuggestions({ projectId, team, answer, cardId, ids, stamp, onOpenCard }: {
  projectId: string;
  /** A shared project. The drafts come from its chat, and what its owner accepts holds for the agents of everyone. */ team?: DeviceManagerScope;
  /** Only what stands below this answer in the chat of the team. */ answer?: string;
  /** Only what was said on this card. */ cardId?: string;
  /** Only what belongs to one answer. */ ids?: readonly string[];
  /** A run that ends may have brought some. */ stamp?: string;
  onOpenCard?: (cardId: string) => void;
}) {
  const t = ruleSuggestionText.useText(), titleId = useId();
  const [open, setOpen] = useState<RuleSuggestion[]>([]);
  const [editing, setEditing] = useState<{ id: string; body: string }>();
  const [busy, setBusy] = useState(false), [kept, setKept] = useState(false), [error, setError] = useState('');
  const latest = useRef(0), told = useRef<HTMLParagraphElement>(null);
  const read = useCallback(async () => {
    const turn = ++latest.current;
    // Looking is an extra here. Only a decision that failed is worth a message.
    const found = await (team ? window.studio?.teamRuleSuggestions?.(team) : window.studio?.ruleSuggestions?.(projectId))?.catch(() => null);
    if (found && turn === latest.current) setOpen(found);
  }, [projectId, team?.workspaceId, team?.memberId]);
  useEffect(() => {
    void read();
    const again = () => void read();
    window.addEventListener(RULES_CHANGED, again);
    return () => { latest.current++; window.removeEventListener(RULES_CHANGED, again); };
  }, [read, stamp]);
  useVisibleInboxRefresh(() => { if (!busy) void read(); });
  useEffect(() => { if (kept) told.current?.focus({ preventScroll: true }); }, [kept]);

  async function decide(id: string, choice: { accept: true; body?: string } | { accept: false }) {
    if (busy) return;
    setBusy(true); setError(''); setKept(false);
    try {
      await (team ? window.studio.decideTeamRuleSuggestion({ ...team, id, ...choice }) : window.studio.decideRuleSuggestion({ projectId, id, ...choice }));
      setOpen(old => old.filter(item => item.id !== id)); setEditing(undefined); setKept(choice.accept);
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); window.dispatchEvent(new Event(RULES_CHANGED)); }
  }

  const shown = open.filter(item => (cardId === undefined || item.cardId === cardId) && (!ids || ids.includes(item.id)) && (!answer || item.answer === answer));
  useDecisionPart(shown.length ? 'open' : 'quiet');
  if (!shown.length && !kept && !error) return null;
  return <section className="rule-suggestions" aria-labelledby={shown.length ? titleId : undefined}>
    {kept && <p ref={told} className="rule-suggestion-kept" role="status" tabIndex={-1}>{t('Gemerkt. Neue Agenten in diesem Projekt bekommen sie beim Start mit.')}</p>}
    {shown.length > 0 && <header><h4 id={titleId}>{t('Als Projektregel merken?')}</h4><p>{t(team ? 'Das siehst nur du. Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit, egal wer im Team ihn startet.' : 'Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit.')}</p></header>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {shown.length > 0 && <ul>{shown.map(item => <li key={item.id}>
      {editing?.id === item.id ? <form onSubmit={event => { event.preventDefault(); void decide(item.id, { accept: true, body: editing.body.trim() }); }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(undefined); } }}>
        <textarea aria-label={t('Regeltext')} autoFocus rows={2} maxLength={2000} value={editing.body} disabled={busy} onChange={event => setEditing({ id: item.id, body: event.target.value })} />
        <div className="rule-suggestion-actions">
          <button type="submit" className="secondary-button" disabled={busy || !editing.body.trim()}>{t('Übernehmen')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(undefined)}>{t('Abbrechen')}</button>
        </div></form>
      : <p className="rule-suggestion-text"><bdi>{item.body}</bdi></p>}
      <p className="rule-suggestion-from">{t.rich('{0}: {1}', !team ? t(spoken[item.source]) : item.author ? t.rich('{0} im Team-Chat', <bdi>{item.author}</bdi>) : t('Du im Team-Chat'), <q><bdi>{item.words}</bdi></q>)}
        {cardId === undefined && item.cardId && item.cardTitle ? <> · {onOpenCard ? <button type="button" onClick={() => onOpenCard(item.cardId!)}><bdi>{item.cardTitle}</bdi></button> : <bdi>{item.cardTitle}</bdi>}</> : null}</p>
      {editing?.id !== item.id && <div className="rule-suggestion-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(item.id, { accept: true })}>{t('Übernehmen')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setKept(false); setEditing({ id: item.id, body: item.body }); }}>{t('Ändern')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void decide(item.id, { accept: false })}>{t('Verwerfen')}</button>
      </div>}
    </li>)}</ul>}
  </section>;
}
