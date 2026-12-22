import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { addCardLabel } from '../card-labels';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { cardDiagnostic, cardPanelCopy } from './card-panel-language';
import '../card-label-editor.css';

const key = (label: string) => label.trim().toLocaleLowerCase('de-DE');

export function CardLabelField({ labels, suggestions, language, disabled, onChange }: {
  labels: string[]; suggestions: string[]; language: LanguagePreference; disabled?: boolean; onChange: (labels: string[]) => void;
}) {
  const t = cardPanelCopy[language];
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  function add() {
    if (!text.trim()) return;
    try {
      // A label used before keeps its known spelling.
      onChange(addCardLabel(labels, suggestions.find(item => key(item) === key(text)) ?? text));
      setText('');
      setError('');
    } catch (reason) { setError(cardDiagnostic(language, failureText(reason))); }
  }
  return <div className="card-label-editor">
    <div className="card-label-editor-add">
      <label>{t.labels}<input value={text} list={id} maxLength={32} disabled={disabled} placeholder={t.addOrSelect} aria-describedby={error ? id + 'error' : undefined}
        onChange={event => { setText(event.target.value); setError(''); }} onBlur={add}
        onKeyDown={event => { if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && text.trim()) { event.preventDefault(); add(); } }} /></label>
      <button type="button" className="secondary-button small" disabled={disabled || !text.trim()} onClick={add}><Plus size={14} aria-hidden />{t.add}</button>
    </div>
    <datalist id={id}>{suggestions.map(label => <option key={label} value={label} />)}</datalist>
    {error && <small role="alert" id={id + 'error'} className="card-label-error">{error}</small>}
    {labels.length > 0 && <div className="card-label-editor-list">{labels.map(label => <span className="card-label-editor-chip" key={label}>{label}
      <button type="button" disabled={disabled} aria-label={t.removeLabel.replace('{label}', () => label)} onClick={() => onChange(labels.filter(item => item !== label))}><X size={12} aria-hidden /></button></span>)}</div>}
  </div>;
}
