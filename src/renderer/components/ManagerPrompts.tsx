import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, CornerDownLeft, Search, X } from 'lucide-react';
import type { PlanningScope } from '../../shared/project-planning';
import { useUiLanguage } from '../ui-language';
import { managerPrompts, managerPromptText, type ManagerPrompt } from './manager-prompt-language';
import { ProjectPlanningButton } from './ProjectPlanning';
import { PersonalPrompts } from './PersonalPrompts';
import { TeamPromptSources } from './TeamPromptSources';
import './manager-prompts.css';

/** Kept by the composer when a tab unmounts the picker. Never retain source names or checked rows. */
export function useManagerPromptChoice(text: string, context: string | undefined) {
  const language = useUiLanguage();
  const [picked, setPicked] = useState<{ context: string; kind: ManagerPrompt; edited: boolean }>();
  useLayoutEffect(() => {
    if (!picked) return;
    if (!text.trim() || (context !== undefined && picked.context !== context)) setPicked(undefined);
    else if (!picked.edited && text !== managerPromptText(language)(`${picked.kind}Question`))
      setPicked({ ...picked, edited: true });
  }, [text, context, picked, language]);
  return {
    kind: picked?.context === context ? picked?.kind : undefined,
    edited: picked?.edited,
    choose: (kind?: ManagerPrompt) => setPicked(context && kind ? { context, kind, edited: false } : undefined),
  };
}

type Props = {
  choice?: ReturnType<typeof useManagerPromptChoice>;
  scope: PlanningScope;
  project: string;
  hasCards: boolean;
  partial?: boolean;
  disabled: boolean;
  text: string;
  pristine?: boolean;
  mode?: 'cloud' | 'device' | 'host';
  mayPlanIdeas?: boolean;
  onDraft: (question: string) => void;
  onPlanApplied?: () => unknown;
};

