import { useContext, useEffect, useId, useRef, useState } from 'react';
import { SharedProject } from '../shared-project';
import { ruleSuggestionText } from './rule-suggestion-language';
import './rule-aim.css';

/** What a rule is for. Only the person can tell: “Answer in English.” and “All texts in English.” read almost alike. */
export function RuleAim({ talkOnly, onChange, disabled, autoFocus }: { talkOnly: boolean; onChange: (talkOnly: boolean) => void; disabled?: boolean; autoFocus?: boolean }) {
  const t = ruleSuggestionText.useText(), id = useId();
  return <fieldset className="rule-aim" disabled={disabled}>
    <legend>{t('Wofür gilt die Regel?')}</legend>
    <div>
      <label><input type="radio" name={id} checked={!talkOnly} autoFocus={autoFocus} onChange={() => onChange(false)} />{t('Für das Ergebnis')}</label>
      <label><input type="radio" name={id} checked={talkOnly} onChange={() => onChange(true)} />{t('Nur wie der Agent mit mir schreibt')}</label>
    </div>
    <p aria-live="polite">{t(talkOnly ? 'Fertige Karten bleiben frei. Vor der Übernahme steht die Regel dort als Hinweis.' : 'Fertige Karten, die noch nicht übernommen sind, brauchen dafür einen neuen Lauf.')}</p>
  </fieldset>;
}

/** The button at a comment that makes it a rule. What the rule is for comes first. In a shared project there is nothing to ask. */
export function RulePromotion({ label, onPromote }: { label: string; onPromote: (talkOnly?: boolean) => void }) {
  const t = ruleSuggestionText.useText(), shared = useContext(SharedProject);
  const [asking, setAsking] = useState(false), [talkOnly, setTalkOnly] = useState(false);
  const button = useRef<HTMLButtonElement>(null), asked = useRef(false);
  useEffect(() => { if (asked.current && !asking) button.current?.focus({ preventScroll: true }); asked.current = asking; }, [asking]);
  if (!asking) return <button ref={button} type="button" className="secondary-button" onClick={() => { if (shared) onPromote(); else { setTalkOnly(false); setAsking(true); } }}>{label}</button>;
  return <form className="rule-promotion" onSubmit={event => { event.preventDefault(); onPromote(talkOnly); }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); setAsking(false); } }}>
    <RuleAim talkOnly={talkOnly} onChange={setTalkOnly} autoFocus />
    <div className="rule-promotion-actions"><button type="submit" className="secondary-button">{t('Übernehmen')}</button>
      <button type="button" className="text-button" onClick={() => setAsking(false)}>{t('Abbrechen')}</button></div>
  </form>;
}
