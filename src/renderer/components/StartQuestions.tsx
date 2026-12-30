import { LoaderCircle, Play } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { openQuestions, type CardQuestion, type CardQuestionCall, type CardQuestions, type QuestionTeam } from '../../shared/card-questions';
import type { AgentPreset, Card } from '../../shared/types';
import { useAskBeforeStart } from '../ask-before-start';
import { startAsker, takePressedStart, type StartAsker } from '../start-asker';
import { cardQuestionText } from './card-questions-language';
import { DECISIONS_CHANGED } from './DecisionDrafts';
import { QuestionChoice } from './QuestionChoice';
import './card-questions.css';

const available = () => typeof window !== 'undefined' && typeof window.studio?.cardQuestions === 'function';

/** With `team` it is a card that only the team server knows. */
type AskedCard = Pick<Card, 'id' | 'projectId'> & { team?: QuestionTeam };

/** What the manager asked about one card. `revision` says when it has to be read again. */
export function useCardQuestions(card: AskedCard | null, revision: string) {
  const t = cardQuestionText.useText();
  const [found, setFound] = useState<CardQuestions>(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const cardId = card?.id, projectId = card?.projectId, team = card?.team, shown = useRef(cardId);
  shown.current = cardId;
  useEffect(() => {
    setError('');
    if (!cardId || !projectId || !available()) return;
    let active = true;
    window.studio.cardQuestions({ action: 'read', projectId, cardId, ...(team && { team }) }).then(next => { if (active) setFound(next); }, () => undefined);
    return () => { active = false; };
  }, [cardId, projectId, team && JSON.stringify(team), revision]);
  async function call(input: CardQuestionCall): Promise<CardQuestions> {
    const next = await window.studio.cardQuestions(team ? { ...input, team } : input);
    if (shown.current === next.cardId) setFound(next);
    // The board counts open questions, and an answer is a decision about its card.
    window.dispatchEvent(new Event(DECISIONS_CHANGED));
    return next;
  }
  /** Undefined when it could not be saved. The question then stays where it is. */
  async function answer(id: string, text: string): Promise<CardQuestions | undefined> {
    if (!cardId || !projectId) return;
    setBusy(true); setError('');
    try { return await call({ action: 'answer', projectId, cardId, id, answer: text }); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }
  const known = found?.cardId === cardId ? found : undefined;
  return { questions: known?.questions ?? [], unsure: known?.unsure === true, busy, error, call, answer };
}
export type CardQuestionView = ReturnType<typeof useCardQuestions>;

type Step<Go> = { key: string; kind: 'looking' | 'asked' | 'passed'; go?: Go };

/** Stands between the click on start and the agent. A card with questions shows them, and one that says little is read once by the manager.
 * Nothing here can hold a start back: it goes on without an answer, and also when the manager cannot be reached. */
export function useStartQuestions<Go>(card: Pick<Card, 'id' | 'projectId' | 'title' | 'description'>, view: CardQuestionView, { active, said, agent, start, came, fromChat }: {
  active: boolean; /** The one that would start. */ agent?: AgentPreset | null; /** The person has already written what this run is about. */ said: boolean; /** `go` is what the click brought along. */ start: (go?: Go) => void;
  /** Only a team card can take a start from team chat. */
  fromChat?: (choice: string) => Go;
  /** The start was pressed somewhere else, so the question must not wait in a folded part. */ came?: () => void;
}) {
  const t = cardQuestionText.useText(), id = useId(), wanted = useAskBeforeStart();
  const key = JSON.stringify([card.id, card.title, card.description]);
  const [saved, setStep] = useState<Step<Go>>(), [manager, setManager] = useState<StartAsker | null>(null);
  const step = active && saved?.key === key ? saved : undefined, open = active ? openQuestions(view.questions) : [];
  const reads = active && wanted && !said && view.unsure && !step;
  // What was just answered keeps its place. Otherwise the next question would slip under the pointer.
  const [given, setGiven] = useState<{ key: string; ids: readonly string[] }>();
  const here = given?.key === key ? given.ids : [], area = useRef<HTMLElement>(null);
  const now = useRef({ key, start, step });
  now.current = { key: active ? key : '', start, step };
  useEffect(() => () => { now.current = { ...now.current, key: '' }; }, []);
  // Whoever leaves the card meanwhile has already said that the agent shall start.
  const pressed = useRef<{ cardId: string; start: (go?: Go) => void; go?: Go } | undefined>(undefined);
  if (pressed.current?.cardId === card.id) pressed.current.start = start;
  useEffect(() => () => { const left = pressed.current; pressed.current = undefined; setStep(undefined); left?.start(left.go); }, [card.id]);
  useEffect(() => { if (step?.kind !== 'looking') pressed.current = undefined; });
  useEffect(() => {
    if (!reads) return;
    let current = true;
    startAsker(agent).then(found => { if (current) setManager(found); }, () => { if (current) setManager(null); });
    return () => { current = false; };
  }, [reads, agent?.id]);

  const asking = open.length > 0;
  useEffect(() => {
    if (!asking || !fromChat) return;
    const choice = takePressedStart(card.id);
    if (choice !== undefined) { setStep({ key, kind: 'asked', go: fromChat(choice) }); came?.(); }
  }, [asking, card.id]);

  // The button that was pressed is gone, so the keyboard comes along to what takes its place.
  useEffect(() => {
    const element = area.current;
    if (!element || !step) return;
    if (!document.activeElement || document.activeElement === document.body) element.focus({ preventScroll: true });
    element.scrollIntoView?.({ block: 'nearest' });
  }, [step?.kind]);

  function go(next?: Go) { setStep({ key, kind: 'passed' }); now.current.start(next); }
  /** Whether the click on start waits for something. */
  function holds(next?: Go): boolean {
    if (!reads || !manager) return false;
    const looking: Step<Go> = { key, kind: 'looking', ...(next !== undefined && { go: next }) }, still = () => now.current.key === key && now.current.step === looking;
    pressed.current = { cardId: card.id, start, go: next };
    setStep(looking);
    view.call({ action: 'ask', projectId: card.projectId, cardId: card.id, ...manager.by, language: t.language }).then(({ questions }) => {
      if (!still()) return;
      if (openQuestions(questions).length) setStep({ ...looking, kind: 'asked' }); else go(next);
    // Looking first is an extra. Without it the click means what it always meant.
    }, () => { if (still()) go(next); });
    return true;
  }
  async function answer(question: CardQuestion, text: string) {
    setGiven({ key, ids: [...here, question.id] });
    const next = await view.answer(question.id, text);
    if (next && now.current.key === key && step?.kind === 'asked' && !openQuestions(next.questions).length) go(step.go);
  }

  const looking = step?.kind === 'looking', asks = open.length > 0 && step?.kind !== 'passed' && !looking;
  // Said wherever the questions stand, because an answer counts there too.
  const follows = step?.kind === 'asked' && asks ? t(open.length > 1 ? 'Nach deinen Antworten startet der Agent.' : 'Nach deiner Antwort startet der Agent.') : undefined;
  const listed = view.questions.filter(question => open.includes(question) || here.includes(question.id));
  const block = (disabled: boolean, more?: ReactNode) => !looking && !asks ? null : <section ref={area} tabIndex={-1} className="start-questions" aria-label={looking ? undefined : t(listed.length > 1 ? 'Zwei kurze Fragen vor dem Start' : 'Kurze Frage vor dem Start')}>
    {looking ? <><p role="status"><LoaderCircle size={16} aria-hidden="true" />{t('{0} liest die Karte …', manager?.name ?? '')}</p>
      <p className="field-help">{t('Fehlt etwas Wichtiges, kommt gleich eine kurze Frage. Sonst startet der Agent.')}</p></>
      : <><strong id={id} role={step ? 'status' : undefined}>{t(listed.length > 1 ? 'Zwei kurze Fragen vor dem Start' : 'Kurze Frage vor dem Start')}</strong>
        {listed.map(question => <QuestionChoice key={question.id} question={question} disabled={view.busy} onAnswer={text => void answer(question, text)} />)}
        <p className="field-help">{follows && `${follows} `}{t('Ohne Antwort nimmt der Agent den ersten Vorschlag und sagt es dir am Ende.')}</p></>}
    {view.error && <p className="inline-error" role="alert">{view.error}</p>}
    <div className="agent-actions"><button type="button" className="secondary-button" disabled={disabled || view.busy} onClick={() => go(step?.go)}><Play size={16} aria-hidden="true" /> {t('Trotzdem starten')}</button>
      {step && <button type="button" className="text-button" onClick={() => setStep(undefined)}>{t('Abbrechen')}</button>}{more}</div>
  </section>;
  return { holds, block, looking, waits: looking || asks, answer, follows,
    /** Said beside the button, so nobody wonders who reads the card. */
    hint: reads && manager ? t('Die Karte sagt noch wenig. {0} liest sie vor dem Start und fragt nach, wenn etwas Wichtiges fehlt.', manager.name) : '' };
}

/** What was settled before an agent began, on the card itself. */
export function CardQuestionNotes({ view, locked, note, onAnswer = (question, text) => view.answer(question.id, text) }: { view: CardQuestionView; locked: boolean; note?: string;
  /** Where a pressed start waits for the answers, the last one lets it go. */ onAnswer?: (question: CardQuestion, text: string) => Promise<unknown> }) {
  const t = cardQuestionText.useText(), id = useId(), open = openQuestions(view.questions), shown = locked ? view.questions.filter(question => question.answer !== undefined) : view.questions;
  if (!shown.length) return null;
  return <section className="card-question-notes" aria-labelledby={id}>
    <h3 id={id}>{t(!open.length || locked ? 'Vor dem Start geklärt' : open.length > 1 ? 'Zwei kurze Fragen vor dem Start' : 'Kurze Frage vor dem Start')}</h3>
    {shown.map(question => <QuestionChoice key={question.id} question={question} note={question.passed ? t('Ohne Antwort gestartet') : undefined} disabled={view.busy}
      onAnswer={locked ? undefined : text => void onAnswer(question, text)} />)}
    {note && <p className="field-help">{note}</p>}
    {view.error && <p className="inline-error" role="alert">{view.error}</p>}
  </section>;
}

/** The questions about several cards in one place, before the automatic queue takes them. */
export function QueuedCardQuestions({ projectId, cards, counts }: { projectId: string; cards: readonly Pick<Card, 'id' | 'title'>[]; counts?: Record<string, number> }) {
  const t = cardQuestionText.useText(), id = useId();
  // Whoever has just answered still sees it, although the card no longer waits.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set()), asked = cards.filter(card => counts?.[card.id] || seen.has(card.id)), key = asked.map(card => card.id).join();
  useEffect(() => { setSeen(old => new Set([...old, ...key.split(',').filter(Boolean)])); }, [key]);
  if (!asked.length || !available()) return null;
  return <section className="queue-questions" aria-labelledby={id}><h3 id={id}>{t('Kurze Fragen zu den nächsten Karten')}</h3>
    <ul>{asked.map(card => <li key={card.id}><strong dir="auto">{card.title}</strong><QueuedCard card={{ id: card.id, projectId }} revision={String(counts?.[card.id] ?? 0)} /></li>)}</ul>
    {asked.some(card => counts?.[card.id]) && <p>{t('Ohne Antwort nimmt der Agent den ersten Vorschlag und sagt es dir am Ende.')}</p>}
  </section>;
}
function QueuedCard({ card, revision }: { card: Pick<Card, 'id' | 'projectId'>; revision: string }) {
  const view = useCardQuestions(card, revision);
  return <>{view.questions.filter(question => !question.passed).map(question => <QuestionChoice key={question.id} question={question} disabled={view.busy} onAnswer={text => void view.answer(question.id, text)} />)}
    {view.error && <p className="inline-error" role="alert">{view.error}</p>}</>;
}
