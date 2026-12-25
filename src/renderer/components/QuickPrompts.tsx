import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Bot, CircleHelp, CodeXml, CornerDownLeft, Lightbulb, ListChecks, Search, SlidersHorizontal, StickyNote, X, Zap } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { promptPreview, promptTextLimit } from '../../shared/personal-prompts';
import type { LanguagePreference } from '../language';
import { managerPrompts, managerPromptText } from './manager-prompt-language';
import { PersonalPrompts } from './PersonalPrompts';
import { personalPromptText } from './personal-prompt-language';
import { checkPrompt, readSavedPrompts, type Item, type PromptIssue, type Saved } from './quick-prompt-check';
import { agentPrompts, quickPromptText } from './quick-prompt-language';
import { workCopy } from './work-chat-copy';
import './quick-prompts.css';

/** A run that is working on a card right now. */
export type PromptRun = { key: string; cardId: string; sessionId?: string; runId?: string; agent: string; card: string };
export { readSavedPrompts };

const icons = { note: StickyNote, idea: Lightbulb, check: ListChecks, question: CircleHelp, code: CodeXml };
const readyIcons = { board: 'check', models: 'code', ideas: 'idea', repeats: 'note', status: 'question', checks: 'check', extent: 'note', handoff: 'code' } as const;

/** Only what the person selected in the page itself. A field may hold something private. */
function pageSelection() {
  const text = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '';
  return text.length <= promptTextLimit ? text : undefined;
}

