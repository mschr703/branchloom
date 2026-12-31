import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, CircleHelp, CodeXml, Lightbulb, ListChecks, LockKeyhole, Plus, Star, StickyNote, UsersRound, X } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { personalPromptLimit, promptFields, promptIcons, promptNameLimit, promptPreview, promptTextLimit, validPromptText,
  type PersonalPrompt, type PersonalPromptLibrary, type PersonalPromptRequest, type PersonalPromptResult,
  type PromptValues } from '../../shared/personal-prompts';
import { useUiLanguage } from '../ui-language';
import { personalPromptText } from './personal-prompt-language';
import { TeamPrompts } from './TeamPrompts';
import { teamPromptText } from './team-prompt-language';
import './personal-prompts.css';

type Props = {
  scope: RoleScope;
  project: string;
  blocked: boolean;
  close: () => void;
  insert?: (text:string) => void;
};
type Draft = Omit<PersonalPrompt,'id'> & {id?:string};
type Problem = Extract<PersonalPromptResult,{error:string}>['error'];
const icons = { note:StickyNote, idea:Lightbulb, check:ListChecks, question:CircleHelp, code:CodeXml };
const empty:Draft = {name:'',icon:'note',message:'',favorite:false};

function samePrompt(source:PersonalPrompt | undefined, current:PersonalPrompt | undefined) {
  return !!source && !!current && source.id===current.id && source.name===current.name &&
    source.message===current.message && source.icon===current.icon && source.favorite===current.favorite;
}

function copyName(name:string) {
  const suffix = ' (2)';
  const limit = promptNameLimit-suffix.length;
  if (name.length<=limit) return name+suffix;
  const parts = new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(name);
  return name.slice(0,parts.containing(limit)!.index)+suffix;
}

export function PersonalPrompts(props:Props) {
  const {scope, insert} = props;
  const key = JSON.stringify([scope.projectId,scope.team?.workspaceId,scope.team?.expectedMemberId,!!insert]);
  return <PromptDialog key={key} {...props} />;
}

