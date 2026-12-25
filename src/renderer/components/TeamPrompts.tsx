import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, RefreshCw, type LucideIcon } from 'lucide-react';
import type { PersonalPrompt } from '../../shared/personal-prompts';
import type { TeamPromptBody, TeamPromptEntry, TeamPromptInput, TeamPromptLibrary, TeamPromptResult,
  TeamPromptScope } from '../../shared/team-prompts';
import { useUiLanguage } from '../ui-language';
import { personalPromptText } from './personal-prompt-language';
import { teamPromptText } from './team-prompt-language';
import './team-prompts.css';

type Props = {
  target: TeamPromptScope;
  icons: Record<PersonalPrompt['icon'],LucideIcon>;
  proposal?: {prompt:TeamPromptBody; id:string; revision:string};
  full: boolean;
  writing: (busy:boolean) => void;
  back: (destination:'list'|'reload'|'cancel') => void;
  copy: (prompt:TeamPromptBody) => void;
};
type Decision = Exclude<TeamPromptInput['operation']['action'],'read'|'propose'>;
type Command = {action:'read'; copy?:TeamPromptEntry} | {action:'propose'; id:string; revision:string}
  | {action:Decision; id:string; revision:number};
type Problem = Extract<TeamPromptResult,{error:string}>['error'];
type View = {stage:'proposal'} | {stage:'busy'; writing:boolean} | {stage:'error'; reason:Problem}
  | {stage:'list'; library:TeamPromptLibrary; done?:Decision|'propose'};

function matches(target:TeamPromptScope, library:TeamPromptLibrary) {
  return library.memberId===target.expectedMemberId && library.workspaceId===target.workspaceId &&
    library.projectId===target.projectId && library.entries.every(entry=>entry.state==='published' ||
      (entry.state==='pending' && (library.canPublish || entry.authorId===library.memberId)));
}

