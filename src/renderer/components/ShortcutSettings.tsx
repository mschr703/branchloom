import { useEffect, useRef, useState } from 'react';
import { AppWindow, Columns3, Navigation, Network, PenLine, Search, SquareTerminal, X } from 'lucide-react';
import { comboOf, mouseCombo, type Combo } from '../../shared/shortcuts';
import type { LanguagePreference } from '../language';
import { comboLabel, comboParts, fill, groupText, problemText, shortcutGroup, shortcutGroups, shortcutText, shortcutTitle } from '../shortcut-language';
import { changedShortcuts, composing, freeShortcuts, holdShortcuts, isFixed, isHold, isRequired, MAX_SHORTCUTS, resetAllShortcuts, resetShortcut, restoreShortcuts,
  saveShortcut, shortcutDefaults, shortcutIds, useShortcuts, type ShortcutId, type ShortcutProblem } from '../shortcuts';
import { SettingIcon } from './SettingRows';
import './shortcut-settings.css';

const groupIcons = { app: AppWindow, board: Columns3, text: PenLine, terminal: SquareTerminal, views: Navigation, whiteboard: Network };

const wordsOf = (value: string) => value.toLowerCase().split(/[\s+]+/u).filter(Boolean);
const held = (event: KeyboardEvent, language: LanguagePreference) => [event.ctrlKey || event.metaKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '']
  .filter(Boolean).flatMap(part => comboParts(part, language)).join(' ');

export function ShortcutSettings({ language }: { language: LanguagePreference }) {
  const t = shortcutText(language);
  const keys = useShortcuts();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ShortcutId | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: ReturnType<typeof resetAllShortcuts> } | null>(null);
  const title = (id: ShortcutId) => shortcutTitle(id, language);

  const terms = wordsOf(query);
  const matches = (id: ShortcutId) => {
    const name = (title(id) + ' ' + groupText(shortcutGroup(id), language).name).toLowerCase();
    const parts = keys[id].flatMap(combo => comboParts(combo, language)).map(part => part.toLowerCase());
    return terms.every(term => parts.some(part => part === term || term.length > 1 && part.startsWith(term))
      || (term.length > 1 || /\p{Script=Han}/u.test(term) ? name.includes(term) : wordsOf(name).some(word => word.startsWith(term))));
  };
  const groups = shortcutGroups.map(group => ({ group, ids: shortcutIds.filter(id => shortcutGroup(id) === group && matches(id)) })).filter(({ ids }) => ids.length);

  return <div className="shortcut-settings">
    <div className="shortcut-tools">
      <div className="settings-search-field shortcut-search"><Search size={16} aria-hidden="true" />
        <input ref={field} type="text" autoComplete="off" spellCheck={false} maxLength={100} aria-label={t.search} placeholder={t.search}
          value={query} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.stopPropagation(); setQuery(''); } }} />
        {query && <button type="button" className="icon-button" aria-label={t.clear} title={t.clear}
          onClick={() => { setQuery(''); field.current?.focus(); }}><X size={15} aria-hidden="true" /></button>}
      </div>
      {changedShortcuts().length > 0 && <button type="button" className="secondary-button" onClick={() => {
        setNotice({ text: t.resetDone, undo: resetAllShortcuts() }); setOpen(null); field.current?.focus();
      }}>{t.resetAll}</button>}
    </div>
    <div className="shortcut-notice">
      <p role="status">{groups.length ? notice?.text : fill(t.none, { query: query.trim() })}</p>
      {notice?.undo && <button type="button" className="text-button" onClick={() => {
        restoreShortcuts(notice.undo!); setNotice(null); field.current?.focus();
      }}>{t.undo}</button>}
    </div>
    {groups.map(({ group, ids }) => <section key={group} aria-labelledby={'shortcuts-' + group}>
      <SettingIcon icon={groupIcons[group]} />
      <h4 id={'shortcuts-' + group}>{groupText(group, language).name}</h4>
      <p>{groupText(group, language).hint}</p>
      <ul>{ids.map(id => <li key={id} className="shortcut-row" data-open={open === id || undefined}>
        <span className="shortcut-name">{title(id)}</span>
        <span className="shortcut-keys">{keys[id].length ? keys[id].map(combo => <kbd key={combo}>{comboParts(combo, language).join(' ')}</kbd>)
          : <span className="shortcut-unset">{t.unset}</span>}</span>
        {isFixed(id) ? <span className="shortcut-fixed">{t.fixed}</span>
          : <button type="button" className="text-button" aria-expanded={open === id} aria-label={(open === id ? t.close : t.change) + ': ' + title(id)}
            onClick={() => { setOpen(open === id ? null : id); setNotice(null); }}>{open === id ? t.close : t.change}</button>}
        {open === id && <ShortcutEditor id={id} keys={keys[id]} language={language} onSaved={text => setNotice({ text })} />}
      </li>)}</ul>
    </section>)}
  </div>;
}

