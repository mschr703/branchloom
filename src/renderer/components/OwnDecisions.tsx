import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, NotebookPen } from 'lucide-react';
import type { MemoryNote, ProjectSnapshot } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import type { LanguagePreference } from '../language';
import { decisionRowText } from './decision-row-language';
import type { Mutate } from './shared';

/** A kept decision is an ordinary note with this label, so it also stands in Memory and can go along with a card. */
const labels: Record<LanguagePreference, string> = { de: 'entscheidung', en: 'decision', fr: 'décision', 'zh-CN': '决定', ru: 'решение' };
const known = new Set(Object.values(labels));
export const ownDecisions = (notes: readonly MemoryNote[]) => notes.filter(note => note.tags.some(tag => known.has(tag.trim().toLowerCase())))
  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** What was written but not kept yet. Leaving the page does not lose it. */
const drafts = new Map<string, { title: string; why: string }>();

export function useOwnDecision(projectId: string) {
  const fresh = { projectId, open: drafts.has(projectId), saved: '' };
  const [state, setState] = useState(fresh), { open, saved } = state.projectId === projectId ? state : fresh;
  return { open, saved, start: () => setState({ projectId, open: true, saved: '' }),
    close: (title = '') => { drafts.delete(projectId); setState({ projectId, open: false, saved: title }); } };
}

export function OwnDecisionForm({ projectId, mutate, onClose }: { projectId: string; mutate: Mutate; onClose: (saved?: string) => void }) {
  const language = useUiLanguage(), t = decisionRowText.speak(language), id = useId();
  const [draft, setDraft] = useState(() => drafts.get(projectId) ?? { title: '', why: '' }), [busy, setBusy] = useState(false);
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
      const title = draft.title.trim();
      if (!title || busy) return;
      setBusy(true);
      const note = await mutate(() => window.studio.saveNote({ projectId, title, body: draft.why.trim(), tags: [labels[language]], links: [] }));
      setBusy(false);
      if (note) onClose(title);
    }}>
    <label htmlFor={id + 'what'}>{t('Was ist entschieden?')}</label>
    <input id={id + 'what'} ref={field} required maxLength={200} value={draft.title} onChange={event => write({ title: event.target.value })} />
    <label htmlFor={id + 'why'}>{t('Warum?')} <span>{t('freiwillig')}</span></label>
    <textarea id={id + 'why'} rows={2} maxLength={2000} value={draft.why} onChange={event => write({ why: event.target.value })} />
    <div><p>{t('Steht danach in Memory. Dort und beim Start einer Karte kannst du sie wieder verwenden.')}</p>
      <button type="button" className="text-button" disabled={busy} onClick={() => onClose()}>{t('Abbrechen')}</button>
      <button type="submit" className="primary-button" disabled={busy || !draft.title.trim()}>{busy ? t('Speichert…') : t('Festhalten')}</button></div>
  </form>;
}

export function OwnDecisionList({ snapshot, onOpen }: { snapshot: ProjectSnapshot; onOpen: (noteId: string) => void }) {
  const language = useUiLanguage(), t = decisionRowText.speak(language);
  const [all, setAll] = useState(false);
  const notes = ownDecisions(snapshot.notes), shown = all ? notes : notes.slice(0, 3);
  return notes.length ? <section className="decision-finished own-decisions" aria-label={t('Deine Entscheidungen')}>
    <h3 data-glide>{t('Deine Entscheidungen')}</h3>
    <ul>{shown.map(note => <li data-glide key={note.id}><button type="button" onClick={() => onOpen(note.id)}>
      <NotebookPen className="decision-icon" size={17} aria-hidden="true" /><strong>{note.title}</strong><span />
      <time dateTime={note.updatedAt}>{t.date(note.updatedAt, { dateStyle: 'medium' })}</time><ArrowRight size={15} aria-hidden="true" /></button></li>)}</ul>
    {notes.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>{t('{0} weitere zeigen', notes.length - shown.length)}</button>}
  </section> : null;
}
