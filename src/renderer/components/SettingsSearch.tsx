import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowUpRight, CircleUserRound, Folder, Laptop, Search, UsersRound, X } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { findSettings, type SettingPlace, type SettingScope, type SettingsSource } from '../settings-search';
import { settingsSearchText } from '../settings-search-language';
import './settings-search.css';

export type SectionPlace = Extract<SettingPlace, { section: unknown }>;
const scopeIcons = { device: Laptop, project: Folder, team: UsersRound, account: CircleUserRound };

/** Who a change affects. Local project settings also name the folder they belong to. */
export function SettingsScope({ scope, language, path }: { scope: SettingScope; language: LanguagePreference; path?: string }) {
  const Icon = scopeIcons[scope];
  return <span className="settings-scope" data-scope={scope}>
    <Icon size={14} aria-hidden="true" /><span>{settingsSearchText(language)(scope)}{path ? <> · <bdi>{path}</bdi></> : null}</span>
  </span>;
}

export function SettingsSearch({ source, language, canOpen, onOpen }: {
  source: SettingsSource;
  language: LanguagePreference;
  canOpen: (place: SettingPlace) => boolean;
  onOpen: (place: SettingPlace) => void;
}) {
  const t = settingsSearchText(language);
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const hits = findSettings(query, source, language).filter(hit => canOpen(hit.go));
  const active = Math.min(index, hits.length - 1);
  const shown = open && hits.length > 0;

  function reset() { setQuery(''); setIndex(0); setOpen(false); }
  function choose(place: SettingPlace | undefined) {
    if (!place) return;
    reset();
    onOpen(place);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter also confirms a Chinese or Japanese input method.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && query) {
      event.preventDefault(); event.stopPropagation();
      reset();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown) choose(hits[active]?.go);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
      event.preventDefault();
      setOpen(true);
      if (shown) {
        const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
        setIndex(next);
        document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  return <div className="settings-search" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <div className="settings-search-field">
      <Search size={16} aria-hidden="true" />
      <input ref={field} type="text" role="combobox" autoComplete="off" spellCheck={false} maxLength={200}
        aria-label={t('label')} placeholder={t('label')}
        aria-autocomplete="list" aria-expanded={shown} aria-controls={`${id}-list`}
        aria-activedescendant={shown ? `${id}-${active}` : undefined}
        value={query} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
        onChange={event => { setQuery(event.currentTarget.value); setIndex(0); setOpen(true); }} />
      {query && <button type="button" className="icon-button" aria-label={t('clear')} title={t('clear')}
        onClick={() => { reset(); field.current?.focus(); }}><X size={15} aria-hidden="true" /></button>}
    </div>
    <ul id={`${id}-list`} className="settings-search-results" role="listbox" aria-label={t('results')} hidden={!shown}>
      {shown && hits.map((hit, position) => <li key={hit.id} id={`${id}-${position}`} role="option"
        aria-selected={position === active}
        onMouseDown={event => event.preventDefault()} onMouseMove={() => { if (position !== active) setIndex(position); }}
        onClick={() => choose(hit.go)}>
        <strong>{hit.title}{!('section' in hit.go) && <ArrowUpRight size={14} aria-hidden="true" />}</strong>
        <small><span>{hit.place}</span><SettingsScope scope={hit.scope} language={language} /></small>
      </li>)}
    </ul>
    <p className={query && open && !hits.length ? 'settings-search-none' : 'sr-only'} role="status">
      {!query.trim() ? '' : hits.length ? t('count').replace('{n}', String(hits.length)) : t('none')}
    </p>
  </div>;
}

const inputs = ['pointerdown', 'click', 'keydown', 'wheel', 'touchmove'] as const;

/** Brings the setting into view that a search hit or a hint means. Some settings only appear once another program has answered,
 * and others above them are still growing then. So this goes on until the person does anything on the page. */
export function useSettingJump(page: RefObject<HTMLElement | null>, jump: SectionPlace | undefined) {
  // Wait for the chosen section to become visible before moving focus into it.
  useLayoutEffect(() => {
    const root = page.current;
    if (!jump || !root) return;
    revealSetting(root, jump);
    if (!jump.target) return;
    const later = new MutationObserver(() => revealSetting(root, jump));
    const stop = () => { later.disconnect(); for (const input of inputs) root.removeEventListener(input, stop, true); };
    later.observe(root, { childList: true, subtree: true });
    for (const input of inputs) root.addEventListener(input, stop, { capture: true, passive: true });
    return stop;
  }, [jump]);
}

/** Bring a setting into view. Without a usable control, for example while it loads, its heading takes the focus. */
export function revealSetting(page: HTMLElement, { section, target }: SectionPlace) {
  const panel = page.querySelector<HTMLElement>(`#settings-panel-${section}`);
  const block = target ? panel?.querySelector<HTMLElement>(target) ?? panel : panel;
  if (!block) return;
  const usable = [...block.querySelectorAll<HTMLInputElement>('input, select, textarea, button')].filter(item => !item.disabled);
  const control = target ? usable.find(item => item.type === 'radio' && item.checked) ?? usable[0] : undefined;
  const goal = control ?? block.querySelector<HTMLElement>('h3, h4') ?? block;
  if (!control) goal.tabIndex = -1;
  // On narrow windows the section tabs scroll sideways.
  page.querySelector(`#settings-tab-${section}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  goal.scrollIntoView({ block: 'center' });
  goal.focus({ preventScroll: true });
}