/** Only fills a draft. The composer still owns sending and consent. */
export function ManagerPrompts({scope, project, hasCards, partial, disabled, text, pristine, mode = 'device',
  mayPlanIdeas = true, choice, onDraft, onPlanApplied}: Props) {
  const language = useUiLanguage();
  const t = managerPromptText(language);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState(false);
  const [local, setLocal] = useState<ManagerPrompt>();
  const chosen = choice ? choice.kind : local;
  const setChosen = choice?.choose ?? setLocal;
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<ManagerPrompt>();
  const occupied = !!text && !pristine;
  useEffect(() => { if (!text) setLocal(undefined); }, [text]);
  const sourceKind = scope.team && (chosen === 'ideas' || chosen === 'models') ? chosen : undefined;
  const showSources = sourceKind && !choice?.edited && text === t(`${sourceKind}Question`);
  function hint(key: ManagerPrompt) {
    if (!scope.team && key === 'ideas') return t('ownIdeas');
    if ((!scope.team || mode === 'host') && key === 'models') return t('ownModels');
    if (key !== 'board') return t(`${key}Hint`);
    if (!hasCards) return t('empty');
    return (partial ? t('partial') + ' ' : '') + t(scope.team && mode === 'device' ? 'preview' : 'boardHint');
  }
  function canPick(key: ManagerPrompt) {
    return !disabled && !occupied && (key !== 'board' || hasCards);
  }
  const term = query.trim().toLocaleLowerCase(language);
  const matches = open ? managerPrompts.filter(key =>
    !term || (t(key) + ' ' + hint(key)).toLocaleLowerCase(language).includes(term)) : [];
  const enabled = matches.filter(canPick);
  const active = selection && enabled.includes(selection) ? selection : enabled[0];
  const activeId = active ? id + '-' + active : undefined;
  useEffect(() => {
    if (activeId && document.activeElement === search.current)
      document.getElementById(activeId)?.scrollIntoView?.({block:'nearest'});
  }, [activeId, query]);
  function filter(value: string) {
    setQuery(value);
    setSelection(undefined);
  }
  function close() {
    setOpen(false);
    filter('');
  }
  function pick(key: ManagerPrompt) {
    if (!canPick(key)) return;
    close();
    setChosen(key);
    onDraft(t(`${key}Question`));
  }
  function searchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== 'Enter' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    if (!active) return;
    if (event.key === 'Enter') {
      if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) pick(active);
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setSelection(enabled[(enabled.indexOf(active) + step + enabled.length) % enabled.length]);
  }
  return <div className="manager-prompts" onKeyDown={event => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault(); event.stopPropagation(); close(); trigger.current?.focus();
    }
  }}>
    <button type="button" className="text-button manager-prompts-toggle" ref={trigger}
      aria-expanded={open} aria-controls={id} disabled={disabled} onClick={() => open ? close() : setOpen(true)}>
      {t('open')} <ChevronDown size={14} aria-hidden />
    </button>
    <div id={id} hidden={!open}>
      {open && <>
        <small>{t('scope')} · <bdi>{project}</bdi></small>
        {typeof window.studio?.personalPrompts === 'function' &&
          <button type="button" className="text-button personal-prompt-open" aria-haspopup="dialog"
            disabled={disabled} onClick={()=>setLibrary(true)}>{t('library')}</button>}
        {occupied && <p role="status" id={id + '-occupied'}>{t('occupied')}</p>}
        <div className="manager-prompts-search">
          <Search size={16} aria-hidden />
          {/* Keep implicit submission out of the surrounding chat form, including during IME input. */}
          <input ref={search} autoFocus form="" role="combobox" autoComplete="off" spellCheck={false} maxLength={160}
            aria-label={t('search')} placeholder={t('search')} aria-autocomplete="list" aria-expanded={!!matches.length}
            aria-keyshortcuts="ArrowDown ArrowUp Enter Escape"
            aria-controls={id + '-list'} aria-activedescendant={activeId} aria-describedby={occupied ? id + '-occupied' : undefined}
            disabled={disabled} value={query} onChange={event => filter(event.currentTarget.value)} onKeyDown={searchKeys} />
          {query && <button type="button" className="icon-button" disabled={disabled} aria-label={t('clear')} title={t('clear')}
            onClick={() => { filter(''); search.current?.focus(); }}><X size={15} aria-hidden /></button>}
        </div>
        {!matches.length && <p role="status">{t('noMatches')}</p>}
        <div className="manager-prompts-list" id={id + '-list'} role="listbox" aria-label={t('open')} hidden={!matches.length}>
          {matches.map(key => <button key={key} type="button" className="text-button" data-question={key}
            id={id + '-' + key} role="option" tabIndex={-1} aria-selected={key === active}
            aria-label={t(key)} aria-describedby={id + key} disabled={!canPick(key)}
            onMouseDown={event => event.preventDefault()} onClick={() => pick(key)}>
            <span>{t(key)}</span><small id={id + key}>{hint(key)}</small>
            {key === active && <CornerDownLeft size={15} aria-hidden />}
          </button>)}
        </div>
      </>}
    </div>
    {library && <PersonalPrompts key={JSON.stringify([scope.projectId,scope.team?.workspaceId,scope.team?.expectedMemberId])}
      scope={scope} project={project} blocked={disabled || occupied} close={()=>setLibrary(false)}
      insert={message=>{
        if (disabled || occupied) return;
        setLibrary(false); close(); setChosen(undefined); onDraft(message);
      }} />}
    {!open && chosen && text && <div className="manager-prompts-note">
      <small role="status">{sourceKind && !showSources ? t('review') : hint(chosen)}</small>
      {scope.team && sourceKind && showSources &&
        <TeamPromptSources key={JSON.stringify([scope.projectId, scope.team.workspaceId, scope.team.expectedMemberId, chosen])}
          scope={{projectId:scope.projectId, ...scope.team}} kind={sourceKind} question={text} disabled={disabled}
          limit={mode === 'device' ? 600 : mode === 'cloud' ? 1200 : 4000} onDraft={onDraft} />}
      {chosen === 'ideas' && mayPlanIdeas && <ProjectPlanningButton scope={{...scope,source:'ideas'}} language={language}
        disabled={disabled} onApplied={onPlanApplied} />}
    </div>}
  </div>;
}
