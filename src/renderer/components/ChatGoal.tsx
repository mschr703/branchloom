import { Target } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { GoalStep, GoalRef, PostedGoal, PostedPart } from '../../shared/goal-post';
import { chosenCards } from '../../shared/starter-pack';
import type { TeamChatGoal } from '../../shared/team-chat-manager';
import type { ChatGoalState } from '../chat-goal-state';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { cardQuestionText } from './card-questions-language';
import { chatGoalText } from './chat-goal-language';
import { QuestionChoice } from './QuestionChoice';
import './chat-goal.css';

interface Props {
  goal: PostedGoal;
  state: ChatGoalState;
  /** The whole text of the cards. Only the device of the manager has it. */
  whole?: TeamChatGoal;
  me: string;
  /** Owners and admins who may add cards for everybody. */
  mayCreate: boolean;
  /** Without the manager nobody would create them. */
  reads: boolean;
  /** Why it can take a while. */
  later?: string;
  disabled: boolean;
  onCreate: (without: number[]) => void;
  onAnswer: (question: number, answer: string) => void;
  onShow: (messageId: string) => void;
}

/** The draft of a goal below the words of the manager. Everybody sees the same, and nothing of it stands on the board before somebody agrees. */
export function ChatGoal({ goal, state, whole, me, mayCreate, reads, later, disabled, onCreate, onAnswer, onShow }: Props) {
  const t = chatGoalText.useText(), say = cardQuestionText.useText(), id = useId(), list = new Intl.ListFormat(languageLocale(useUiLanguage()));
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const open = state.kind === 'open', choose = open && mayCreate, out = choose ? left : new Set<number>();
  const chosen = new Map(chosenCards(goal.parts.map((part, index) => ({ key: String(index + 1), after: part.after.map(String), known: part.known })), key => !out.has(Number(key))).map(part => [part.key, part]));
  const fresh = [...chosen.values()].filter(part => !part.known).length;
  const toggle = (place: number) => setLeft(old => { const next = new Set(old); if (!next.delete(place)) next.add(place); return next; });
  const questionsOf = (part: PostedPart) => (part.questions ?? []).map(question => ({ ...question, answer: state.answers?.get(question.number) ?? question.answer }));
  const unanswered = goal.parts.some((part, index) => !out.has(index + 1) && questionsOf(part).some(({ answer }) => answer === undefined));
  const parts = <>
    <ol className="chat-goal-cards" aria-label={t('Karten in ihrer Reihenfolge')}>{goal.parts.map((part, index) => {
      const place = index + 1, after = chosen.get(String(place))?.after ?? part.after.map(String), text = part.known ? undefined : whole?.parts[index];
      // The first sentence stands there already.
      const rest = text && (text.description.startsWith(part.what) ? text.description.slice(part.what.length) : text.description).trim();
      return <li key={place} data-out={out.has(place) || undefined}>
        {choose && <input type="checkbox" checked={!out.has(place)} disabled={disabled} aria-label={t('„{0}“ mitnehmen', part.title)} onChange={() => toggle(place)} />}
        <span aria-hidden="true">{place}</span>
        <div><strong dir="auto">{part.title}</strong>
          {part.known ? <small>{t('Schon am Board')}</small> : !out.has(place) && after.length > 0 && <small>{t('Wartet auf {0}', list.format(after))}</small>}
          {part.what && <p dir="auto">{part.what}</p>}
          {!out.has(place) && questionsOf(part).map(question => choose || question.answer !== undefined
            ? <QuestionChoice key={question.number} question={question} disabled={disabled || !reads} onAnswer={choose ? answer => onAnswer(question.number, answer) : undefined} />
            : <div key={question.number} className="card-question"><p dir="auto">{question.text}</p><small dir="auto">{question.options.join(' · ')}</small></div>)}
          {text && (rest || text.points.length > 0) && <details><summary>{t('Beschreibung und Punkte')}</summary>
            {rest && <p dir="auto" className="chat-goal-text">{rest}</p>}
            {text.points.length > 0 && <div><small>{t('Fertig, wenn')}</small><ul>{text.points.map(point => <li key={point} dir="auto">{point}</li>)}</ul></div>}
          </details>}
        </div>
      </li>;
    })}</ol>
    {open && unanswered && <small>{say('Ohne Antwort nimmt der Agent den ersten Vorschlag und sagt es dir am Ende.')}</small>}
    {goal.signs.length > 0 && <div className="chat-goal-signs"><h5 id={`${id}-signs`}>{t('Daran merkt man es')}</h5>
      <ul aria-labelledby={`${id}-signs`}>{goal.signs.map(sign => <li key={sign} dir="auto">{sign}</li>)}</ul></div>}
  </>;
  const line = state.kind === 'asked' ? <p role="status">{state.byId === me ? t('Du hast zugestimmt. Der Manager legt die Karten an.') : t('{0} hat zugestimmt. Der Manager legt die Karten an.', state.by)}{later && ` ${later}`}</p>
    : state.kind === 'made' ? <Way words={t('Die Karten stehen am Board.')} link={t('Zu den Karten')} onShow={() => onShow(state.messageId)} />
    : state.kind === 'replaced' ? <Way words={t('Es gibt einen neueren Entwurf.')} link={t('Zum neuen Entwurf')} onShow={() => onShow(state.messageId)} />
    : state.kind === 'dropped' || state.kind === 'reached' ? <p>{t(state.kind === 'dropped' ? 'Verworfen' : 'Ziel erreicht')}</p> : null;
  return <section className="chat-goal" data-state={state.kind} aria-labelledby={`${id}-title`}>
    <header><Target size={16} aria-hidden="true" /><h4 id={`${id}-title`} dir="auto"><span className="sr-only">{t('Ziel')}: </span>{goal.title}</h4>{open && <span>{t('Entwurf')}</span>}</header>
    {open ? <>{parts}
      <div className="chat-goal-actions">
        {mayCreate && <button type="button" className="primary-button" disabled={disabled || !reads || !chosen.size} onClick={() => onCreate([...left])}>{fresh ? t('{0} {0|Karte|Karten} anlegen', fresh) : t('Ziel anlegen')}</button>}
        <p>{!reads ? t('Der Manager liest hier gerade nicht mit. Er kann die Karten erst anlegen, wenn er wieder eingeschaltet ist.')
          : t(mayCreate ? 'Soll etwas anders sein, schreib es in den Chat. Es startet kein Agent.' : 'Karten daraus machen können Owner und Admins. Soll etwas anders sein, schreib es in den Chat.')}</p>
      </div></>
      : <>{line}<details><summary>{t('Entwurf ansehen')}</summary>{parts}</details></>}
  </section>;
}
const Way = ({ words, link, onShow }: { words: string; link: string; onShow: () => void }): ReactNode => <p>{words} <button type="button" className="text-button" onClick={onShow}>{link}</button></p>;

