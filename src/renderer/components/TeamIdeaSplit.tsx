import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Split } from 'lucide-react';
import { ideaPassages, type IdeaPart } from '../../shared/idea-split';
import { TEAM_ORDER_LOCKED } from '../../shared/team-run-order';
import type { TeamIdeaRow } from '../../shared/team-trello';
import { useUiLanguage } from '../ui-language';
import { SplitEditor } from './IdeaSplitPanel';
import { ideaSplitText } from './idea-split-language';
import './idea-split.css';

/** One step at a time. After a failure the collection is read again, because only the answer may have been lost. */
function useRequest(onFailed: () => void) {
  const t = ideaSplitText(useUiLanguage(), true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); }
    catch (reason) { setError(t(String(reason).includes(TEAM_ORDER_LOCKED) ? 'blocked' : 'lost')); onFailed(); }
    finally { setBusy(false); }
  }
  return { busy, error, run, clear: () => setError('') };
}

/** Below the full text of an open idea. Nothing is guessed, and nothing is saved before the last button. */
export function TeamIdeaDivide({ title, text, editing, onEditing, onSplit, onFailed }: {
  title: string; text: string; editing: boolean; onEditing(editing: boolean): void; onSplit(parts: { task: IdeaPart; rule: IdeaPart }): Promise<void>; onFailed(): void;
}) {
  const language = useUiLanguage(), t = ideaSplitText(language, true);
  const passages = useMemo(() => ideaPassages(text), [text]);
  const request = useRequest(onFailed);
  const start = useRef<HTMLButtonElement>(null), wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) start.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
  if (passages.length < 2) return null;
  if (!editing) return <div className="team-idea-divide"><p>{t('intro')}</p>
    <button type="button" className="text-button" ref={start} onClick={() => { request.clear(); onEditing(true); }}><Split size={15} aria-hidden /> {t('split')}</button></div>;
  return <section className="idea-split team-idea-editor" aria-label={t('heading')}><p>{t('pick')}</p>
    <SplitEditor title={title} passages={passages} language={language} shared disabled={request.busy} error={request.error}
      onCancel={() => onEditing(false)} onSave={parts => void request.run(() => onSplit(parts))} /></section>;
}

/** How a mixed idea and its two parts belong together. Everybody who sees the list may follow it. */
export function TeamIdeaParts({ split, find, onShow, onUndo, onFailed }: {
  split: NonNullable<TeamIdeaRow['split']>; find(id: string): TeamIdeaRow | undefined; onShow(idea: TeamIdeaRow): void; onUndo(): Promise<void>; onFailed(): void;
}) {
  const t = ideaSplitText(useUiLanguage(), true);
  const request = useRequest(onFailed);
  const link = (id: string, label: string) => {
    const idea = find(id);
    return idea && <span key={id}>{label} <button type="button" className="text-button" aria-label={`${label}: ${idea.title}`} onClick={() => onShow(idea)}><bdi>{idea.title}</bdi></button></span>;
  };
  if (split.role !== 'source') return <div className="team-idea-parts">{link(split.sourceId, t(split.role === 'rule' ? 'ruleOf' : 'taskOf'))}</div>;
  return <div className="team-idea-parts">
    {link(split.ruleId, t('rule'))}{link(split.taskId, t('task'))}
    {split.undo && <button type="button" className="text-button" title={t('undoHint')} disabled={request.busy} onClick={() => void request.run(onUndo)}>{t('undo')}</button>}
    {request.error && <p role="alert">{request.error}</p>}
  </div>;
}
