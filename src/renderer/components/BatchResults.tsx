import { useEffect, useRef, useState } from 'react';
import { ChevronRight, GitMerge } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import type { ResultBatchApproval, ResultBatchCard, ResultBatchPreview, ResultBatchReceipt } from '../../shared/result-batch';
import { presentationText } from './presentation-text';
import './result-actions.css';

// Retain the complete patch for review. Only compact Git's metadata hashes in
// the display, keeping both complete IDs available on hover.
function Patch({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  if (lines.length > 2000) return <pre tabIndex={0} className="batch-diff">{diff}</pre>;
  return <pre tabIndex={0} className="batch-diff">{lines.map((line, i) => {
    const index = /^index ([a-f0-9]{40,64})\.\.([a-f0-9]{40,64})( [0-7]+)?$/.exec(line);
    const kind = line.startsWith('diff --git ') ? 'file' : index || line.startsWith('@@') ? 'info' :
      line.startsWith('+') ? 'added' : line.startsWith('-') ? 'deleted' : undefined;
    return <span key={i} data-kind={kind} title={index ? line : undefined}>{index ?
      'index ' + index[1]!.slice(0, 9) + '..' + index[2]!.slice(0, 9) + (index[3] ?? '') : line}{i < lines.length - 1 ? '\n' : ''}</span>;
  })}</pre>;
}

export function BatchResults({ projectId, language, onIntegrated, version }: {
  projectId: string; language: LanguagePreference; onIntegrated: () => void; version: number;
}) {
  const t = presentationText(language);
  const [expanded, setExpanded] = useState(false);
  const [options, setOptions] = useState<ResultBatchCard[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [plan, setPlan] = useState<ResultBatchPreview>();
  const [history, setHistory] = useState<ResultBatchReceipt[]>([]);
  const [busy, setBusy] = useState<'prepare' | 'submit'>();
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const task = useRef(0);

  useEffect(() => {
    let open = true;
    if (window.studio.resultBatchHistory) void window.studio.resultBatchHistory(projectId)
      .then(rows => { if (open) setHistory(rows.filter(row => row.projectId === projectId)); }).catch(() => undefined);
    return () => { open = false; };
  }, [projectId, version]);

  useEffect(() => {
    if (!expanded) return;
    const token = ++task.current;
    setSelected([]); setPlan(undefined); setOptions(undefined); setProblem('');
    void window.studio.resultBatchCandidates(projectId).then(rows => {
      if (token !== task.current) return;
      setOptions(rows);
      if (rows.length === 2) setSelected(rows.map(row => row.cardId));
    }).catch(error => { if (token === task.current) setProblem(String(error)); });
    return () => { task.current++; };
  }, [projectId, expanded, attempt]);

  if (!window.studio.resultBatchCandidates) return null;
  async function check(approval?: ResultBatchApproval) {
    if (busy) return;
    const token = ++task.current;
    setBusy(approval ? 'submit' : 'prepare');
    setProblem('');
    try {
      if (!approval) {
        const cardIds = options!.filter(row => selected.includes(row.cardId)).map(row => row.cardId);
        const result = await window.studio.previewResultBatch({ projectId, cardIds });
        if (token === task.current && result.projectId === projectId) setPlan(result);
      } else {
        const receipt = await window.studio.integrateResultBatch(approval);
        if (token !== task.current || receipt.projectId !== projectId) return;
        setHistory(previous => [receipt, ...previous]); setExpanded(false); setPlan(undefined);
        onIntegrated();
      }
    } catch (error) {
      if (token === task.current) {
        setProblem(error instanceof Error ? error.message : t('fail'));
        setPlan(undefined);
      }
    } finally { if (token === task.current) setBusy(undefined); }
  }
  return <section className="batch-results">
    <button className="result-action-title" type="button" aria-expanded={expanded} disabled={!!busy}
      onClick={() => setExpanded(!expanded)}><GitMerge size={16} />{t('merge')}<ChevronRight size={16} /></button>
    {expanded && <div className="batch-selection">
      {problem ? <><p role="alert">{shownFailure(language, problem)}</p>
        <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>{t('fail')}</button></>
        : !options ? <p role="status">{t('wait')}</p> : options.length < 2 ? <p>{t('missing')}</p>
        : plan ? <>
          <div className="batch-target"><strong>{plan.targetBranch}</strong><code>{plan.targetHead.slice(0, 9)} → {plan.resultHead.slice(0, 9)}</code></div>
          {plan.cards.map(row => <div key={row.cardId} className="batch-target"><bdi>{row.title}</bdi><code>{row.sourceHead.slice(0, 9)}</code></div>)}
          <details className="batch-changes" open><summary>{t('compare')}</summary>
            <Patch diff={plan.diff} />
          </details>
          <strong>npm run {plan.script.name}</strong>
          <pre>{[plan.script.pre, plan.script.body, plan.script.post].filter(Boolean).join('\n')}</pre>
          <p>{t('warning')}{plan.openFiles && ` ${t('ownFiles')}`}</p>
          <div className="project-result-actions">
            <button type="button" className="primary-button" disabled={!!busy} onClick={() => void check({ projectId,
              cardIds: plan.cardIds, previewToken: plan.previewToken, confirm: true })}>{t(busy ? 'running' : 'accept')}</button>
            <button type="button" className="text-button" disabled={!!busy} onClick={() => setPlan(undefined)}>{t('edit')}</button>
          </div>
        </> : <>
          <p>{t('choose')}</p>
          {options.map(row => <label key={row.cardId} className="batch-target">
            <input type="checkbox" checked={selected.includes(row.cardId)} disabled={!!busy || (selected.length >= 20 && !selected.includes(row.cardId))}
              onChange={() => setSelected(ids => ids.includes(row.cardId) ? ids.filter(id => id !== row.cardId) : [...ids, row.cardId])} />
            <bdi>{row.title}</bdi><code>{row.sourceHead.slice(0, 9)}</code>
          </label>)}
          <button type="button" className="secondary-button" disabled={!!busy || selected.length < 2}
            onClick={() => void check()}>{t(busy ? 'wait' : 'compare')} · {selected.length}</button>
        </>}
    </div>}
    {history.slice(0, expanded ? 10 : 1).map(row => <p key={row.integratedHead} className="batch-receipt">
      {t('merged')} · {row.targetBranch} · <code>{row.integratedHead.slice(0, 9)}</code> · npm run {row.scriptName}
      {' · '}{new Date(row.integratedAt).toLocaleString(language)}</p>)}
  </section>;
}