/** Separate portal keeps all editing and placeholder fields outside the chat's submit form. */
function PromptDialog(props:Props) {
  const {scope, project, blocked, close, insert} = props;
  const language = useUiLanguage();
  const t = personalPromptText(language);
  const teamText = teamPromptText(language);
  const team = scope.team && typeof window.studio.teamPrompts==='function' ? scope.team : undefined;
  const [teamOpen,setTeamOpen] = useState(false);
  const [teamCopy,setTeamCopy] = useState(false);
  const [recovery,setRecovery] = useState<'reloaded' | 'separate'>();
  const title = useId();
  const missing = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const current = useRef(props);
  current.current = props;
  const [library,setLibrary] = useState<PersonalPromptLibrary>();
  const [query,setQuery] = useState('');
  const [favoritesFirst,setFavoritesFirst] = useState(true);
  const [selected,select] = useState<string>();
  const [editor,edit] = useState<Draft>();
  const [values,setValues] = useState<PromptValues>({});
  const [busy,setBusy] = useState(false);
  const [problem,setProblem] = useState<Problem>();
  const [deleting,setDeleting] = useState(false);
  const active = library?.prompts.find(p=>p.id===selected);
  const prompts = library?.prompts ?? [];
  const full = prompts.length>=personalPromptLimit;
  const search = query.trim().toLocaleLowerCase(language);
  const items = prompts.filter(item=>!search || [item.name,item.message].some(text=>text.toLocaleLowerCase(language).includes(search)))
    .sort((a,b)=>(favoritesFirst && Number(b.favorite)-Number(a.favorite)) || a.name.localeCompare(b.name,language));
  const preview = active && promptPreview(active.message,project,values);
  const fields = (['card','selection'] as const).filter(key=>active?.message.includes('{'+key+'}'));
  const stale = problem==='changed' || problem==='unavailable' || problem==='offline';
  const locked = useRef<PersonalPromptRequest['action']|'team'|null>(null);
  function leave() {
    if (!locked.current && (!editor || window.confirm(t('discard')))) close();
  }
  function show(id?:string, previewValues:PromptValues={}) {
    select(id); edit(undefined); setTeamCopy(false); setRecovery(undefined);
    setValues(previewValues); setDeleting(false); setProblem(undefined);
  }
  function fail(reason:Problem) {
    if (reason==='unavailable') {
      // Access or protected storage could not be verified. Do not redisplay a cached preview on retry.
      show(); setQuery(''); setLibrary(undefined);
    }
    setProblem(reason);
  }

  function resumeDraft(fresh:PersonalPromptLibrary, draft:Draft) {
    // A copy has no draft ID. Its preview values still belong to the selected original.
    if (!samePrompt(active,fresh.prompts.find(item=>item.id===selected))) setValues({});
    // Reuse an ID only if the stored original has not changed under an unsaved edit.
    const original = library?.prompts.find(item=>item.id===draft.id);
    const latest = fresh.prompts.find(item=>item.id===draft.id);
    if (draft.id && !samePrompt(original,latest)) {
      const { name, icon, message, favorite } = draft;
      edit({name,icon,message,favorite}); select(undefined); setRecovery('separate');
    } else {
      edit(draft); setRecovery(previous=>previous==='separate' ? previous : 'reloaded');
    }
  }

  async function run(request:PersonalPromptRequest, copy?:Draft) {
    if (locked.current || (request.action==='prepare' && (!insert || blocked))) return;
    locked.current = request.action;
    const token = ++generation.current;
    setBusy(true);
    if (!stale) setProblem(undefined);
    try {
      const response = await window.studio.personalPrompts(request);
      if (token!==generation.current) return;
      if ('error' in response) { fail(response.error); return; }
      if ('text' in response) {
        if (request.action!=='prepare' || response.text!==preview?.text) return setProblem('changed');
        if (current.current.insert && !current.current.blocked) {
          dialog.current?.close?.();
          current.current.insert(response.text);
        }
        return;
      }
      const fresh = response.library;
      setLibrary(fresh); setProblem(undefined);
      if (request.action==='read' && copy) {
        setTeamCopy(true); edit(copy);
      } else if (request.action==='read' && editor) {
        resumeDraft(fresh,editor);
      } else {
        show(request.action==='save' ? request.prompt.id ?? fresh.prompts.at(-1)?.id : undefined);
      }
    } catch { if (token===generation.current) fail('unavailable'); }
    finally { if (token===generation.current) { locked.current=null; setBusy(false); } }
  }
  // A rename keeps local edits, but invalidates any insertion confirmed for the previous name.
  useLayoutEffect(() => {
    if (locked.current!=='prepare') return;
    ++generation.current;
    locked.current=null;
    setBusy(false);
    show();
  }, [project]);
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else { node.open=true; node.querySelector('button')?.focus(); }
    void run({...scope,action:'read'});
    return () => { ++generation.current; locked.current=null; if (node.open) node.close?.(); };
  }, []);
  return createPortal(<dialog ref={dialog} className="personal-prompts" aria-labelledby={title}
    onCancel={event=>{event.preventDefault();event.stopPropagation();leave();}} onKeyDown={event=>event.stopPropagation()}>
    <header>
      <div><h2 id={title}>{teamOpen ? teamText('library') : t('library')}</h2>
        <small>{teamOpen ? <UsersRound size={14} aria-hidden /> : <><LockKeyhole size={13} aria-hidden /> {t('scope')} ·</>} <bdi>{project}</bdi></small></div>
      <button type="button" className="icon-button" disabled={busy} onClick={leave} aria-label={t('close')}><X size={18} aria-hidden /></button>
    </header>
    {teamOpen && scope.team ? <TeamPrompts target={{projectId:scope.projectId,workspaceId:scope.team.workspaceId,
      expectedMemberId:scope.team.expectedMemberId}} icons={icons} full={full}
      proposal={active && library?.revision ? {id:active.id,revision:library.revision,
        prompt:{name:active.name,icon:active.icon,message:active.message}} : undefined}
      writing={value=>{locked.current=value ? 'team' : null;setBusy(value);}}
      back={destination=>{
        setTeamOpen(false);
        if (destination!=='cancel') show();
        if (destination==='reload') void run({...scope,action:'read'});
      }}
      copy={({name,icon,message})=>{
        show(); setTeamOpen(false); setLibrary(undefined);
        void run({...scope,action:'read'},{name,icon,message,favorite:false});
      }} /> : <>
    {problem && <p role="alert">{t(problem)} {stale && <button type="button" className="text-button" autoFocus disabled={busy}
      onClick={()=>void run({...scope,action:'read'})}>{t('reload')}</button>}</p>}
    {busy && !library && <progress aria-label={t('library')} />}
    {library && !stale && <fieldset className="personal-prompts-content" disabled={busy}>
      {editor ? <>
        {teamCopy && <small role="status">{teamText('unsaved')}</small>}
        {recovery && <p className="personal-prompt-recovery" role="status">{t(recovery)}</p>}
        {full && !editor.id && <p role="alert">{t('full')}{' '}
          <button type="button" className="text-button" onClick={()=>void run({...scope,action:'read'})}>{t('reload')}</button>
        </p>}
        <label>{t('name')}<input autoFocus value={editor.name} maxLength={promptNameLimit} autoComplete="off"
          onChange={event=>edit({...editor,name:event.target.value})} /></label>
        <div className="personal-prompt-actions" role="group" aria-label={t('icon')}>
          {promptIcons.map(icon=>{
            const Icon = icons[icon];
            return <button type="button" key={icon} className="icon-button" title={t(icon)} aria-label={t(icon)}
              aria-pressed={editor.icon===icon} onClick={()=>edit({...editor,icon})}><Icon size={17} aria-hidden /></button>;
          })}
          <label><input type="checkbox" checked={editor.favorite}
            onChange={event=>edit({...editor,favorite:event.target.checked})} /> {t('favorite')}</label>
        </div>
        <label>{t('message')}<textarea value={editor.message} maxLength={promptTextLimit} rows={5} autoComplete="off"
          onChange={event=>edit({...editor,message:event.target.value})} /></label>
        <div className="personal-prompt-actions" role="group" aria-label={t('placeholders')}>
          {promptFields.map(field=>{
            const suffix = (editor.message && !/\s$/.test(editor.message) ? ' ' : '') + '{'+field+'}';
            return <button key={field} type="button" className="text-button" disabled={editor.message.length+suffix.length>promptTextLimit}
              onClick={()=>edit({...editor,message:editor.message+suffix})}><Plus size={14} aria-hidden />{t(field)}</button>;
          })}
        </div>
        {editor.message.trim() && !validPromptText(editor.message) && <small role="alert">{t('invalid')}</small>}
        <small>{t('privacy')}</small>
        <div className="personal-prompt-actions">
          <button type="button" className="secondary-button" onClick={()=>show(selected,values)}>{t('cancel')}</button>
          <button type="button" className="primary-button" disabled={(full && !editor.id) || !editor.name.trim() || !validPromptText(editor.message)}
            onClick={()=>void run({...scope,action:'save',revision:library.revision,prompt:editor})}>{t('save')}</button>
        </div>
      </> : active && preview && library.revision ? <>
        <button ref={listButton} type="button" className="text-button" autoFocus={!fields.length} onClick={()=>show()}><ArrowLeft size={14} aria-hidden />{t('list')}</button>
        <h3><bdi>{active.name}</bdi></h3>
        {deleting ? <>
          <p role="alert">{t('sure')}</p>
          <div className="personal-prompt-actions">
            <button type="button" className="secondary-button" autoFocus onClick={()=>{setDeleting(false);listButton.current?.focus();}}>{t('cancel')}</button>
            <button type="button" className="text-button personal-prompt-delete" onClick={()=>void run({...scope,
              action:'delete',revision:library.revision!,id:active.id,confirmed:true})}>{t('delete')}</button>
          </div>
        </> : <>
          {!!fields.length && <small>{t('values')} {t('privacy')}</small>}
          {fields.map((field,index)=><label key={field}>{t(field)}
            <input ref={index===0 ? firstField : undefined} autoFocus={index===0} required
              aria-describedby={preview.missing.includes(field) ? missing : undefined}
              value={values[field] ?? ''} autoComplete="off" maxLength={promptTextLimit}
              onChange={event=>setValues({...values,[field]:event.target.value})} /></label>)}
          <div className="personal-prompt-preview">
            <div className="personal-prompt-actions">
              <strong>{t('preview')}</strong>
              {!!fields.length && <button type="button" className="text-button" disabled={!fields.some(field=>values[field])}
                onClick={()=>{show(active.id);firstField.current?.focus();}}>{t('reset')}</button>}
            </div>
            <p dir="auto">{preview.text}</p>
          </div>
          {!!preview.missing.length && <small id={missing} role="status">{t('missing')} · {preview.missing.map(t).join(', ')}</small>}
          {preview.text.length>promptTextLimit && <small role="alert">{t('length')}</small>}
          {insert && <>
            <small>{blocked ? t('occupied') : t('review')}</small>
            <button type="button" className="primary-button" disabled={blocked || !preview.valid}
              onClick={()=>void run({...scope,action:'prepare',revision:library.revision!,id:active.id,values})}>{t('apply')}</button>
          </>}
          <div className="personal-prompt-actions">
            <button type="button" className="text-button" onClick={()=>edit(active)}>{t('edit')}</button>
            <button type="button" className="text-button" disabled={full}
              onClick={()=>edit({...active,id:undefined,favorite:false,name:copyName(active.name)})}>{t('copy')}</button>
            <button type="button" className="text-button personal-prompt-delete" onClick={()=>setDeleting(true)}>{t('delete')}</button>
          </div>
          {team && <button type="button" className="text-button team-prompt-open" onClick={()=>setTeamOpen(true)}>
            <UsersRound size={16} aria-hidden />{teamText('suggest')}</button>}
        </>}
      </> : <>
        {prompts.length ? <div className="personal-prompt-filters">
          <input type="search" autoFocus autoComplete="off" aria-label={t('search')} placeholder={t('search')}
            value={query} onChange={event=>setQuery(event.target.value)} />
          <select aria-label={t('sort')} value={favoritesFirst ? 'favorites' : 'name'}
            onChange={event=>setFavoritesFirst(event.target.value==='favorites')}>
            <option value="favorites">{t('favorites')}</option>
            <option value="name">{t('byName')}</option>
          </select>
        </div> : <p>{t('intro')}</p>}
        <div className="personal-prompt-actions">
          <button type="button" className="secondary-button" autoFocus={!prompts.length} disabled={full}
            onClick={()=>edit(empty)}><Plus size={16} aria-hidden />{t('new')}</button>
          {team && <button type="button" className="text-button team-prompt-open" onClick={()=>setTeamOpen(true)}>
            <UsersRound size={16} aria-hidden />{teamText('library')}</button>}
        </div>
        {full && <small>{t('full')}</small>}
        {!!prompts.length && !items.length && <p role="status">{t('noMatches')}</p>}
        <div className="personal-prompt-list">
          {items.map(item=>{
            const Icon = icons[item.icon];
            return <button key={item.id} type="button" className="text-button" onClick={()=>show(item.id)}>
              <Icon size={16} aria-hidden /><bdi>{item.name}</bdi>
              {item.favorite && <Star size={15} aria-label={t('favorite')} />}</button>;
          })}
        </div>
      </>}
    </fieldset>}
    </>}
  </dialog>,document.body);
}