/** Which goal the cards below belong to, or what became of it. */
export function ChatGoalStep({ step: { step, title } }: { step: GoalRef & { step: GoalStep } }) {
  const t = chatGoalText.useText();
  if (step === 'failed') return null;
  return <p className="chat-goal-step"><Target size={14} aria-hidden="true" /><span>{t(step === 'made' ? 'Ziel' : step === 'dropped' ? 'Verworfen' : 'Ziel erreicht')}: <bdi>{title}</bdi></span></p>;
}

/** The yes of a person, in the words of the reader instead of the lines behind it. */
export function ChatGoalAgreement({ agreed: { title, without }, goal }: { agreed: GoalRef & { without: number[] }; /** The draft it is about, as long as the chat still has it. */ goal?: PostedGoal }) {
  const t = chatGoalText.useText(), list = new Intl.ListFormat(languageLocale(useUiLanguage()));
  return <p>{t('Karten für das Ziel „{0}“ anlegen', title)}{without.length > 0 && <small className="chat-goal-without">{t('Ohne {0}', list.format(without.map(place => {
    const part = goal?.parts[place - 1];
    return part ? t('„{0}“', part.title) : t('Karte {0}', place);
  })))}</small>}</p>;
}

/** An answer from below a draft, with the question it belongs to. */
export function ChatGoalAnswer({ given: { title, number, answer }, goal }: { given: GoalRef & { number: number; answer: string }; goal?: PostedGoal }) {
  const question = goal?.parts.flatMap(part => part.questions ?? []).find(item => item.number === number);
  return <p dir="auto"><small className="chat-goal-asked">{question?.text ?? title}</small>{answer}</p>;
}
