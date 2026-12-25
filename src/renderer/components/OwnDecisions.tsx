import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, NotebookPen } from 'lucide-react';
import { DECISION_REASON, DECISION_TEXT, decisionsLike, isDecision, isReplaced, type ProjectDecision, type ProjectDecisions } from '../../shared/decisions';
import type { MemoryNote } from '../../shared/types';
import { DECISIONS_CHANGED } from './DecisionDrafts';
import { decisionRowText } from './decision-row-language';
import type { Mutate } from './shared';

/** What was written but not kept yet. Leaving the page does not lose it. */
const drafts = new Map<string, { title: string; why: string }>();

export function useOwnDecision(projectId: string) {
  const fresh = { projectId, open: drafts.has(projectId), saved: '' };
  const [state, setState] = useState(fresh), { open, saved } = state.projectId === projectId ? state : fresh;
  return { open, saved, start: () => setState({ projectId, open: true, saved: '' }),
    close: (title = '') => { drafts.delete(projectId); setState({ projectId, open: false, saved: title }); } };
}

/** What is decided in this project. Without it the page only offers less, so a failure stays silent. */
function useDecisions(projectId: string, stamp = '') {
  const [known, setKnown] = useState<ProjectDecisions & { projectId: string }>();
  useEffect(() => {
    let turn = 0;
    const look = async () => {
      const mine = ++turn, found = await window.studio?.projectDecisions?.(projectId)?.catch(() => null);
      if (found && mine === turn) setKnown({ projectId, ...found });
    };
    void look();
    window.addEventListener(DECISIONS_CHANGED, look);
    return () => { turn = -1; window.removeEventListener(DECISIONS_CHANGED, look); };
  }, [projectId, stamp]);
  return known?.projectId === projectId ? known : undefined;
}

const spoken = (item: ProjectDecision) => [item.question, item.what].filter(Boolean).join(' ');

export function OwnDecisionForm({ projectId, team = false, mutate, onClose }: { projectId: string; /** Here the manager and agents do not get notes of one person. */ team?: boolean; mutate: Mutate; onClose: (saved?: string) => void }) {
  const t = decisionRowText.useText(), id = useId();
  const [draft, setDraft] = useState(() => drafts.get(projectId) ?? { title: '', why: '' }), [busy, setBusy] = useState(false);
  const [ticked, setTicked] = useState<readonly string[]>([]), known = useDecisions(projectId)?.current;
  const earlier = useMemo(() => decisionsLike(draft.title, known ?? []), [draft.title, known]);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  function write(change: Partial<typeof draft>) {
    const next = { ...draft, ...change };
    setDraft(next);
    if (next.title.trim() || next.why.trim()) drafts.set(projectId, next); else drafts.delete(projectId);
  }
  return <form className="own-decision" aria-label={t('Entscheidung festhalten')} onKeyDown={event => { if (event.key === 'Escape' && !drafts.has(projectId)) { event.stopPropagation(); onClose(); } }}
    onSubmit={async event => {
      event.preventDefault();
      const what = draft.title.trim();
      if (!what || busy) return;
      setBusy(true);
      // Only what is on screen can be replaced.
      const saved = await mutate(() => window.studio.keepDecision({ projectId, what, why: draft.why.trim(), replaces: earlier.flatMap(old => ticked.includes(old.id) ? [old.id] : []), language: t.language }));
      setBusy(false);
      if (saved) { window.dispatchEvent(new Event(DECISIONS_CHANGED)); onClose(what); }
    }}>
    <label htmlFor={id + 'what'}>{t('Was ist entschieden?')}</label>
    <input id={id + 'what'} ref={field} required maxLength={DECISION_TEXT} value={draft.title} onChange={event => write({ title: event.target.value })} />
    {earlier.length > 0 && <fieldset><legend>{t('Ersetzt sie eine frühere?')}</legend>
      {earlier.map(old => <label key={old.id}><input type="checkbox" checked={ticked.includes(old.id)} disabled={busy} onChange={event => setTicked(event.target.checked ? [...ticked, old.id] : ticked.filter(item => item !== old.id))} /><bdi>{spoken(old)}</bdi></label>)}
    </fieldset>}
    <label htmlFor={id + 'why'}>{t('Warum?')} <span>{t('freiwillig')}</span></label>
    <textarea id={id + 'why'} rows={2} maxLength={DECISION_REASON} value={draft.why} onChange={event => write({ why: event.target.value })} />
    <div><p>{t(team ? 'Steht danach in deinem Memory auf diesem Gerät.' : 'Der Manager fragt dann nicht noch einmal, und passende Karten bekommen sie beim Start mit.')}</p>
      <button type="button" className="text-button" disabled={busy} onClick={() => onClose()}>{t('Abbrechen')}</button>
      <button type="submit" className="primary-button" disabled={busy || !draft.title.trim()}>{busy ? t('Speichert…') : t('Festhalten')}</button></div>
  </form>;
}

/** An answer to an agent stands with its question further up on the page. Here it only appears once it was replaced. */
export function OwnDecisionList({ projectId, notes, mutate, onOpen }: { projectId: string; /** Somebody can change them in Memory. */ notes: readonly MemoryNote[]; mutate?: Mutate; onOpen: (noteId: string) => void }) {
  const t = decisionRowText.useText();
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false);
  const known = useDecisions(projectId, notes.flatMap(note => isDecision(note.tags) || isReplaced(note.tags) ? [note.id + note.updatedAt] : []).join());
  const kept = known?.current.filter(item => item.kind === 'note') ?? [], replaced = known?.replaced ?? [], shown = all ? kept : kept.slice(0, 3);
  async function restore(id: string) {
    setBusy(true);
    await mutate!(() => window.studio.restoreDecision({ projectId, id }));
    setBusy(false);
    window.dispatchEvent(new Event(DECISIONS_CHANGED));
  }
  return kept.length || replaced.length ? <section className="decision-finished own-decisions" aria-label={t('Deine Entscheidungen')}>
    <h3 data-glide>{t('Deine Entscheidungen')}</h3>
    {kept.length > 0 && <ul>{shown.map(({ id, what, why, words, at }) => <li data-glide key={id}><button type="button" onClick={() => onOpen(id)}>
      <NotebookPen className="decision-icon" size={17} aria-hidden="true" /><strong>{what}</strong><span />
      <time dateTime={at}>{t.date(at, { dateStyle: 'medium' })}</time><ArrowRight size={15} aria-hidden="true" />
      {(why || words) && <small>{why ? <bdi>{why}</bdi> : <q><bdi>{words}</bdi></q>}</small>}</button></li>)}</ul>}
    {kept.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>{t('{0} weitere zeigen', kept.length - shown.length)}</button>}
    {replaced.length > 0 && <details><summary>{t('{0} ersetzt', replaced.length)}</summary><ul>{replaced.map(item => <li key={item.id}>
      <div><s><bdi>{spoken(item)}</bdi></s>{item.replaced?.by && <small>{t.rich('Jetzt: {0}', <bdi>{item.replaced.by.what}</bdi>)}</small>}</div>
      {mutate && <button type="button" className="text-button" disabled={busy} onClick={() => void restore(item.id)}>{t('Gilt wieder')}</button>}
    </li>)}</ul></details>}
  </section> : null;
}
