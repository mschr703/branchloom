import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { ResumePausedRun } from './AnswerPause';
import { decisionCopy } from './decision-language';
import { languageLocale, languageText } from '../language';
import { AgentIdentity } from './AgentIdentity';
import { useDecisionPart } from './DecisionParts';
import { ListGlide } from './ListGlide';
import { useEffect, useMemo, useRef, useState } from 'react';
import { answerable, type AgentQuestion, type AgentQuestionSuggestion } from '../../shared/agent-questions';
import { suggestAgentQuestionGroups } from '../../shared/agent-question-suggestions';
import { useVisibleInboxRefresh } from '../inbox-refresh';
import { notifyInboxChanged } from '../decision-navigation';

function questionTime(askedAt: string, locale: string, t: typeof decisionCopy.de) {
  return Number.isFinite(Date.parse(askedAt)) ? new Date(askedAt).toLocaleString(locale, {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : t.unknownTime;
}

function status(question: AgentQuestion, t: typeof decisionCopy.de): string {
  if (question.replaced) return t.replacedAnswer;
  if (question.receivedLater) return t.receivedLater;
  if (question.blocked === 'unverified') return t.unverifiedAnswer;
  if (question.blocked === 'size') return t.answersTooLong;
  if (question.blocked === 'sensitive') return t.answersSensitive;
  if (question.blocked === 'resume') return t.resumeWithoutAnswers;
  if (question.paused) return t.pausedDelivery;
  if (question.ended) return question.inRound ? t.endedInRound : t.askedAndEnded;
  if (question.receivable && question.oneShot) return t.answerAfterRun;
  if (question.continued) return t.continuedDelivery;
  if (question.delivery === 'delivered') return t.delivered;
  if (question.delivery === 'prepared') return question.sessionState === 'running' && !question.oneShot ? t.prepared : t.nextStart;
  if (question.delivery === 'stale') return t.stale;
  if (question.delivery === 'failed') return t.failed;
  if (question.cardArchived) return t.archiveDelivery;
  if (question.sessionState !== 'running') return t.endedDelivery;
  if (question.cardChanged) return t.changedDelivery;
  if (!question.receivable) return t.newerDelivery;
  return t.openQuestion;
}

type WaitingAnswer = AgentQuestion & { answerId: string; answer: string };
function canRevise(item: AgentQuestion): item is WaitingAnswer {
  return Boolean(item.canRevise && item.answerId && item.answer && !item.replaced && !item.receivedLater);
}

export function AgentQuestionSuggestionList({ questions, suggestions, disabled, onSelect }: {
  questions: AgentQuestion[]; suggestions: AgentQuestionSuggestion[]; disabled: boolean;
  onSelect: (questionIds: string[]) => void;
}) {
  const t = decisionCopy[useUiLanguage()];
  if (!suggestions.length) return null;
  return <div className="agent-question-suggestions" aria-label={t.suggestQuestions}><h4>{t.similar}</h4><p>{t.similarHint}</p>{suggestions.map((suggestion) => <div className="agent-question-suggestion" key={suggestion.questionIds.join(':')}>
    <div><strong>{t.similarCount.replaceAll('{count}', String(suggestion.questionIds.length))}</strong><small>{t.terms}: {suggestion.commonTerms.join(', ')}</small><ul>{suggestion.questionIds.map((id) => { const item = questions.find((question) => question.id === id)!; return <li key={id}>{item.cardTitle}: {item.question}</li>; })}</ul></div>
    <button type="button" className="decision-subaction" disabled={disabled} onClick={() => onSelect(suggestion.questionIds)}>{t.recipients}</button>
  </div>)}</div>;
}

export function AgentQuestions({ projectId, focusQuestion, onFocusConsumed, onOpenCard, onOpenSession }: {
  focusQuestion?: string; onFocusConsumed?: () => void;
  projectId: string; onOpenCard: (cardId: string) => void; onOpenSession: (sessionId: string) => void;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [answer, setAnswer] = useState('');
  const [editing, setEditing] = useState<WaitingAnswer & { omitQuestion?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const polling = useRef(false);
  const request = useRef(0);
  const composeRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDetailsElement>(null);
  const editOrigin = useRef<HTMLButtonElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const activeProject = useRef(projectId);
  activeProject.current = projectId;

  useEffect(() => {
    let active = true;
    const token = ++request.current;
    setBusy(false); setQuestions([]); setSelected([]); setAnswer(''); setEditing(undefined); setLoading(true); setError(''); setNotice('');
    void window.studio.agentQuestions(projectId).then((items) => { if (active && token === request.current) { setQuestions(items); setLoading(false); } },
      (reason: unknown) => { if (active && token === request.current) { setError(reason instanceof Error ? reason.message : String(reason)); setLoading(false); } });
    return () => { active = false; };
  }, [projectId]);

  async function refresh(quiet = false) {
    if (polling.current || busy || loading) return;
    polling.current = true;
    const token = ++request.current;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const items = await window.studio.agentQuestions(projectId);
      if (activeProject.current !== projectId || request.current !== token) return;
      setQuestions(items);
      setSelected((previous) => previous.filter((id) => items.some((item) => item.id === id && answerable(item))));
    } catch (reason) { if (activeProject.current === projectId && request.current === token) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { polling.current = false; if (!quiet && activeProject.current === projectId) setLoading(false); }
  }

  useVisibleInboxRefresh(() => { void refresh(true); });

  useEffect(() => {
    if (busy || editing || !editOrigin.current) return;
    const target = noticeRef.current ?? editOrigin.current;
    const history = target.closest('details');
    if (history) history.open = true;
    target.focus();
    editOrigin.current = null;
  }, [busy, editing]);

  async function sendAnswer() {
    if (!canSend) return;
    const token = ++request.current;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.answerAgentQuestions({ projectId, questionIds: editing ? [editing.id] : selected,
        ...(editing && { expectedAnswerId: editing.answerId }),
        ...(answerOnly && { standalone: true }),
        expectedRevisions: Object.fromEntries(picked.map((item) => [item.id, editing?.currentRevision ?? item.cardRevision])), answer });
      if (request.current !== token || activeProject.current !== projectId) return;
      setAnswer(''); setSelected([]); setEditing(undefined);
      setNotice(confirmAgain ? t.confirmedAgain : editing ? t.revisionSaved : t.answerSaved);
      const items = await window.studio.agentQuestions(projectId);
      if (request.current !== token || activeProject.current !== projectId) return;
      setQuestions(items);
      if (!editing && items.some(item => selected.includes(item.id) && item.blocked)) setNotice('');
      notifyInboxChanged();
    } catch (reason) { if (request.current === token) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (request.current === token) setBusy(false); }
  }

  const suggestions = useMemo(() => suggestAgentQuestionGroups(questions), [questions]);
  // Keep the original recipient and answer ID even if a refresh brings in a newer answer.
  const picked = editing ? [editing] : selected.map((id) => questions.find((item) => item.id === id)).filter((item): item is AgentQuestion => Boolean(item));
  const staleEdit = editing && !questions.some(item => item.projectId === projectId && item.id === editing.id
    && item.standalone === editing.standalone && item.blocked === editing.blocked
    && editing.currentRevision >= (item.workRevision ?? item.currentRevision)
    && item.answerId === editing.answerId && item.cardRevision === editing.cardRevision && canRevise(item));
  const answerOnly = editing?.standalone || editing?.omitQuestion;
  const confirmAgain = editing?.blocked === 'unverified' && answer.trim() === editing.answer;
  const canSend = !loading && !busy && Boolean(answer.trim()) && (editing
    ? !staleEdit && (confirmAgain || editing.omitQuestion || answer.trim() !== editing.answer)
    : picked.length === selected.length && picked.length >= 1 && picked.every(answerable)
      && (picked.length === 1 || new Set(picked.map((item) => item.cardId)).size >= 2));
  const submitText = editing ? (busy ? t.saving : confirmAgain ? t.confirmAgain : t.saveRevision)
    : busy ? t.sending : picked.length === 1 ? t.send : t.sendOnce;
  const open = questions.filter(item => answerable(item) || item.paused || item.blocked);
  const canGroup = new Set(questions.filter(answerable).map(item => item.cardId)).size >= 2;
  const history = questions.filter(item => !open.includes(item));
  const review = (ids: string[]) => {
    if (editing) return;
    setSelected(ids.filter(id => questions.some(item => item.id === id && answerable(item))));
    requestAnimationFrame(() => composeRef.current?.querySelector('textarea')?.focus());
  };

  useEffect(() => {
    if (!focusQuestion || loading || busy || editing) return;
    const target = questions.find(q => q.id === focusQuestion && q.projectId === projectId);
    // Never redirect an existing draft to a different question.
    if (target && answerable(target) && !answer && !selected.length) review([target.id]);
    else if (target) {
      if (!open.includes(target) && historyRef.current) historyRef.current.open = true;
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-agent-question-id]'))
        .find(node => node.dataset.agentQuestionId === target.id);
      if (!answer && !selected.length) row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ block: 'center' });
    }
    onFocusConsumed?.();
  }, [focusQuestion, loading, busy, projectId, questions, answer, selected, editing, onFocusConsumed]);

  function renderQuestion(item: AgentQuestion) {
    const selectable = answerable(item) && canGroup;
    const edit = item.blocked === 'unverified' ? t.reviewAnswer : t.editAnswer;
    const Choice = selectable ? 'label' : 'div';
    return <article data-glide className="agent-question-row" key={item.id} data-agent-question-id={item.id} tabIndex={-1}>
      <Choice className="agent-question-choice">
        {selectable && <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || !!editing}
          onChange={event => {
            const checked = event.currentTarget.checked;
            setSelected(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
          }} />}
        <span>
          <strong>{item.question}</strong>
          <span className="agent-question-from">
            <AgentIdentity sessionId={item.sessionId} name={item.agentName} />
            <time dateTime={item.askedAt}>{questionTime(item.askedAt, locale, t)}</time>
          </span>
          <small title={`${t.revision} ${item.cardRevision} · ${t.session} #${item.sessionId.slice(0, 8)}`}>{item.cardTitle}</small>
        </span>
      </Choice>
      <div className="agent-question-links">
        {answerable(item) && <button type="button" className="secondary-button" disabled={busy || !!editing}
          aria-label={`${t.respond} · ${item.agentName} · ${item.cardTitle}`}
          onClick={() => review([item.id])}>{t.respond}</button>}
        {item.paused && <ResumePausedRun language={language} sessionId={item.sessionId} title={item.cardTitle} onResumed={() => refresh(true)} />}
        {canRevise(item) && <button type="button" className="secondary-button"
          disabled={busy || loading || !!editing || !!selected.length || !!answer}
          aria-label={`${edit} · ${item.cardTitle} · ${item.question}`}
          onClick={event => {
            editOrigin.current = event.currentTarget;
            setEditing(item); setAnswer(item.answer); setNotice(''); setError('');
          }}>{edit}</button>}
        <button type="button" className="decision-subaction" onClick={() => onOpenCard(item.cardId)}>{t.card}</button>
        <button type="button" className="decision-subaction" onClick={() => onOpenSession(item.sessionId)}>{t.session}</button>
      </div>
      {(!item.receivable || item.oneShot) && <div className="agent-question-answer">
        {item.answer && (item.answer.length > 240 || item.blocked === 'sensitive'
          ? <details><summary>{t.yourAnswer}</summary><p>{item.answer}</p></details>
          : <p><strong>{t.yourAnswer}</strong> {item.answer}</p>)}
        <span>{status(item, t)}{item.deliveryNote ? ` · ${item.deliveryNote}` : ''}</span>
      </div>}
    </article>;
  }

  const spokenFor = useDecisionPart(open.length || error || selected.length || editing ? 'open' : loading ? 'loading' : 'quiet');
  return <section className="agent-questions" aria-label={t.questions} data-spoken-for={spokenFor || undefined} hidden={spokenFor && !notice && !history.length}>
    {!spokenFor && <div className="agent-questions-heading">
      <h3>{t.questions}</h3>
      {!loading && !error && <span>{open.length ? `${open.length} ${t.openCount}` : t.noQuestions}</span>}
      <button className="decision-subaction" type="button" disabled={loading || busy} onClick={() => void refresh()}>{t.refresh}</button>
    </div>}
    {loading && !spokenFor && <p role="status">{t.loadingQuestions}</p>}
    {error && !editing && <p className="inline-error" role="alert">{shownFailure(language, error)}</p>}
    {notice && <p ref={noticeRef} tabIndex={-1} className="inline-note" role="status">{notice}</p>}
    {open.length > 0 && <div className="agent-question-list">
      {canGroup && <p>{t.questionHint}</p>}
      {open.map(renderQuestion)}
    </div>}
    <AgentQuestionSuggestionList questions={questions} suggestions={suggestions} disabled={busy || loading || !!editing} onSelect={review} />
    {(editing || selected.length > 0) && <div ref={composeRef} className="agent-question-compose">
      <p>{editing ? t.reviseOnly : picked.length === 1 ? t.reviewBefore
        : t.reviewMany.replace('{count}', String(picked.length)).replace('{cards}', String(new Set(picked.map((item) => item.cardId)).size))}</p>
      <ul className="agent-question-recipients">{picked.map(item => <li key={item.id}>
        <span><AgentIdentity sessionId={item.sessionId} name={item.agentName} /> · {t.session} #{item.sessionId.slice(0, 8)}
          <br /><strong>{item.cardTitle}</strong> · {t.revision} {editing?.currentRevision ?? item.cardRevision}<br />{item.question}</span>
        {editing ? <button type="button" className="decision-subaction" disabled={busy}
          onClick={() => { setEditing(undefined); setAnswer(''); setError(''); }}>{languageText(language, 'cancel')}</button>
          : <button type="button" className="decision-subaction" disabled={busy} aria-label={t.deselectCard.replace('{title}', () => item.cardTitle)}
            onClick={() => setSelected(current => current.filter(id => id !== item.id))}>{t.deselect}</button>}
      </li>)}</ul>
      <label>{picked.length === 1 ? t.answer : t.sharedAnswer}<textarea value={answer} disabled={busy} autoFocus={!!editing}
        onChange={event => setAnswer(event.target.value)} maxLength={4_000} rows={editing ? 6 : 3}
        placeholder={picked.length === 1 ? t.answerHint : t.sharedAnswerHint} /></label>
      {editing && (editing.standalone || editing.blocked === 'size' || editing.blocked === 'sensitive' || editing.blocked === 'unverified') && <>
        <label><span className="agent-question-choice"><input type="checkbox" checked={!!answerOnly}
          disabled={busy || editing.standalone || staleEdit} aria-describedby={`answer-only-${editing.id}`}
          onChange={event => setEditing({ ...editing, omitQuestion: event.currentTarget.checked })} />{t.onlyAnswer}</span></label>
        <p id={`answer-only-${editing.id}`}>{t.onlyAnswerHint}</p>
      </>}
      {editing?.blocked === 'unverified' && <p>{t.unverifiedAnswer}</p>}
      {editing?.cardChanged && !staleEdit && <p>{t.checkChangedTask}</p>}
      {staleEdit && <p role="alert">{t.answerChanged}</p>}
      {editing && error && <p className="inline-error" role="alert">{shownFailure(language, error)}</p>}
      <button className="primary-button" type="button" disabled={!canSend} onClick={() => void sendAnswer()}>{submitText}</button>
    </div>}
    {history.length > 0 && <details ref={historyRef} className="agent-question-history" open={Boolean(notice)}>
      <summary>{t.questionHistory} ({history.length})</summary>
      {history.map(renderQuestion)}
    </details>}
    <ListGlide within=".decision-page" on={open.map(item => item.id).join()} />
  </section>;
}
