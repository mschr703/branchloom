import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Split } from 'lucide-react';
import { ideaPassages, joinPassages, passageTitle } from '../../shared/idea-split';
import { ideaText, type Idea } from '../../shared/ideas';
import type { LanguagePreference } from '../language';
import { ideaSplitText } from './idea-split-language';
import './idea-split.css';

type Props = {
  idea: Idea; ideas: Idea[]; language: LanguagePreference;
  /** Something else is running, or this note has unsaved changes. */
  disabled: boolean;
  onBusy(busy: boolean): void;
  onOpen(idea: Idea): void;
  onChanged(): Promise<void>;
};

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method .*?Error: /, '');

/** Divide one mixed note into a rule and a task. Nothing is guessed, and nothing is saved before the last button. */
export function IdeaSplitPanel({ idea, ideas, language, disabled, onBusy, onOpen, onChanged }: Props) {
  const t = ideaSplitText(language);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const start = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) start.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
  const passages = useMemo(() => ideaPassages(ideaText(idea)), [idea]);
  const { split } = idea;

  async function run(action: () => Promise<unknown>) {
    onBusy(true); setError('');
    try { await action(); await onChanged(); setEditing(false); }
    catch (reason) { setError(messageOf(reason)); }
    finally { onBusy(false); }
  }
  const link = (id: string, label: string) => {
    const target = ideas.find(item => item.id === id);
    return target && <li key={id}><span>{label}</span><button className="text-button" type="button" disabled={disabled} onClick={() => onOpen(target)}>
      {target.title} <ArrowRight size={14} aria-hidden="true" /></button></li>;
  };

  if (split) {
    const source = split.role === 'source';
    return <section className="idea-split" aria-label={t(source ? 'divided' : 'original')}>
      <h3>{t(source ? 'divided' : split.role === 'rule' ? 'fromRule' : 'fromTask')}</h3>
      <ul className="idea-split-links">{source ? [link(split.ruleId, t('rule')), link(split.taskId, t('task'))] : link(split.sourceId, t('original'))}</ul>
      {source && split.undo && <div className="idea-split-foot"><p>{t('undoHint')}</p>
        <button className="secondary-button" type="button" disabled={disabled}
          onClick={() => void run(() => window.studio.undoIdeaSplit({ projectId: idea.projectId, ideaId: idea.id }))}>{t('undo')}</button></div>}
      {error && <p role="alert">{error}</p>}
    </section>;
  }
  if (idea.cardId || idea.mergedIntoIdeaId || idea.acceptedPlanNodeId || idea.synthesisSources?.length || passages.length < 2 ||
      ideas.some(item => item.mergedIntoIdeaId === idea.id)) return null;
  return <section className="idea-split" aria-label={t('heading')}>
    <div className="idea-split-head"><div><h3>{t('heading')}</h3><p>{t(editing ? 'pick' : 'intro')}</p></div>
      {!editing && <button className="secondary-button" type="button" ref={start} disabled={disabled} onClick={() => { setError(''); setEditing(true); }}>
        <Split size={16} aria-hidden="true" /> {t('split')}</button>}</div>
    {editing && <SplitEditor title={idea.title} passages={passages} language={language} disabled={disabled} error={error} onCancel={() => { setError(''); setEditing(false); }}
      onSave={parts => void run(() => window.studio.splitIdea({ projectId: idea.projectId, ideaId: idea.id, expectedUpdatedAt: idea.updatedAt, confirmed: true, ...parts }))} />}
  </section>;
}

type Parts = Record<'task' | 'rule', { title: string; body: string }>;

export function SplitEditor({ title, passages, language, shared, disabled, error, onCancel, onSave }: {
  title: string; passages: ReturnType<typeof ideaPassages>; language: LanguagePreference;
  /** The parts belong to the whole team. */
  shared?: boolean; disabled: boolean; error: string; onCancel(): void; onSave(parts: Parts): void;
}) {
  const t = ideaSplitText(language, shared);
  const [tasks, setTasks] = useState(new Set<number>());
  const [ruleTitle, setRuleTitle] = useState(title);
  /** The suggestion follows the first ticked passage until the person writes an own title. */
  const [ownTitle, setOwnTitle] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { list.current?.querySelector('input')?.focus({ preventScroll: true }); }, []);
  const first = passages.find((_, index) => tasks.has(index));
  const task = { title: ownTitle ?? passageTitle(first?.text ?? ''), body: joinPassages(passages, index => tasks.has(index)) };
  const rule = { title: ruleTitle, body: joinPassages(passages, index => !tasks.has(index)) };
  const ready = !!task.body && !!rule.body && !!task.title.trim() && !!rule.title.trim();
  const toggle = (index: number) => setTasks(previous => {
    const next = new Set(previous);
    if (!next.delete(index)) next.add(index);
    return next;
  });

  return <>
    <ul className="idea-split-passages" ref={list}>{passages.map((passage, index) => <li key={index}><label>
      <input type="checkbox" checked={tasks.has(index)} disabled={disabled} onChange={() => toggle(index)} /><span>{passage.text}</span></label></li>)}</ul>
    <div className="idea-split-parts">
      <div className="idea-split-part"><strong>{t('rule')}</strong>
        <label>{t('ruleTitle')}<input maxLength={160} value={ruleTitle} disabled={disabled} onChange={event => setRuleTitle(event.target.value)} /></label>
        {rule.body ? <p tabIndex={0}>{rule.body}</p> : <small>{t('noRule')}</small>}</div>
      <div className="idea-split-part"><strong>{t('task')}</strong>
        <label>{t('taskTitle')}<input maxLength={160} value={task.title} disabled={disabled || !task.body} onChange={event => setOwnTitle(event.target.value)} /></label>
        {task.body ? <p tabIndex={0}>{task.body}</p> : <small>{t('noTask')}</small>}</div>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="idea-split-foot"><p>{t('saveHint')}</p>
      <button className="secondary-button" type="button" disabled={disabled} onClick={onCancel}>{t('cancel')}</button>
      <button className="primary-button" type="button" disabled={disabled || !ready} onClick={() => onSave({ task, rule })}>{t('save')}</button></div>
  </>;
}