export function TeamPrompts({target, icons, proposal, full, writing, back, copy}:Props) {
  const language = useUiLanguage();
  const t = teamPromptText(language);
  const local = personalPromptText(language);
  const [view,setView] = useState<View>(proposal ? {stage:'proposal'} : {stage:'busy',writing:false});
  const [query,setQuery] = useState('');
  const [pendingFirst,setPendingFirst] = useState(true);
  const [expanded,expand] = useState<string>();
  const generation = useRef(0);
  const locked = useRef(false);
  const reloadPersonal = useRef(false);
  const notice = useId();
  const backButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  // A review in another window can replace the focused row, including its confirmation.
  const trackFocus = useCallback((row:HTMLLIElement | null)=>{
    if (!row) return;
    return ()=>{
      if (row.contains(document.activeElement)) (searchField.current ?? backButton.current)?.focus();
    };
  },[]);

  function fail(reason:Problem) {
    setQuery(''); expand(undefined); setView({stage:'error',reason});
  }

  async function run(command:Command) {
    if (locked.current) return;
    locked.current=true;
    const token = ++generation.current;
    const write = command.action!=='read';
    if (write) writing(true);
    expand(undefined);
    setView({stage:'busy',writing:write});
    try {
      const operation:TeamPromptInput['operation'] = command.action==='read' ? {action:'read'} :
        {...command,mutationId:crypto.randomUUID(),confirmed:true};
      const response = await window.studio.teamPrompts({...target,operation});
      if (token!==generation.current) return;
      if ('error' in response) {
        if (command.action==='propose' && response.error==='changed') reloadPersonal.current=true;
        return fail(response.error);
      }
      const {library} = response;
      if (!matches(target,library) || (operation.action!=='read' && library.receipt?.mutationId!==operation.mutationId))
        return fail('unavailable');
      if (command.action==='read' && command.copy) {
        // A copy must still be published and match the exact preview the user selected.
        const source = command.copy;
        const entry = library.entries.find(item=>item.id===source.id && item.state==='published');
        if (!entry || entry.revision!==source.revision || entry.prompt.name!==source.prompt.name ||
            entry.prompt.icon!==source.prompt.icon || entry.prompt.message!==source.prompt.message) return fail('changed');
        copy(entry.prompt);
        return;
      }
      setView({stage:'list',library,done:command.action==='read' ? undefined : command.action});
    } catch { if (token===generation.current) fail('unavailable'); }
    finally {
      if (token===generation.current) {
        locked.current=false;
        if (write) writing(false);
      }
    }
  }

  useLayoutEffect(()=>{
    if (!proposal) void run({action:'read'});
    return ()=>{ ++generation.current; locked.current=false; };
  },[]);

  // The dialog can stay open while membership or review rights change in another window.
  useLayoutEffect(()=>{
    if (view.stage!=='list') return;
    const token = generation.current;
    let active = true;
    let sequence = 0;
    async function refresh() {
      const request = ++sequence;
      const current = ()=>active && token===generation.current && request===sequence;
      try {
        const response = await window.studio.teamPrompts({...target,operation:{action:'read'}});
        if (!current()) return;
        if ('error' in response) return fail(response.error);
        if (!matches(target,response.library)) return fail('unavailable');
        setView({stage:'list',library:response.library});
      } catch { if (current()) fail('unavailable'); }
    }
    const timer = window.setInterval(refresh,20_000);
    window.addEventListener('focus',refresh);
    return ()=>{ active=false; window.clearInterval(timer); window.removeEventListener('focus',refresh); };
  },[view.stage]);

  if (view.stage==='proposal' && proposal) {
    const {prompt,id,revision} = proposal;
    const Icon = icons[prompt.icon];
    return <div className="personal-prompts-content team-prompts">
      <div>
        <small>{local('preview')}</small>
        <h3 className="team-prompt-heading"><Icon size={17} aria-label={local(prompt.icon)} /><bdi>{prompt.name}</bdi></h3>
        <p className="team-prompt-body" dir="auto">{prompt.message}</p>
      </div>
      <p id={notice}>{t('audience')}</p>
      <small>{t('contents')} {local('privacy')}</small>
      <div className="personal-prompt-actions">
        <button type="button" className="secondary-button" autoFocus onClick={()=>back('cancel')}>{local('cancel')}</button>
        <button type="button" className="primary-button" aria-describedby={notice}
          onClick={()=>void run({action:'propose',id,revision})}>{t('send')}</button>
      </div>
    </div>;
  }

  const library = view.stage==='list' ? view.library : undefined;
  const search = query.trim().toLocaleLowerCase(language);
  const items = (library?.entries ?? []).filter(({prompt})=>!search ||
    [prompt.name,prompt.message].some(text=>text.toLocaleLowerCase(language).includes(search)))
    .sort((a,b)=>(pendingFirst && Number(b.state==='pending')-Number(a.state==='pending')) ||
      a.prompt.name.localeCompare(b.prompt.name,language));
  return <div className="personal-prompts-content team-prompts">
    <div className="personal-prompt-actions">
      <button ref={backButton} type="button" className="text-button" disabled={view.stage==='busy' && view.writing}
        onClick={()=>back(reloadPersonal.current ? 'reload' : 'list')}>
        <ArrowLeft size={15} aria-hidden />{local('library')}</button>
      {view.stage!=='busy' && <button type="button" className="text-button" autoFocus={!library?.entries.length}
        onClick={()=>void run({action:'read'})}><RefreshCw size={14} aria-hidden />{local('reload')}</button>}
    </div>
    {view.stage==='busy' && <p role="status">{t(view.writing ? 'saving' : 'loading')}</p>}
    {view.stage==='error' && <p role="alert">{view.reason==='invalid' ? local(view.reason) : t(view.reason)}</p>}
    {view.stage==='list' && view.done && <p role="status">{t(`${view.done}Done`)}</p>}
    {library && (!library.entries.length ? <p>{t('empty')}</p> : <>
      <div className="personal-prompt-filters">
        <input ref={searchField} type="search" autoFocus autoComplete="off" aria-label={local('search')} placeholder={local('search')}
          value={query} onChange={event=>{setQuery(event.target.value);expand(undefined);}} />
        <select aria-label={local('sort')} value={pendingFirst ? 'pending' : 'name'}
          onChange={event=>setPendingFirst(event.target.value==='pending')}>
          <option value="pending">{t('pendingFirst')}</option>
          <option value="name">{local('byName')}</option>
        </select>
      </div>
      {!items.length && <p role="status">{local('noMatches')}</p>}
      <ul className="team-prompt-list">
        {items.map(entry=>{
          const {id,revision,prompt,state,authorId} = entry;
          const mine = authorId===library.memberId;
          const Icon = icons[prompt.icon];
          const open = expanded===id;
          return <li key={id+':'+revision+':'+library.canPublish} ref={trackFocus}>
            <button type="button" className="text-button team-prompt-row" aria-expanded={open}
              onClick={()=>expand(open ? undefined : id)}>
              <Icon size={16} aria-label={local(prompt.icon)} />
              <span><bdi>{prompt.name}</bdi>
                <small>{t(state==='published' ? 'published' : mine ? 'mine' : 'pending')}</small></span>
              <ChevronDown size={16} aria-hidden />
            </button>
            {open && <div className="team-prompt-detail">
              <p className="team-prompt-body" dir="auto">{prompt.message}</p>
              <Actions published={state==='published'} mine={mine} admin={library.canPublish} full={full}
                copy={()=>void run({action:'read',copy:entry})} decide={action=>void run({action,id,revision})} />
            </div>}
          </li>;
        })}
      </ul>
    </>)}
  </div>;
}

function Actions({published,mine,admin,full,copy,decide}:{
  published:boolean; mine:boolean; admin:boolean; full:boolean; copy:()=>void; decide:(action:Decision)=>void;
}) {
  const language = useUiLanguage();
  const t = teamPromptText(language);
  const local = personalPromptText(language);
  const question = useId();
  const [decision,ask] = useState<Decision>();
  const last = useRef<Decision>(undefined);
  if (decision) return <>
    <p id={question}>{t(`${decision}Question`)}</p>
    <div key="decision" className="personal-prompt-actions">
      <button type="button" className="secondary-button" autoFocus onClick={()=>ask(undefined)}>{local('cancel')}</button>
      <button type="button" className={decision==='publish' ? 'primary-button' : 'danger-button'}
        aria-describedby={question} onClick={()=>decide(decision)}>{t(decision)}</button>
    </div>
  </>;
  function action(kind:Decision) {
    return <button type="button" className={kind==='publish' ? 'secondary-button' : 'text-button personal-prompt-delete'}
      autoFocus={last.current===kind} onClick={()=>{last.current=kind;ask(kind);}}>{t(kind)}</button>;
  }
  return <>
    {published && full && <small>{local('library')} · {local('full')}</small>}
    <div key="choices" className="personal-prompt-actions">
      {published && <button type="button" className="secondary-button" disabled={full} onClick={copy}>{t('copy')}</button>}
      {admin && action(published ? 'remove' : 'publish')}
      {!published && (mine || admin) && action(mine ? 'withdraw' : 'decline')}
    </div>
  </>;
}
