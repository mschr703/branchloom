import { Check, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { LABEL_NAME_LIMIT, labelKey, labelName, type LabelColor, type ProjectLabel } from '../../shared/project-labels';
import { addCardLabel } from '../card-labels';
import type { LanguagePreference } from '../language';
import { cardPanelCopy } from './card-panel-language';
import { LabelColors, LabelMark } from './LabelMark';
import { labelProblem, projectLabelText } from './project-label-language';
import '../card-label-editor.css';

/** Search, pick several or create. The card keeps the names, the project keeps their color. */
export function CardLabelField({ labels, catalog, language, disabled, onChange, onCreate }: {
  labels: string[]; catalog: readonly Pick<ProjectLabel, 'id' | 'name' | 'color'>[]; language: LanguagePreference; disabled?: boolean; onChange: (labels: string[]) => void;
  /** Adds a label with its color to the project. Resolves to false when that did not work and was already explained. */
  onCreate?: (name: string, color: LabelColor) => Promise<boolean>;
}) {
  const t = projectLabelText(language);
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [color, setColor] = useState<LabelColor>('default');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLUListElement>(null), field = useRef<HTMLDivElement>(null);
  const typed = text.trim(), key = labelKey(text);
  const found = catalog.filter(item => labelKey(item.name).includes(key));
  const exact = catalog.find(item => labelKey(item.name) === key);
  const has = (name: string) => labels.some(item => labelKey(item) === labelKey(name));
  const markOf = (name: string) => catalog.find(item => labelKey(item.name) === labelKey(name))?.color ?? 'default';

  useLayoutEffect(() => { list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' }); }, [active]);

  // Leaving the field folds its list away and moves what is below. The button that was pressed keeps its click.
  const unfolded = open || !!typed;
  useEffect(() => {
    if (!unfolded) return;
    const hold = (event: PointerEvent) => {
      if (event.target instanceof Element && !field.current?.contains(event.target)) event.target.closest('button')?.setPointerCapture?.(event.pointerId);
    };
    document.addEventListener('pointerdown', hold, true);
    return () => document.removeEventListener('pointerdown', hold, true);
  }, [unfolded]);

  function put(name: string) {
    try { onChange(addCardLabel(labels, name)); setText(''); setActive(-1); setError(''); return true; }
    catch (reason) { setError(labelProblem(reason, language)); return false; }
  }
  function toggle(name: string) {
    if (!has(name)) { put(name); return; }
    onChange(labels.filter(item => labelKey(item) !== labelKey(name)));
    setError('');
  }
  async function create() {
    if (!onCreate || busy) return;
    setBusy(true);
    setError('');
    try {
      if (await onCreate(labelName(typed), color) && put(typed)) setColor('default');
    } catch (reason) { setError(labelProblem(reason, language)); }
    finally { setBusy(false); }
  }
  function enter() {
    if (active >= 0 && found[active]) toggle(found[active].name);
    // One remaining match is what was meant. Otherwise the text is a new name.
    else if (exact ?? (found.length === 1 ? found[0] : undefined)) put((exact ?? found[0]!).name);
    else if (onCreate) void create();
    else put(typed);
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape' && (open || text)) {
      event.preventDefault(); event.stopPropagation();
      setOpen(false); setText(''); setActive(-1); setError('');
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && found.length) {
      event.preventDefault();
      setOpen(true);
      setActive(current => event.key === 'ArrowDown' ? (current + 1) % found.length : (current <= 0 ? found.length : current) - 1);
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && (typed || active >= 0)) { event.preventDefault(); enter(); }
  }
  return <div ref={field} className="card-label-editor" onBlur={event => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setOpen(false); setActive(-1);
    // A known name is taken over on the way to the save button. A new one stays visible as not created yet.
    if (typed && !busy && (exact || !onCreate)) put(exact?.name ?? typed);
  }}>
    <label>{t('labels')}<input role="combobox" aria-expanded={open && found.length > 0} aria-controls={id + 'list'} aria-autocomplete="list" autoComplete="off"
      aria-activedescendant={open && active >= 0 ? id + active : undefined} aria-describedby={error ? id + 'error' : undefined}
      value={text} maxLength={LABEL_NAME_LIMIT} disabled={disabled} placeholder={t('search')} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={keys}
      onChange={event => { setText(event.target.value); setOpen(true); setActive(-1); setError(''); }} /></label>
    {error && <small role="alert" id={id + 'error'} className="card-label-error">{error}</small>}
    {open && found.length > 0 && <ul ref={list} id={id + 'list'} role="listbox" aria-multiselectable="true" aria-label={t('labels')}>
      {found.map((item, index) => <li key={item.id} id={id + index} role="option" aria-selected={has(item.name)} data-active={index === active || undefined}
        // The search keeps the focus, so several can be picked in a row.
        onMouseDown={event => event.preventDefault()} onClick={() => { if (!disabled) toggle(item.name); }}>
        <i className="label-mark" data-label-color={item.color} aria-hidden="true" /><bdi>{item.name}</bdi>{has(item.name) && <Check size={15} aria-hidden />}</li>)}
    </ul>}
    {typed && !exact && onCreate && <div className="card-label-new">
      <strong>{t('fresh', typed)}</strong>
      <LabelColors value={color} language={language} disabled={disabled || busy} onChange={setColor} />
      <button type="button" className="secondary-button small" disabled={disabled || busy} onClick={() => void create()}>{t('create')}</button>
    </div>}
    {labels.length > 0 && <div className="card-label-editor-list">{labels.map(label => <span className="card-label-editor-chip" key={label}><LabelMark color={markOf(label)} />{label}
      <button type="button" disabled={disabled} aria-label={cardPanelCopy[language].removeLabel.replace('{label}', () => label)} onClick={() => toggle(label)}><X size={12} aria-hidden /></button></span>)}</div>}
  </div>;
}
