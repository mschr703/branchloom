import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { QUESTION_LIMITS, type DraftQuestion } from '../../shared/card-questions';
import { useTypedText } from '../typed-text';
import { cardQuestionText } from './card-questions-language';
import './card-questions.css';

/** One question of the manager. A click on a suggestion answers it, and the answer stays changeable. */
export function QuestionChoice({ question: { text, options, answer }, note, disabled, onAnswer }: {
  question: DraftQuestion; /** Said about a question that has no answer. */ note?: string; disabled?: boolean; /** Missing where nobody can answer any more. */ onAnswer?: (answer: string) => void;
}) {
  const t = cardQuestionText.useText(), id = useId();
  const [own, setOwn] = useState<string>(), [changing, setChanging] = useState(false);
  useTypedText(!!own?.trim() && own.trim() !== answer);
  function give(value: string) {
    if (!value.trim() || disabled) return;
    setChanging(false); setOwn(undefined);
    if (value.trim() !== answer) onAnswer?.(value.trim());
  }
  if (!changing && (answer !== undefined || note)) return <div className="card-question" data-answered={answer !== undefined || undefined}>
    <p dir="auto">{text}</p>
    <p>{answer === undefined ? <span>{note}</span> : <><Check size={15} aria-hidden="true" /><strong dir="auto">{answer}</strong></>}
      {onAnswer && <button type="button" className="text-button" disabled={disabled} aria-label={answer === undefined ? undefined : t('Antwort auf „{0}“ ändern', text)} onClick={() => setChanging(true)}>{t(answer === undefined ? 'Antworten' : 'Ändern')}</button>}</p>
  </div>;
  return <div className="card-question" role="group" aria-labelledby={id}>
    <p id={id} dir="auto">{text}</p>
    <div className="card-question-options">
      {options.map(option => <button key={option} type="button" dir="auto" disabled={disabled} aria-pressed={answer === undefined ? undefined : option === answer} onClick={() => give(option)}>{option}</button>)}
      {own === undefined && <button type="button" disabled={disabled} onClick={() => setOwn(answer !== undefined && !options.includes(answer) ? answer : '')}>{t('Etwas anderes …')}</button>}
    </div>
    {own !== undefined && <div className="card-question-own">
      <input autoFocus value={own} maxLength={QUESTION_LIMITS.answer} disabled={disabled} aria-label={t('Deine Antwort')} placeholder={t('Deine Antwort')} onChange={event => setOwn(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); give(own); }
          // Leaves only this field, not the card around it.
          if (event.key === 'Escape') { event.preventDefault(); setOwn(undefined); } }} />
      <button type="button" className="secondary-button" disabled={disabled || !own.trim()} onClick={() => give(own)}>{t('Antworten')}</button>
    </div>}
  </div>;
}
