import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, GitMerge } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { failureText } from '../failure-text';
import { BATCH_QUEUE_WAIT } from '../../shared/result-batch';
import type { ResultBatchCard, ResultBatchPreview, ResultBatchReceipt, ResultTrial } from '../../shared/result-batch';
import { adoptionText } from './adoption-language';
import { ChangedRequirements } from './ChangedRequirements';
import { presentationText } from './presentation-text';
import { ResultTrialReport } from './ResultTrialReport';
import { forgetTurns, stopTurns, takeTurns, useResultTurns } from '../result-turns';
import { turnText } from './result-turn-language';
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

interface BatchProps {
  projectId: string; language: LanguagePreference; onIntegrated: () => void; version: number;
  referenceKey?: string;
  onOpenCard?: (id: string) => void;
  changesFor?: (id: string) => (() => void) | undefined;
}

/** What changed since its last run keeps a card out until it goes on by itself. */
const heldBack = (row: ResultBatchCard) => !!row.requirements?.changed.length;

/** Only an explicit jump from the cards page opens this chooser. Ordinary tab switches preserve it. */
export const BatchVisit = createContext(0);

/** So many cards fit into one common look. */
const MOST_CARDS = 20;

export function BatchResults(props: BatchProps) {
  return <BatchPanel key={props.projectId} {...props} />;
}

