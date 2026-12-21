import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Pencil } from 'lucide-react';
import type { RoleDraft, RoleLibrary, RoleRequest, RoleScope } from '../../shared/custom-roles';
import { useUiLanguage } from '../ui-language';
import { roleCopy } from './role-copy';
import './role-library.css';

function toggleChoice<T>(items: T[], key:T) {
  return items.includes(key) ? items.filter(x => x !== key) : [...items, key];
}

export function RoleLibraryPanel(props: RoleScope & { reveal?: object; owner?: boolean; reload: number }) {
  const { projectId, team, owner, reload } = props;
  const t = roleCopy(useUiLanguage());
  const scope = { projectId, team };
  const [open,setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!props.reveal) return;
    setOpen(true);
    trigger.current?.focus({preventScroll:true});
    trigger.current?.scrollIntoView?.({block:'start'});
  },[props.reveal]);
  const [draft,setDraft] = useState<RoleDraft>();
  const [library,setLibrary] = useState<RoleLibrary>();
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const epoch = useRef(0);

  async function send(request:RoleRequest) {
    const id = ++epoch.current;
    setBusy(true); setFailed(false);
    try {
      const result = await window.studio.customRoles(request);
      if (epoch.current !== id) return;
      setLibrary(result);
      setDraft(undefined);
    } catch { if (epoch.current === id) setFailed(true); }
    finally { if (epoch.current === id) setBusy(false); }
  }
  useEffect(() => {
    setLibrary(undefined); setDraft(undefined); setFailed(false);
    if (open) void send({ ...scope, action:'list' });
    return () => { ++epoch.current; };
  },[projectId,team?.workspaceId,team?.expectedMemberId,owner,reload,open]);
  const free = library?.agents.filter(agent => !library.roles.some(x=>x.agentId===agent.id && x.id!==draft?.id)) ?? [];
  function update(partial:Partial<RoleDraft>) {
    if (draft) setDraft({...draft,...partial});
  }
  return <section className="role-library">
    <button ref={trigger} className="role-trigger" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <ChevronRight size={16} aria-hidden />{t('title')}
    </button>
    {open && <div aria-busy={busy}>
      {failed && <p role="alert">{t('error')} <button type="button" className="text-button"
        onClick={()=>void send({...scope,action:'list'})}>{t('retry')}</button></p>}
      {library && <>
        <p>{t('help')}</p>
        {!library.agents.length && <p>{t('empty')}</p>}
        {!draft && library.roles.map(role=>{
          const profile=library.agents.find(item=>item.id===role.agentId);
          return <button key={role.id} className="role-line" type="button" onClick={()=>setDraft(role)}>
            <strong>{role.name}</strong><span>{profile?.name ?? t('unavailable')} · {t(role.mode)}</span><Pencil size={14}/>
          </button>;
        })}
        {!draft && !!free.length && <button className="text-button" type="button"
          onClick={()=>setDraft({name:'',mission:'',agentId:free.length === 1 ? free[0]!.id : '',mode:'manual',tools:[],skills:[],advisor:null})}>
          <Plus size={16}/>{t('new')}</button>}
        {draft && <form onSubmit={event => {
          event.preventDefault();
          if (!busy) void send({...scope,action:'save',revision:library.revision, role:{...draft,skills:draft.skills.filter(s=>library.available.includes(s))}});
        }}>
          {!draft.id && <div className="role-examples">{t('template')}
            <button type="button" className="text-button" onClick={()=>update({name:t('user'), mission:t('userTask'),
              tools:team?[]:['replay']})}>{t('user')}</button>
            <button type="button" className="text-button" onClick={()=>update({name:t('verifier'), mission:t('verifyTask'),
              tools:team?[]:['proof']})}>{t('verifier')}</button>
          </div>}
          <div className="role-pair">
            <label>{t('name')}<input maxLength={64} required value={draft.name} onChange={e=>update({name:e.target.value})}/></label>
            <label>{t('agent')}<select required value={draft.agentId} onChange={e=>update({agentId:e.target.value})}>
              {!free.some(x=>x.id===draft.agentId) && <option value={draft.agentId} disabled>{draft.agentId ? t('unavailable') : t('agent')}</option>}
              {free.map(agent=><option key={agent.id} value={agent.id}>{agent.name} · {agent.kind}{agent.model && ' · '+agent.model}</option>)}
            </select></label>
          </div>
          <label>{t('instructions')}<textarea required rows={3} maxLength={1400} value={draft.mission}
            onChange={e=>update({mission:e.target.value})}/></label>
          <div className="role-pair">
            <label>{t('mode')}<select value={draft.mode} onChange={e=>update({mode:e.target.value as RoleDraft['mode'],advisor:null})}>
              <option value="manual">{t('manual')}</option>
              <option value="context">{t('context')}</option>
              {!team && <option value="required">{t('required')}</option>}
            </select></label>
            {team && owner && draft.mode==='context' && <label>{t('advice')}<select value={draft.advisor ?? ''}
              onChange={e=>update({advisor:(e.target.value || null) as RoleDraft['advisor']})}>
              <option value="">{t('off')}</option><option value="design">{t('design')}</option>
              <option value="disclosure">{t('disclosure')}</option>
            </select></label>}
          </div>
          {draft.mode==='required' && <p role="note">{t('requiredNote')}</p>}
          {!team && <fieldset><legend>{t('tools')}</legend>{(['proof','replay'] as const).map(tool=><label key={tool}>
            <input type="checkbox" checked={draft.tools.includes(tool)} onChange={()=>update({tools:toggleChoice(draft.tools,tool)})}/>
            {t(tool)}</label>)}</fieldset>}
          {!!library.available.length && <fieldset><legend>{t('skills')}</legend>{library.available.map(skill=><label key={skill}>
            <input type="checkbox" checked={draft.skills.includes(skill)}
              onChange={()=>update({skills:toggleChoice(draft.skills,skill)})}/>{t(skill)}</label>)}</fieldset>}
          <div className="role-actions">
            <button className="primary-button" disabled={busy || !free.some(x=>x.id===draft.agentId)}>{t('save')}</button>
            <button className="text-button" type="button" disabled={busy} onClick={()=>setDraft(undefined)}>{t('cancel')}</button>
            {draft.id && <button className="text-button" type="button" disabled={busy}
              onClick={()=>void send({...scope,action:'remove',revision:library.revision,id:draft.id!})}>{t('remove')}</button>}
          </div>
        </form>}
      </>}
    </div>}
  </section>;
}
