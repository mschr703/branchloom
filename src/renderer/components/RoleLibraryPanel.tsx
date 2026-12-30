import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Pencil } from 'lucide-react';
import type { RoleDraft, RoleLibrary, RoleRequest, RoleScope } from '../../shared/custom-roles';
import { deviceManagerEfforts } from '../../shared/device-manager';
import type { ColumnEffort } from '../../shared/types';
import { AgentModelFields, levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { failureText } from '../failure-text';
import { coreFailure } from '../phrase-book';
import type { LibraryTarget } from '../team-extensions';
import { useUiLanguage } from '../ui-language';
import { extensionCopy } from './extension-copy';
import { roleCopy, roleTemplates, usesTemplate, type RoleTemplate } from './role-copy';
import './role-library.css';

function toggleChoice<T>(items: T[], key:T) {
  return items.includes(key) ? items.filter(x => x !== key) : [...items, key];
}

export function RoleLibraryPanel(props: RoleScope & { reveal?: Extract<LibraryTarget, { panel: 'roles' }>; owner?: boolean; reload: number }) {
  const { projectId, team, owner, reload } = props;
  const language = useUiLanguage(), t = roleCopy(language);
  const scope = { projectId, team };
  const [open,setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const wanted = useRef<RoleTemplate | 'own'>(undefined);
  useEffect(() => {
    if (!props.reveal) return;
    wanted.current = props.reveal.start;
    if (open && wanted.current) void send({ ...scope, action:'list' });
    setOpen(true);
    trigger.current?.focus({preventScroll:true});
    trigger.current?.scrollIntoView?.({block:'start'});
  },[props.reveal]);
  const [draft,setDraft] = useState<RoleDraft>();
  const [library,setLibrary] = useState<RoleLibrary>();
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState<string>();
  const epoch = useRef(0);

  async function send(request:RoleRequest) {
    const id = ++epoch.current;
    setBusy(true); setFailed(undefined);
    try {
      const result = await window.studio.customRoles(request);
      if (epoch.current !== id) return;
      const start = wanted.current;
      wanted.current = undefined;
      setLibrary(result);
      setDraft(start && (start === 'own' || !usesTemplate(result.roles, start)) ? fresh(result, start) : undefined);
    } catch (reason) { if (epoch.current === id) setFailed(failureText(reason)); }
    finally { if (epoch.current === id) setBusy(false); }
  }
  useEffect(() => {
    setLibrary(undefined); setDraft(undefined); setFailed(undefined);
    if (open) void send({ ...scope, action:'list' });
    return () => { ++epoch.current; };
  },[projectId,team?.workspaceId,team?.expectedMemberId,owner,reload,open]);
  const template = (key: RoleTemplate): Pick<RoleDraft,'name'|'mission'|'tools'> => ({ name:t(key), mission:t(roleTemplates[key].mission),
    tools: team ? [] : [roleTemplates[key].tool] });
  const freeAgents = ({ agents, roles }: RoleLibrary, own?: string) => agents.filter(agent => !roles.some(x=>x.agentId===agent.id && x.id!==own));
  function fresh(from: RoleLibrary, start: RoleTemplate | 'own'): RoleDraft | undefined {
    const agents = freeAgents(from);
    return agents.length ? { name:'', mission:'', agentId:agents.length === 1 ? agents[0]!.id : '', mode:'manual', tools:[], skills:[], advisor:null,
      ...(start !== 'own' && template(start)) } : undefined;
  }
  const free = library ? freeAgents(library, draft?.id) : [];
  const selected = free.find(agent => agent.id === draft?.agentId);
  const reviewer = !team && selected?.canConsult && selected.kind === 'codex' ? { ...selected, kind:'codex' as const } : undefined;
  const codex = useCodexModels(!!reviewer);
  const model = draft?.level?.model ?? '', effort = draft?.level?.effort ?? '';
  const blocked = !!draft?.level && (!reviewer || levelNeedsProof(reviewer, { model, effort }, undefined, codex.models, 'review'));
  function tune(next: string, value: ColumnEffort | '') {
    update({ level: next || value ? { model: next || null, effort: deviceManagerEfforts.find(level => level === value) ?? null } : undefined });
  }
  function update(partial:Partial<RoleDraft>) {
    if (draft) setDraft({...draft,...partial});
  }
  return <section className="role-library">
    <button ref={trigger} className="role-trigger" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <ChevronRight size={16} aria-hidden />{t('title')}
    </button>
    {open && <div aria-busy={busy}>
      {failed !== undefined && <p role="alert">{coreFailure(language, failed) ?? t('error')} <button type="button" className="text-button"
        onClick={()=>void send({...scope,action:'list'})}>{t('retry')}</button></p>}
      {library && <>
        <p>{t('help')}</p>
        {!library.agents.length ? <p>{t('empty')}</p> : !draft && !free.length && <p>{extensionCopy(language)('noAgent')}</p>}
        {!draft && library.roles.map(role=>{
          const profile=library.agents.find(item=>item.id===role.agentId);
          return <button key={role.id} className="role-line" type="button" onClick={()=>setDraft(role)}>
            <strong>{role.name}</strong><span>{[profile?.name ?? t('unavailable'), role.level?.model ?? profile?.model,
              role.level?.effort && levelName(role.level.effort, language), t(role.mode)].filter(Boolean).join(' · ')}</span><Pencil size={14}/>
          </button>;
        })}
        {!draft && !!free.length && <button className="text-button" type="button"
          onClick={()=>setDraft(fresh(library,'own'))}>
          <Plus size={16}/>{t('new')}</button>}
        {draft && <form onSubmit={event => {
          event.preventDefault();
          if (!busy && !blocked) void send({...scope,action:'save',revision:library.revision, role:{...draft,
            ...(draft.level && { level: { ...draft.level, model: model.trim() || null } }),
            skills:draft.skills.filter(s=>library.available.includes(s))}});
        }}>
          {!draft.id && <div className="role-examples">{t('template')}
            {(Object.keys(roleTemplates) as RoleTemplate[]).map(key=><button key={key} type="button" className="text-button"
              onClick={()=>update(template(key))}>{t(key)}</button>)}
          </div>}
          <div className="role-pair">
            <label>{t('name')}<input maxLength={64} required autoFocus={!draft.name || !!draft.agentId} value={draft.name} onChange={e=>update({name:e.target.value})}/></label>
            <label>{t('agent')}<select required autoFocus={!!draft.name && !draft.agentId} value={draft.agentId} onChange={e=>update({agentId:e.target.value,level:undefined})}>
              {!free.some(x=>x.id===draft.agentId) && <option value={draft.agentId} disabled>{t(draft.agentId ? 'unavailable' : 'choose')}</option>}
              {free.map(agent=><option key={agent.id} value={agent.id}>{agent.name} · {agent.kind}{agent.model && ' · '+agent.model}</option>)}
            </select></label>
          </div>
          {reviewer ? <div className="role-review-level">
            <p>{t('opinionScope')}</p>
            <AgentModelFields key={reviewer.id} profile={reviewer} model={model} effort={effort} codex={codex}
              place="review" name={draft.name || t('title')} disabled={busy} onModel={tune} onEffort={next => tune(model, next)} />
          </div> : selected && !team && <p>{t('noOpinion')}{draft.level && <button className="text-button" type="button"
            disabled={busy} onClick={() => update({ level: undefined })}>{t('resetLevel')}</button>}</p>}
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
            <button className="primary-button" disabled={busy || blocked || !!draft.agentId && !selected}>{t('save')}</button>
            <button className="text-button" type="button" disabled={busy} onClick={()=>setDraft(undefined)}>{t('cancel')}</button>
            {draft.id && <button className="text-button" type="button" disabled={busy}
              onClick={()=>void send({...scope,action:'remove',revision:library.revision,id:draft.id!})}>{t('remove')}</button>}
          </div>
        </form>}
      </>}
    </div>}
  </section>;
}
