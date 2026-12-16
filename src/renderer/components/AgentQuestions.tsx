import { AgentIdentity } from './AgentIdentity';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentQuestion, AgentQuestionSuggestion } from '../../shared/agent-questions';
import { suggestAgentQuestionGroups } from '../../shared/agent-question-suggestions';
import { useVisibleInboxRefresh } from '../inbox-refresh';
import { notifyInboxChanged } from '../decision-navigation';

function questionTime(askedAt: string) {
  return Number.isFinite(Date.parse(askedAt)) ? new Date(askedAt).toLocaleString('de-DE', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : 'Zeitpunkt unbekannt';
}

function status(question: AgentQuestion): string {
  if (question.delivery === 'delivered') return 'An diese Sitzung zugestellt · Übernahme nicht belegt';
  if (question.delivery === 'prepared') return 'Antwort gespeichert · Zustellung ungeklärt';
  if (question.delivery === 'stale') return 'Antwort gespeichert · Sitzung oder Karte inzwischen geändert';
  if (question.delivery === 'failed') return 'Antwort gespeichert · Zustellung fehlgeschlagen';
  if (question.cardArchived) return 'Karte archiviert · nicht zustellbar';
  if (question.sessionState !== 'running') return 'Sitzung beendet · nicht zustellbar';
  if (question.currentRevision !== question.cardRevision) return 'Karte geändert · nicht zustellbar';
  if (!question.receivable) return 'Neuere Kartensitzung · nicht zustellbar';
  return 'Offene Agentenfrage';
}

export function AgentQuestionSuggestionList({ questions, suggestions, disabled, onSelect }: {
  questions: AgentQuestion[]; suggestions: AgentQuestionSuggestion[]; disabled: boolean;
  onSelect: (questionIds: string[]) => void;
}) {
  if (!suggestions.length) return null;
  return <div className="agent-question-suggestions" aria-label="Ähnliche Fragen vorschlagen"><h4>Ähnliche offene Fragen</h4><p>Wortlaut-Hinweise, keine gemeinsame Entscheidung. Prüfe Geltungsbereich und Empfänger vor einer Antwort.</p>{suggestions.map((suggestion) => <div className="agent-question-suggestion" key={suggestion.questionIds.join(':')}>
    <div><strong>{suggestion.questionIds.length} Fragen aus {suggestion.questionIds.length} Karten</strong><small>Gemeinsame Begriffe: {suggestion.commonTerms.join(', ')}</small><ul>{suggestion.questionIds.map((id) => { const item = questions.find((question) => question.id === id)!; return <li key={id}>{item.cardTitle}: {item.question}</li>; })}</ul></div>
    <button type="button" className="decision-subaction" disabled={disabled} onClick={() => onSelect(suggestion.questionIds)}>Empfänger prüfen</button>
  </div>)}</div>;
}

export function AgentQuestions({ projectId, onOpenCard, onOpenSession }: {
  projectId: string; onOpenCard: (cardId: string) => void; onOpenSession: (sessionId: string) => void;
}) {
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const polling = useRef(false);
  const request = useRef(0);
  const composeRef = useRef<HTMLDivElement>(null);
  const activeProject = useRef(projectId);
  activeProject.current = projectId;

  useEffect(() => {
    let active = true;
    const token = ++request.current;
    setBusy(false); setQuestions([]); setSelected([]); setAnswer(''); setLoading(true); setError(''); setNotice('');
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
      setSelected((previous) => previous.filter((id) => items.some((item) => item.id === id && item.receivable)));
    } catch (reason) { if (activeProject.current === projectId && request.current === token) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { polling.current = false; if (!quiet && activeProject.current === projectId) setLoading(false); }
  }

  useVisibleInboxRefresh(() => { void refresh(true); });

  async function sendAnswer() {
    if (!canSend) return;
    const token = ++request.current;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.answerAgentQuestions({ projectId, questionIds: selected,
        expectedRevisions: Object.fromEntries(picked.map((item) => [item.id, item.cardRevision])), answer });
      if (request.current !== token || activeProject.current !== projectId) return;
      setAnswer(''); setSelected([]);
      const items = await window.studio.agentQuestions(projectId);
      if (request.current !== token || activeProject.current !== projectId) return;
      setQuestions(items);
      notifyInboxChanged();
      setNotice('Antwort gespeichert. In den früheren Fragen siehst du die Zustellung je Sitzung.');
    } catch (reason) { if (request.current === token) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (request.current === token) setBusy(false); }
  }

  const suggestions = useMemo(() => suggestAgentQuestionGroups(questions), [questions]);
  const picked = selected.map((id) => questions.find((item) => item.id === id)).filter((item): item is AgentQuestion => Boolean(item));
  const canSend = !loading && picked.length === selected.length && picked.length >= 1 && picked.every((item) => item.receivable)
    && (picked.length === 1 || new Set(picked.map((item) => item.cardId)).size >= 2)
    && Boolean(answer.trim()) && !busy;
  const open = questions.filter(item => item.receivable);
  const history = questions.filter(item => !item.receivable);
  const review = (ids: string[]) => {
    setSelected(ids.filter(id => open.some(item => item.id === id)));
    requestAnimationFrame(() => composeRef.current?.querySelector('textarea')?.focus());
  };

  function renderQuestion(item: AgentQuestion) {
    return <article className="agent-question-row" key={item.id} data-agent-question-id={item.id}>
      <label className="agent-question-choice">
        {item.receivable && <input type="checkbox" checked={selected.includes(item.id)} disabled={busy}
          onChange={event => {
            const checked = event.currentTarget.checked;
            setSelected(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
          }} />}
        <span>
          <span className="agent-question-from">
            <AgentIdentity sessionId={item.sessionId} name={item.agentName} />
            <time dateTime={item.askedAt}>{questionTime(item.askedAt)}</time>
          </span>
          <strong>{item.question}</strong>
          <small>{item.cardTitle} · Revision {item.cardRevision} · Sitzung #{item.sessionId.slice(0, 8)}</small>
        </span>
      </label>
      <div className="agent-question-links">
        {item.receivable && <button type="button" className="secondary-button small" disabled={busy}
          onClick={() => review([item.id])}>Antworten</button>}
        <button type="button" className="decision-subaction" onClick={() => onOpenCard(item.cardId)}>Karte</button>
        <button type="button" className="decision-subaction" onClick={() => onOpenSession(item.sessionId)}>Sitzung</button>
      </div>
      {!item.receivable && <div className="agent-question-answer">
        {item.answer && <p><strong>Deine Antwort</strong> {item.answer}</p>}
        <span>{status(item)}{item.deliveryNote ? ` · ${item.deliveryNote}` : ''}</span>
      </div>}
    </article>;
  }

  return <section className="agent-questions" aria-label="Agentenfragen">
    <div className="agent-questions-heading">
      <h3>Agentenfragen</h3>
      {!loading && !error && <span>{open.length} offen</span>}
      <button className="decision-subaction" type="button" disabled={loading || busy} onClick={() => void refresh()}>Aktualisieren</button>
    </div>
    {loading && <p role="status">Fragen werden geladen…</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {notice && <p className="inline-note" role="status">{notice}</p>}
    {open.length > 0 && <div className="agent-question-list">
      {open.length > 1 && <p>Wähle mehrere Karten aus, um sie gemeinsam zu beantworten.</p>}
      {open.map(renderQuestion)}
    </div>}
    <AgentQuestionSuggestionList questions={questions} suggestions={suggestions} disabled={busy || loading} onSelect={review} />
    {selected.length > 0 && <div ref={composeRef} className="agent-question-compose">
      <p>{picked.length === 1 ? 'Prüfe die ursprüngliche Frage und die betroffene Sitzung.'
        : `${picked.length} Empfänger · ${new Set(picked.map((item) => item.cardId)).size} Karten. Prüfe jede Frage vor der gemeinsamen Antwort.`}</p>
      <ul className="agent-question-recipients">{picked.map(item => <li key={item.id}>
        <span><AgentIdentity sessionId={item.sessionId} name={item.agentName} /> · Sitzung #{item.sessionId.slice(0, 8)}
          <br /><strong>{item.cardTitle}</strong> · Revision {item.cardRevision}<br />{item.question}</span>
        <button type="button" className="decision-subaction" disabled={busy} aria-label={`Frage von ${item.cardTitle} abwählen`}
          onClick={() => setSelected(current => current.filter(id => id !== item.id))}>Abwählen</button>
      </li>)}</ul>
      <label>{picked.length === 1 ? 'Antwort' : 'Gemeinsame Antwort'}<textarea value={answer} disabled={busy}
        onChange={event => setAnswer(event.target.value)} maxLength={4_000} rows={3}
        placeholder={picked.length === 1 ? 'Deine Entscheidung für diese Frage …' : 'Deine Entscheidung für die ausgewählten Fragen …'} /></label>
      <button className="primary-button" type="button" disabled={!canSend} onClick={() => void sendAnswer()}>
        {busy ? 'Speichert und stellt zu…' : picked.length === 1 ? 'Antwort senden' : 'Einmal beantworten'}</button>
    </div>}
    {history.length > 0 && <details className="agent-question-history" open={Boolean(notice)}>
      <summary>Frühere Fragen und Zustellung ({history.length})</summary>
      {history.map(renderQuestion)}
    </details>}
  </section>;
}
