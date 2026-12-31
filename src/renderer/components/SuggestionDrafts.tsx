import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useVisibleInboxRefresh } from '../inbox-refresh';
import { useDecisionPart } from './DecisionParts';
import { ruleSuggestionText } from './rule-suggestion-language';
import { useTypedText } from '../typed-text';
import './rule-suggestions.css';

export type DraftChoice = { accept: true; text?: string } | { accept: false };

/** Drafts read out of a person's own words. One can be seen in several places, and nothing holds until the person accepts it. */
export function SuggestionDrafts<T extends { id: string }>({ read, decide, changed, stamp, shows, text, about, ask, limit, say }: {
  /** Undefined where this app part does not know them. Keep it stable. */ read: () => Promise<T[]> | undefined;
  decide: (id: string, choice: DraftChoice) => Promise<unknown>;
  /** Whoever decides tells the others with this event. */ changed: string;
  /** A run that ends may have brought some. */ stamp?: string;
  shows?: (item: T) => boolean;
  text: (item: T) => string;
  /** Where it comes from. */ about: (item: T) => ReactNode;
  /** What else the person has to say before they accept it. */ ask?: (item: T, busy: boolean) => ReactNode;
  limit: number;
  say: { title: string; hint: string; kept: string; field: string; accept: string; dismiss: string };
}) {
  const t = ruleSuggestionText.useText(), titleId = useId();
  const [open, setOpen] = useState<T[]>([]);
  const [editing, setEditing] = useState<{ id: string; text: string }>();
  const [busy, setBusy] = useState(false), [kept, setKept] = useState(false), [error, setError] = useState('');
  useTypedText(!!editing && open.some(item => item.id === editing.id && editing.text !== text(item)));
  const latest = useRef(0), told = useRef<HTMLParagraphElement>(null);
  async function look() {
    const turn = ++latest.current;
    // Looking is an extra here. Only a decision that failed is worth a message.
    const found = await read()?.catch(() => null);
    if (found && turn === latest.current) setOpen(found);
  }
  useEffect(() => {
    const again = () => void look();
    again();
    window.addEventListener(changed, again);
    return () => { latest.current++; window.removeEventListener(changed, again); };
  }, [read, stamp]);
  useVisibleInboxRefresh(() => { if (!busy) void look(); });
  useEffect(() => { if (kept) told.current?.focus({ preventScroll: true }); }, [kept]);

  async function choose(id: string, choice: DraftChoice) {
    if (busy) return;
    setBusy(true); setError(''); setKept(false);
    try {
      await decide(id, choice);
      setOpen(old => old.filter(item => item.id !== id)); setEditing(undefined); setKept(choice.accept);
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); window.dispatchEvent(new Event(changed)); }
  }

  const shown = shows ? open.filter(shows) : open;
  useDecisionPart(shown.length ? 'open' : 'quiet');
  if (!shown.length && !kept && !error) return null;
  return <section className="rule-suggestions" aria-labelledby={shown.length ? titleId : undefined}>
    {kept && <p ref={told} className="rule-suggestion-kept" role="status" tabIndex={-1}>{say.kept}</p>}
    {shown.length > 0 && <header><h4 id={titleId}>{say.title}</h4><p>{say.hint}</p></header>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {shown.length > 0 && <ul>{shown.map(item => <li key={item.id}>
      {editing?.id === item.id ? <form onSubmit={event => { event.preventDefault(); void choose(item.id, { accept: true, text: editing.text.trim() }); }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(undefined); } }}>
        <textarea aria-label={say.field} autoFocus rows={2} maxLength={limit} value={editing.text} disabled={busy} onChange={event => setEditing({ id: item.id, text: event.target.value })} />
        {ask?.(item, busy)}
        <div className="rule-suggestion-actions">
          <button type="submit" className="secondary-button" disabled={busy || !editing.text.trim()}>{say.accept}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(undefined)}>{t('Abbrechen')}</button>
        </div></form>
      : <p className="rule-suggestion-text"><bdi>{text(item)}</bdi></p>}
      <div className="rule-suggestion-from">{about(item)}</div>
      {editing?.id !== item.id && ask?.(item, busy)}
      {editing?.id !== item.id && <div className="rule-suggestion-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void choose(item.id, { accept: true })}>{say.accept}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setKept(false); setEditing({ id: item.id, text: text(item) }); }}>{t('Ändern')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void choose(item.id, { accept: false })}>{say.dismiss}</button>
      </div>}
    </li>)}</ul>}
  </section>;
}