/** Fills a draft for the manager or a running agent. The composer still owns sending and consent. */
export function QuickPrompts({ language, scope, project, runs, cards = [], labelled, disabled, publicDraft, onManager, onRun }: {
  language: LanguagePreference;
  scope: RoleScope | undefined;
  project: string;
  runs: PromptRun[];
  cards?: string[];
  /** On the board the button also carries its name. */
  labelled?: boolean;
  disabled?: boolean;
  /** Without a private manager in the chat, the draft goes to the team conversation. */
  publicDraft?: boolean;
  onManager: (message: string) => boolean | void;
  onRun: (run: PromptRun, message: string) => boolean | 'occupied' | void;
}) {
  const t = quickPromptText(language);
  const ready = managerPromptText(language);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [place, setPlace] = useState({ top: 0, right: 8 });
  const [query, setQuery] = useState('');
  const targetField = useRef<HTMLSelectElement>(null);
  const [target, setTarget] = useState<PromptRun | 'manager' | 'team'>();
  const [selected, select] = useState<string>();
  const [filling, setFilling] = useState<Item>();
  const [values, setValues] = useState<{ card?: string; selection?: string }>({});
  const [selectionTooLong, setSelectionTooLong] = useState(false);
  const [saved, setSaved] = useState<Saved>();
  const [version, setVersion] = useState(0);
  const [checking, setChecking] = useState(false);
  const [issue, setIssue] = useState<PromptIssue | 'occupied'>();
  const pending = useRef<symbol | undefined>(undefined);
  const scopeKey = JSON.stringify([scope?.projectId, scope?.team?.workspaceId, scope?.team?.expectedMemberId]);
  const defaultTarget = publicDraft ? 'team' : 'manager';
  const run = typeof target === 'object' ? runs.find(item => item.key === target.key &&
    item.cardId === target.cardId && item.sessionId === target.sessionId && item.runId === target.runId) : undefined;
  const needsTarget = !run && target !== defaultTarget;
  const latest = useRef({ onRun, onManager, run });
  useLayoutEffect(() => { latest.current = { onRun, onManager, run }; });

  // Dismissed, edited and retargeted drafts no longer belong to the check in flight.
  useLayoutEffect(() => {
    setIssue(undefined); setChecking(false);
    return () => { pending.current = undefined; };
  }, [open, scopeKey, disabled, project, target, needsTarget, run?.card, query, selected, filling, values, version]);

  useLayoutEffect(() => {
    setOpen(false); setManaging(false); setSaved(undefined); setTarget(undefined);
    setFilling(undefined); setValues({}); setQuery(''); select(undefined);
  }, [scopeKey, disabled]);
  useEffect(() => {
    if (!open || !scope) return;
    let live = true;
    void readSavedPrompts(scope).then(result => { if (live) setSaved(result); });
    return () => { live = false; };
  }, [open, scopeKey, version]);

  useLayoutEffect(() => {
    if (!open) return;
    const node = panel.current!;
    const position = () => {
      const button = trigger.current?.getBoundingClientRect();
      if (!button) return;
      const width = document.documentElement.clientWidth;
      const maxRight = width - node.getBoundingClientRect().width - 8;
      setPlace({ top: Math.round(button.bottom + 6), right: Math.max(8, Math.min(maxRight, Math.round(width - button.right))) });
    };
    // A native popover must be in the top layer before its width can be measured.
    node.showPopover?.();
    position();
    const outside = (event: Event) => {
      const place = event.target as Node;
      if (!node.contains(place) && !trigger.current?.contains(place)) setOpen(false);
    };
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (needsTarget) {
      // Even if the run returns, the person needs to choose the recipient again.
      setTarget(undefined); select(undefined); targetField.current?.focus();
    } else if (!filling) search.current?.focus();
    else if (!targetField.current) panel.current?.querySelector<HTMLInputElement>('form input')?.focus();
  }, [open, needsTarget, filling]);

  function show() {
    setSaved(undefined);
    const selection = pageSelection();
    setSelectionTooLong(selection === undefined);
    setValues({ selection });
    setQuery(''); select(undefined); setFilling(undefined);
    setTarget(run ?? defaultTarget);
    setOpen(true);
  }
  function close() { setOpen(false); trigger.current?.focus(); }

  const builtIn: Item[] = run ? agentPrompts.map(key => ({ key, group: 'ready', name: t(key), message: t(`${key}Question`), icon: readyIcons[key] }))
    : managerPrompts.map(key => ({ key, group: 'ready', name: ready(key), message: ready(`${key}Question`), icon: readyIcons[key] }));
  const own = [...saved?.own ?? []].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, language));
  const term = query.trim().toLocaleLowerCase(language);
  const items = open ? [...saved?.team ?? [], ...own, ...builtIn]
    .filter(item => !term || (item.name + ' ' + item.message).toLocaleLowerCase(language).includes(term)) : [];
  const active = items.find(item => item.key === selected) ?? items[0];
  const activeId = active && id + active.key;
  useEffect(() => {
    if (activeId && document.activeElement === search.current) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const details = run ? { ...values, card: run.card } : values;
  const filled = (item: Item) => promptPreview(item.message, project, details);
  async function use(item: Item) {
    if (disabled || !scope || pending.current) return;
    if (needsTarget) { targetField.current?.focus(); return; }
    const result = filled(item);
    if (!result.valid) { setFilling(item); return; }
    if (item.group !== 'ready') {
      const token = Symbol();
      pending.current = token;
      setChecking(true); setIssue(undefined);
      const problem = await checkPrompt(scope, item, result.text, details);
      if (pending.current !== token) return;
      pending.current = undefined;
      setChecking(false);
      if (problem) { setIssue(problem); return; }
    }
    const destination = latest.current;
    const accepted = destination.run ? destination.onRun(destination.run, result.text) : destination.onManager(result.text);
    if (accepted === 'occupied') { setIssue(accepted); return; }
    if (accepted !== false) setOpen(false);
  }
  function searchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (!active) return;
    if (event.key === 'Enter') { if (!event.repeat) use(active); return; }
    const step = event.key === 'ArrowDown' ? 1 : -1;
    select(items[(items.indexOf(active) + step + items.length) % items.length]!.key);
  }
  const preview = filling && filled(filling);
  const fields = filling ? (['card', 'selection'] as const).filter(key => filling.message.includes('{' + key + '}') && !(key === 'card' && run)) : [];

  function backToList() {
    setFilling(undefined); setValues({}); setSelectionTooLong(false);
  }
  function reload() {
    backToList(); setSaved(undefined); select(undefined);
    setVersion(value => value + 1);
    search.current?.focus();
  }
  const notice = checking ? <small role="status">{t('checking')}</small> :
    issue === 'occupied' ? <p role="alert">{workCopy(language)('occupied')}</p> : issue && <p role="alert">
    {issue === 'failedTeam' ? t(issue) : personalPromptText(language)(issue)}{' '}
    {issue !== 'invalid' && issue !== 'unsafe' && <button type="button" className="text-button" onClick={reload}>{t('retry')}</button>}
  </p>;
  const recipient = open && <label className="quick-prompts-target"><span>{t('target')}</span>
    {runs.length || needsTarget ? <select ref={targetField} value={needsTarget ? '' : run?.key ?? 'manager'} onChange={event => {
      const key = event.currentTarget.value;
      setTarget(key === 'manager' ? defaultTarget : runs.find(item => item.key === key)); select(undefined);
    }}>
      {needsTarget && <option value="" disabled>{t('chooseAgain')}</option>}
      <option value="manager">{t(publicDraft ? 'teamChat' : 'manager')}</option>
      {!!runs.length && <optgroup label={t('running')}>{runs.map(item =>
        <option key={item.key} value={item.key}>{item.agent} · {item.card}</option>)}</optgroup>}
    </select> : <strong>{t(publicDraft ? 'teamChat' : 'manager')}</strong>}
  </label>;

  return <div className="quick-prompts">
    <button ref={trigger} type="button" className={labelled ? 'project-pause-button quick-prompts-button' : 'icon-button quick-prompts-button'}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled || !scope}
      aria-label={t('open')} title={t('hint')} onClick={() => open ? close() : show()}>
      <Zap size={17} aria-hidden />{labelled && <span>{t('open')}</span>}
    </button>
    {open && <div ref={panel} id={id} popover="manual" className="quick-prompts-panel" role="dialog" aria-label={t('open')}
      style={{ top: place.top, right: place.right, maxHeight: `calc(100dvh - ${place.top + 12}px)` }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault(); event.stopPropagation();
        if (filling) backToList(); else close();
      }}>
      {filling ? <form onSubmit={event => { event.preventDefault(); if (preview!.valid) use(filling); }}>
        <button type="button" className="text-button" onClick={backToList}><ArrowLeft size={14} aria-hidden />{t('back')}</button>
        <h3><bdi>{filling.name}</bdi></h3>
        {recipient}
        {fields.map((field, index) => <label key={field}>{t(field)}
          <input autoFocus={index === 0} autoComplete="off" required maxLength={promptTextLimit} value={values[field] ?? ''}
            list={field === 'card' ? id + 'cards' : undefined} onChange={event => {
              if (field === 'selection') setSelectionTooLong(false);
              setValues({ ...values, [field]: event.target.value });
            }} /></label>)}
        {fields.includes('card') && <datalist id={id + 'cards'}>{cards.slice(0, 200).map((title, index) => <option key={index} value={title} />)}</datalist>}
        <p className="quick-prompts-preview" dir="auto">{preview!.text}</p>
        {(preview!.text.length > promptTextLimit || (selectionTooLong && fields.includes('selection'))) &&
          <small role="alert">{t('length')}</small>}
        {notice}
        <button type="submit" className="primary-button" aria-disabled={checking || undefined}
          disabled={needsTarget || !preview!.valid}>{t('apply')}</button>
      </form> : <>
        <div className="quick-prompts-search">
          <Search size={16} aria-hidden />
          <input ref={search} role="combobox" autoComplete="off" spellCheck={false} maxLength={160} aria-label={t('search')} placeholder={t('search')}
            aria-autocomplete="list" aria-expanded={!!items.length} aria-controls={id + 'list'} aria-activedescendant={activeId}
            value={query} onChange={event => { setQuery(event.currentTarget.value); select(undefined); }} onKeyDown={searchKeys} />
          {query && <button type="button" className="icon-button" aria-label={t('clear')} title={t('clear')}
            onClick={() => { setQuery(''); search.current?.focus(); }}><X size={15} aria-hidden /></button>}
        </div>
        {recipient}
        <div className="quick-prompts-list" id={id + 'list'} role="listbox" aria-label={t('open')}>
          {(['team', 'own', 'ready'] as const).map(group => {
            const rows = items.filter(item => item.group === group);
            return rows.length > 0 && <div key={group} role="group" aria-labelledby={id + group}>
              <h3 id={id + group}>{t(group)}</h3>
              {rows.map(item => {
                const Icon = run && item.group === 'ready' ? Bot : icons[item.icon];
                return <button key={item.key} id={id + item.key} type="button" role="option" tabIndex={-1} disabled={checking || needsTarget} aria-selected={item === active}
                  title={item.message} onMouseDown={event => event.preventDefault()} onMouseMove={() => { if (!checking && item !== active) select(item.key); }}
                  onClick={() => use(item)}>
                  <Icon size={16} aria-hidden /><span><bdi>{item.name}</bdi><small>{item.message}</small></span>
                  <CornerDownLeft size={14} aria-hidden />
                </button>;
              })}
            </div>;
          })}
          {!items.length && <p role="status">{t('noMatches')}</p>}
        </div>
        {notice}
        {!saved && <small role="status">{t('loading')}</small>}
        {(['failedOwn', 'failedTeam'] as const).map(key => saved?.[key] && <p key={key} role="alert">{t(key)}{' '}
          <button type="button" className="text-button" onClick={() => setVersion(value => value + 1)}>{t('retry')}</button></p>)}
        <footer><small>{t('draft')}</small>
          {typeof window.studio.personalPrompts === 'function' && <button type="button" className="text-button" aria-haspopup="dialog"
            onClick={() => { setOpen(false); setManaging(true); }}><SlidersHorizontal size={14} aria-hidden />{t('manage')}</button>}
        </footer>
      </>}
    </div>}
    {managing && scope && <PersonalPrompts scope={scope} project={project} blocked={false}
      close={() => { setManaging(false); trigger.current?.focus(); }} />}
  </div>;
}