export function ShortcutEditor({ id, keys, language, onSaved }: { id: ShortcutId; keys: readonly Combo[]; language: LanguagePreference; onSaved: (text: string) => void }) {
  const t = shortcutText(language);
  const recorders = useRef<Array<HTMLButtonElement | null>>([]);
  /** The slot that listens, or the one the last problem belongs to. */
  const [slot, setSlot] = useState(0);
  const [recording, setRecording] = useState(false);
  const [modifiers, setModifiers] = useState('');
  const [problem, setProblem] = useState<ShortcutProblem | 'unusable' | 'ime' | null>(null);

  function finish(found: ShortcutProblem | null, next: readonly Combo[]) {
    setProblem(found);
    if (found) return;
    setRecording(false);
    onSaved(next.length ? fill(t.saved, { title: shortcutTitle(id, language), keys: next.map(combo => comboLabel(combo, language)).join(', ') })
      : fill(t.removed, { title: shortcutTitle(id, language) }));
  }
  function use(combo: Combo) {
    const next = [...keys];
    next[slot] = combo;
    finish(saveShortcut(id, next), next);
    recorders.current[slot]?.focus();
  }
  const latest = useRef(use);
  useEffect(() => { latest.current = use; });

  useEffect(() => {
    if (!recording) return;
    setModifiers('');
    holdShortcuts(true);
    // Nothing else may act on the keys while they are being recorded. Tab still leads out.
    function down(event: KeyboardEvent) {
      if (event.key === 'Tab') { setRecording(false); return; }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') { setRecording(false); setProblem(null); return; }
      if (composing(event)) { setProblem('ime'); return; }
      setModifiers(held(event, language));
      if (/^(?:Control|Shift|Alt|AltGraph|Meta)$/.test(event.key)) return;
      const combo = comboOf(event);
      if (combo) latest.current(combo); else setProblem('unusable');
    }
    // Letting go of Alt would open the window menu.
    function up(event: KeyboardEvent) { event.preventDefault(); event.stopImmediatePropagation(); setModifiers(held(event, language)); }
    function mouse(event: MouseEvent) {
      const combo = isHold(id) ? mouseCombo(event.button) : null;
      if (!combo) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      latest.current(combo);
    }
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('mousedown', mouse, true);
    return () => {
      holdShortcuts(false);
      window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('mousedown', mouse, true);
    };
  }, [recording, language, id]);

  const free = typeof problem === 'object' && problem && problem.kind !== 'required' ? freeShortcuts(id, problem.combo) : [];
  const listen = isHold(id) ? t.recordingHold : t.recording;
  const slots = Array.from({ length: Math.min(keys.length + 1, MAX_SHORTCUTS) }, (_, index) => index);
  return <div className="shortcut-editor">
    {slots.map(index => {
      const name = index ? t.second : t.first;
      const listening = recording && slot === index;
      const last = isRequired(id) && keys.length === 1;
      return <div key={index} className="shortcut-slot">
        <span>{name}</span>
        <span className="shortcut-keys">{keys[index] ? <kbd>{comboParts(keys[index], language).join(' ')}</kbd> : <span className="shortcut-unset">{t.unset}</span>}</span>
        <button ref={element => { recorders.current[index] = element; }} type="button" className="secondary-button" aria-pressed={listening}
          aria-label={name + ': ' + (listening ? listen + '. ' + t.escape : t.record)}
          onClick={() => { setSlot(index); setProblem(null); setRecording(true); }}
          onBlur={() => { if (listening) setRecording(false); }}>
          {listening ? modifiers ? <span className="shortcut-held">{modifiers}</span> : listen : t.record}</button>
        {keys[index] && <button type="button" className="text-button" aria-label={name + ': ' + t.remove} disabled={last} title={last ? t.required : undefined}
          onClick={() => {
            const next = keys.filter((_, position) => position !== index);
            setSlot(0); finish(saveShortcut(id, next), next); recorders.current[0]?.focus();
          }}>{t.remove}</button>}
        {listening && <small>{t.escape}</small>}
      </div>;
    })}
    {problem && <div role="alert" className="shortcut-problem">
      <p>{typeof problem === 'string' ? t[problem] : problemText(problem, language)}</p>
      {free.length > 0 && <p>{t.free} {free.map(combo => <button key={combo} type="button" className="secondary-button"
        onMouseDown={event => event.preventDefault()} onClick={() => use(combo)}>{comboLabel(combo, language)}</button>)}</p>}
    </div>}
    {changedShortcuts().includes(id) && shortcutDefaults(id).length > 0 && <button type="button" className="text-button" onClick={() => {
      setSlot(0); finish(resetShortcut(id), shortcutDefaults(id)); recorders.current[0]?.focus();
    }}>{fill(t.reset, { keys: shortcutDefaults(id).map(combo => comboLabel(combo, language)).join(', ') })}</button>}
  </div>;
}