function BatchPanel({ projectId, language, onIntegrated, onOpenCard, changesFor, version, referenceKey }: BatchProps) {
  const t = presentationText(language), turn = turnText(language);
  const turns = useResultTurns(projectId), moving = turns?.state === 'running' || turns?.state === 'stopping';
  const [expanded, setExpanded] = useState(!!turns);
  const [options, setOptions] = useState<ResultBatchCard[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [plan, setPlan] = useState<ResultBatchPreview>();
  const [history, setHistory] = useState<ResultBatchReceipt[]>([]);
  const [busy, setBusy] = useState<'prepare' | 'test' | 'submit'>();
  const [trial, setTrial] = useState<ResultTrial | null>(null);
  const [editing, setEditing] = useState(false);
  const [trialFailed, setTrialFailed] = useState(false);
  const trialRead = useRef(0);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const task = useRef(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const selection = useRef<HTMLDivElement>(null);
  const loading = useRef<HTMLParagraphElement>(null);
  const previous = useRef(referenceKey);
  const refreshed = useRef(version);
  const visit = useContext(BatchVisit);
  const seen = useRef(visit);
  useLayoutEffect(() => {
    if (visit === seen.current) return;
    seen.current = visit;
    setExpanded(true);
    const button = toggle.current;
    const target = button?.disabled ? button.closest<HTMLElement>('[role=tabpanel]') : button;
    target?.focus({ preventScroll: true });
  }, [visit]);

  // Hide the old image, feedback and diff before paint, even if the new access check is slow.
  useLayoutEffect(() => {
    if (previous.current === referenceKey) return;
    previous.current = referenceKey;
    task.current++;
    trialRead.current++;
    if (toggle.current?.closest('section')?.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true });
    setTrial(null); setTrialFailed(false); setEditing(false);
    setOptions(undefined); setPlan(undefined); setProblem('');
  }, [referenceKey]);

  function readTrial() {
    if (!window.studio.lastResultTrial) return;
    const token = ++trialRead.current;
    void window.studio.lastResultTrial(projectId).then(saved => {
      if (token !== trialRead.current) return;
      if (saved && saved.projectId !== projectId) throw Error();
      setTrial(saved);
      setTrialFailed(false);
    }).catch(() => {
      if (token === trialRead.current) { setTrial(null); setTrialFailed(true); }
    });
  }
  // A dialog refresh must not replace the report under an open feedback draft, even
  // if the previous read was already in flight when the person started editing.
  useLayoutEffect(() => {
    if (editing) trialRead.current++;
  }, [editing]);
  useEffect(() => {
    if (!busy && !editing) readTrial();
    return () => { trialRead.current++; };
  }, [projectId, version, expanded, referenceKey]);

  // A running card can leave the chooser empty. Retry on an explicit refresh only,
  // without invalidating the shared action token or an existing choice.
  useEffect(() => {
    if (refreshed.current === version) return;
    refreshed.current = version;
    if (expanded && !busy && !editing && !plan && (!options || options.length < 2 || options.some(row => row.individualPending || heldBack(row))))
      setAttempt(n => n + 1);
  }, [version, expanded, busy, editing, plan, options]);

  useEffect(() => {
    let open = true;
    if (window.studio.resultBatchHistory) void window.studio.resultBatchHistory(projectId)
      .then(rows => { if (open) setHistory(rows.filter(row => row.projectId === projectId)); }).catch(() => undefined);
    return () => { open = false; };
  }, [projectId, version]);

  // Keep the keyboard in this group when a focused control disappears. A person
  // who tabbed elsewhere while the list was loading must keep their new place.
  function reloadSelection() {
    selection.current?.focus({ preventScroll: true });
    setOptions(undefined);
    setProblem('');
    setAttempt(n => n + 1);
  }

  useEffect(() => {
    if (!expanded) return;
    const token = ++task.current;
    const beforeReplacingStatus = () => {
      if (loading.current === document.activeElement) selection.current?.focus({ preventScroll: true });
    };
    setSelected([]); setPlan(undefined); setOptions(undefined); setProblem('');
    void window.studio.resultBatchCandidates(projectId).then(rows => {
      if (token !== task.current) return;
      beforeReplacingStatus();
      setOptions(rows);
      const free = rows.filter(row => !heldBack(row));
      if (free.length === 2) setSelected(free.map(row => row.cardId));
    }).catch(error => {
      if (token !== task.current) return;
      beforeReplacingStatus();
      setProblem(String(error));
    });
    return () => { task.current++; };
  }, [projectId, expanded, attempt, referenceKey]);

  // The results on this page are only read again once no further card is on its way.
  const arrived = turns && !moving ? turns.done : 0, known = useRef(arrived);
  useEffect(() => {
    if (arrived && arrived !== known.current) onIntegrated();
    known.current = arrived;
  }, [arrived]);

  if (!window.studio.resultBatchCandidates) return null;
  const chosen = options?.filter(row => selected.includes(row.cardId)) ?? [];
  const held = options?.filter(heldBack) ?? [], free = options?.filter(row => !heldBack(row)) ?? [];
  const individual = (free.length === 1 ? free : chosen).filter(row => row.individualPending);
  /** The way to a card that only goes on by itself. */
  const single = (row: ResultBatchCard) => {
    const show = changesFor?.(row.cardId);
    const same = options?.some(other => other !== row && other.title === row.title);
    const label = <bdi>{row.title}{same && ' · ' + row.cardId}</bdi>;
    return show ? <button type="button" className="text-button result-batch-link" key={row.cardId}
      disabled={!!busy} onClick={show}>{t('showChanges')} · {label}</button> : <p key={row.cardId}>{label}</p>;
  };
  const singleHint = individual.length > 0 ? <div className="batch-individual">
    <p role="status">{t('singlePending')}</p>
    {individual.map(single)}
  </div> : null;
  const changes = adoptionText(language);
  const heldHint = held.length > 0 && <div className="batch-individual">
    <p role="status">{changes('leftOut')}</p>
    {held.map(row => <div key={row.cardId}>{single(row)}<ChangedRequirements items={row.requirements!.changed} language={language} limit={3} /></div>)}
  </div>;
  const all = selected.length >= Math.min(free.length, MOST_CARDS), at = turns?.cards[turns.done];
  const saveOpenCards = chosen.flatMap(row => row.openToken ? [row.openToken] : []);
  async function check(action: 'prepare' | 'test' | 'submit') {
    if (busy || editing || individual.length) return;
    const token = ++task.current;
    setBusy(action);
    setProblem('');
    try {
      if (action === 'prepare') {
        const cardIds = chosen.map(row => row.cardId);
        const result = await window.studio.previewResultBatch({ projectId, cardIds,
          ...(saveOpenCards.length > 0 && { saveOpenCards }) });
        if (token === task.current && result.projectId === projectId) setPlan(result);
      } else if (plan && action === 'test') {
        const saved = await window.studio.testResultBatch({ projectId, cardIds: plan.cardIds,
          previewToken: plan.previewToken, testOnly: true });
        if (token !== task.current) return;
        if (saved.projectId !== projectId || saved.resultHead !== plan.resultHead || saved.targetHead !== plan.targetHead ||
          saved.cards.length !== plan.cards.length || saved.cards.some((row, i) => row.cardId !== plan.cards[i]!.cardId ||
            row.sourceHead !== plan.cards[i]!.sourceHead)) throw Error(t('trialUnavailable'));
        trialRead.current++;
        setTrial(saved); setTrialFailed(false);
      } else if (plan) {
        const receipt = await window.studio.integrateResultBatch({ projectId, cardIds: plan.cardIds,
          previewToken: plan.previewToken, confirm: true });
        if (token !== task.current || receipt.projectId !== projectId) return;
        setHistory(previous => [receipt, ...previous]); setExpanded(false); setPlan(undefined);
        onIntegrated();
      }
    } catch (error) {
      if (token === task.current) {
        setProblem(error instanceof Error ? error.message : t('fail'));
        setPlan(undefined);
        if (action === 'test') readTrial();
        // Choosing fewer cards can be all it takes. After a test the whole choice is read again.
        if (action !== 'prepare') setOptions(undefined);
      }
    } finally {
      // Only this action holds the lock, including when its response was discarded.
      setBusy(undefined);
    }
  }
  return <section className="batch-results">
    <button ref={toggle} className="result-action-title" type="button" aria-expanded={expanded} disabled={!!busy}
      onClick={() => setExpanded(!expanded)}><GitMerge size={16} />{t('merge')}<ChevronRight size={16} /></button>
    {expanded && <div ref={selection} className="batch-selection" role="group" aria-label={t('merge')} tabIndex={-1} inert={editing}>
      {problem && <><p role="alert">{failureText(problem) === BATCH_QUEUE_WAIT ? t('queueWait') : shownFailure(language, problem)}</p>
        <button type="button" className="text-button" onClick={reloadSelection}>{t('fail')}</button></>}
      {turns ? <>
        <p role="status">{moving ? turn('now', turns.done + 1, turns.cards.length, at!.title) : turns.state === 'done' ? turn('done', turns.done) : turn('stopped', turns.done, turns.cards.length)}
          {turns.state === 'stopping' && ' ' + turn('stopping')}</p>
        {turns.problem !== undefined && at && <><p role="alert">{turn('stuck', shownFailure(language, turns.problem))}</p>{single(at)}</>}
        <div className="project-result-actions">
          {turns.state === 'running' && turns.done + 1 < turns.cards.length && <button type="button" className="text-button" onClick={() => stopTurns(projectId)}>{turn('stop')}</button>}
          {!moving && <button type="button" className="secondary-button" onClick={() => { reloadSelection(); forgetTurns(projectId); }}>{turn('more')}</button>}
        </div>
      </> : !options ? !problem && <p ref={loading} role="status" tabIndex={0}>{t('wait')}</p> : free.length < 2 ? <>{options.length < 2 && <p role="status">{t('missing')}</p>}{singleHint}{heldHint}</>
        : plan ? <>
          <div className="batch-target"><strong>{plan.targetBranch}</strong><code>{plan.targetHead.slice(0, 9)} → {plan.resultHead.slice(0, 9)}</code></div>
          {plan.cards.map(row => <Fragment key={row.cardId}><div className="batch-target"><bdi>{row.title}</bdi><code>{row.sourceHead.slice(0, 9)}</code></div>
            {!!row.requirements?.nearby.length && <div className="batch-concerns">{row.requirements.nearby.some(item => !item.talkOnly) ? <p data-warning>{changes('mayConcern')}</p> : <p>{changes('talkSince')}</p>}<ChangedRequirements items={row.requirements.nearby} language={language} /></div>}</Fragment>)}
          <details className="batch-changes" open><summary>{t('compare')}</summary>
            <Patch diff={plan.diff} />
          </details>
          {plan.script ? <>
            <strong>npm run {plan.script.name}</strong>
            <pre>{[plan.script.pre, plan.script.body, plan.script.post].filter(Boolean).join('\n')}</pre>
            <p>{t('warning')}{plan.openFiles && ` ${t('ownFiles')}`}</p>
          </> : <div className="batch-concerns"><strong>{changes('noTest')}</strong><p data-warning>{turn('inTurn')}</p></div>}
          <div className="project-result-actions">
            {plan.script ? <><button type="button" className="primary-button" disabled={!!busy} onClick={() => void check('test')}>
              {t(busy === 'test' ? 'running' : 'test')}</button>
            <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void check('submit')}>
              {t(busy === 'submit' ? 'running' : 'accept')}</button></>
              : <button type="button" className="primary-button" onClick={() => { setPlan(undefined); void takeTurns(plan); }}>{changes('withoutTest')} · {plan.cards.length}</button>}
            <button type="button" className="text-button" disabled={!!busy} onClick={() => setPlan(undefined)}>{t('edit')}</button>
          </div>
        </> : <>
          <p>{t('choose')}</p>
          {free.length > 2 && <button type="button" className="text-button" disabled={!!busy}
            onClick={() => setSelected(all ? [] : free.slice(0, MOST_CARDS).map(row => row.cardId))}>{turn(all ? 'none' : 'all')}</button>}
          {free.map(row => <label key={row.cardId} className="batch-target">
            <input type="checkbox" checked={selected.includes(row.cardId)} disabled={!!busy || (selected.length >= MOST_CARDS && !selected.includes(row.cardId))}
              onChange={() => setSelected(ids => ids.includes(row.cardId) ? ids.filter(id => id !== row.cardId) : [...ids, row.cardId])} />
            <bdi>{row.title}</bdi><code>{row.openToken ? t('unsaved') : row.sourceHead.slice(0, 9)}</code>
          </label>)}
          {singleHint ?? (saveOpenCards.length > 0 && <p>{t('saveHelp')}</p>)}{heldHint}
          <button type="button" className="secondary-button" disabled={!!busy || selected.length < 2 || individual.length > 0}
            onClick={() => void check('prepare')}>{t(busy ? 'wait' : saveOpenCards.length ? 'save' : 'compare')} · {selected.length}</button>
        </>}
    </div>}
    {trial && <ResultTrialReport key={trial.id} trial={trial} language={language} disabled={!!busy} refresh={readTrial}
      editing={editing} onEditing={setEditing} onOpenCard={onOpenCard} onSaved={() => {
        setPlan(undefined); setAttempt(n => n + 1);
      }} />}
    {trialFailed && <p role="alert">{t('trialUnavailable')}</p>}
    {history.slice(0, expanded ? 10 : 1).map(row => <p key={row.integratedHead} className="batch-receipt">
      {t('merged')} · {row.targetBranch} · <code>{row.integratedHead.slice(0, 9)}</code> · npm run {row.scriptName}
      {' · '}{new Date(row.integratedAt).toLocaleString(language)}</p>)}
  </section>;
}
