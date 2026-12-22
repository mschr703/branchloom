import { useUiLanguage } from '../ui-language';
import { teamProjectText } from './team-project-language';
import { teamFailure } from '../team-failure';
import { choiceLabels } from '../project-choice';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { MAX_TEAM_DIRECTORY_PROJECTS, type ManagedProjectAccessChange, type TeamProjectAccessLevel as Access,
  type TeamProjectDirectory } from '../../shared/cloud-account';
import { useInvitationCapacity } from './TeamInvitation';
import './managed-team-projects.css';

type Project = TeamProjectDirectory['projects'][number];
type Grant = Pick<ManagedProjectAccessChange, 'memberId' | 'expectedAccess' | 'access'>;
type Props = {
  workspaceId: string;
  expectedMemberId: string;
  projectId: string;
  visible: boolean;
  offline: boolean;
  onChanged: () => void;
  expanded?: boolean;
  onWorking?: (working: boolean) => void;
  onSelect?: (projectId: string) => void;
  onDirectory?: (projects: TeamProjectDirectory['projects']) => void;
  activeProjects?: ReadonlyArray<{ id: string }>;
};

function ProjectArchive({ project, disabled, full, onBegin, onConfirm }: {
  project: Project; disabled: boolean; full: boolean; onBegin: () => void; onConfirm: () => void;
}) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const [confirming, setConfirming] = useState(false);
  const description = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const blocked = project.archived && full;
  return <div className="managed-project-archive" onKeyDown={event => {
    if (event.key === 'Escape' && confirming && !disabled) {
      event.preventDefault(); event.stopPropagation(); setConfirming(false); toggle.current?.focus();
    }
  }}>
    {confirming ? <p id={description} role="status">
      <strong>{language === 'de' ? `„${project.name}“ ${project.archived ? 'wiederherstellen' : 'archivieren'}?`
        : `${project.archived ? t.restore : t.archive} ${project.name}${language === 'zh-CN' ? '？' : '?'}`}</strong>{' '}
      {project.archived
        ? t.restoreHint
        : t.archiveHint}
    </p> : project.archived && <p id={description}>
      {t.readOnly}{blocked && ' ' + t.needSlot}
    </p>}
    <div>
      <button ref={toggle} type="button" className="text-button" disabled={disabled || blocked}
        aria-expanded={confirming} aria-describedby={confirming || project.archived ? description : undefined}
        onClick={() => { if (!confirming) onBegin(); setConfirming(!confirming); }}>
        {confirming ? t.cancel : project.archived ? t.restore : t.archive}
      </button>
      {confirming && <button type="button" className="secondary-button" disabled={disabled || blocked}
        aria-describedby={description} onClick={onConfirm}>
        {project.archived ? t.restoreProject : t.archiveProject}
      </button>}
    </div>
  </div>;
}

function ProjectAccess({ project, members, disabled, onSave }: {
  project: Project; members: TeamProjectDirectory['members']; disabled: boolean; onSave: (grant: Grant) => void;
}) {
  const t = teamProjectText[useUiLanguage()];
  const accessLabel = { none: t.noAccess, read: t.read, edit: t.edit };
  const actionLabel = { none: t.withdraw, read: t.allowRead, edit: t.allowEdit };
  const [memberId, setMemberId] = useState('');
  const [choice, setChoice] = useState<Access | null>(null);
  if (project.primary) return <p>{t.primaryHint}</p>;
  if (!members.length) return <p>{t.noMembers}</p>;
  const member = members.find(item => item.memberId === memberId);
  const permissions = new Map(project.access.map(item => [item.memberId, item.access]));
  const expectedAccess = permissions.get(memberId) ?? 'none';
  const access = choice ?? expectedAccess;
  const canSave = !disabled && member && access !== expectedAccess &&
    (access === 'none' || access === 'read' || (access === 'edit' && member.role !== 'viewer'));
  return <form onSubmit={event => {
    event.preventDefault();
    if (canSave) onSave({ memberId, access, expectedAccess });
  }}>
    <label>{t.member}
      <select value={memberId} disabled={disabled} onChange={event => {
        setMemberId(event.currentTarget.value); setChoice(null);
      }}>
        <option value="">{t.choosePerson}</option>
        {members.map(item => <option key={item.memberId} value={item.memberId}>
          {item.displayName} · {accessLabel[permissions.get(item.memberId) ?? 'none']}
        </option>)}
      </select>
    </label>
    {member && <>
      <label>{t.access}
        <select value={access} disabled={disabled} onChange={event => setChoice(event.currentTarget.value as Access)}>
          <option value="none">{t.noAccess}</option>
          <option value="read">{t.read}</option>
          {member.role !== 'viewer' && <option value="edit">{t.edit}</option>}
        </select>
      </label>
      <button className="secondary-button" type="submit" disabled={!canSave}>
        {access === expectedAccess ? t.modify : actionLabel[access]}
      </button>
    </>}
  </form>;
}

export function ManagedTeamProjects(props: Props) {
  const available = typeof window !== 'undefined' && typeof window.studio?.teamProjectDirectory === 'function' &&
    typeof window.studio.createManagedTeamProject === 'function' && typeof window.studio.changeManagedProjectAccess === 'function';
  const { capacity, failed } = useInvitationCapacity(props.workspaceId, available);
  if (capacity?.projectManagement !== true) return null;
  return <ProjectDirectory key={JSON.stringify([props.workspaceId, props.expectedMemberId])}
    {...props} offline={props.offline || Boolean(failed)} />;
}

function ProjectDirectory({ workspaceId, expectedMemberId, projectId, visible, offline, onChanged, expanded, onWorking,
  onSelect, onDirectory, activeProjects }: Props) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const scope = { workspaceId, expectedMemberId };
  const [open, setOpen] = useState(!!expanded);
  const [directory, setDirectory] = useState<TeamProjectDirectory | null>(null);
  const [localId, setLocalId] = useState(projectId);
  const selectedId = onSelect ? projectId : localId;
  const setSelectedId = onSelect ?? setLocalId;
  const [draft, setDraft] = useState('');
  const [retry, setRetry] = useState<{ requestId: string; name: string } | null>(null);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string } | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const live = useRef(false);
  const projectPicker = useRef<HTMLSelectElement>(null);
  const returnToPicker = useRef(false);
  const active = open && visible && !offline;
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useLayoutEffect(() => {
    if (!active || saving) return;
    let current = true;
    setDirectory(null); setReadFailed(false);
    void window.studio.teamProjectDirectory({ workspaceId, expectedMemberId }).then(data => {
      if (!current) return;
      if (data.workspaceId !== workspaceId || data.memberId !== expectedMemberId) throw Error('CLOUD_CONFLICT');
      setDirectory(data); onDirectory?.(data.projects);
    }).catch(() => { if (current) { setReadFailed(true); onDirectory?.([]); } });
    return () => { current = false; };
  }, [workspaceId, expectedMemberId, active, saving, reload, onDirectory]);

  useLayoutEffect(() => {
    if (!active || readFailed) returnToPicker.current = false;
    if (!directory || !returnToPicker.current) return;
    returnToPicker.current = false;
    if (document.activeElement === document.body) projectPicker.current?.focus();
  }, [directory, active, readFailed]);

  const selectable = (item: Project) => item.archived || !activeProjects || activeProjects.some(p => p.id === item.id);
  const selected = directory?.projects.find(item => item.id === selectedId && selectable(item));
  const names = choiceLabels(directory?.projects ?? []);
  const name = draft.trim();
  const valid = name.length > 0 && name.length <= 80 && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(draft);
  const repeat = retry?.name === name;
  const activeCount = directory?.projects.filter(project => !project.archived).length ?? 0;
  const activeFull = Boolean(directory && activeCount >= directory.limit);
  const directoryFull = Boolean(directory && directory.projects.length >= MAX_TEAM_DIRECTORY_PROJECTS);
  const full = activeFull || directoryFull;
  const archiving = directory?.archiving === true && typeof window.studio.changeManagedProjectArchive === 'function';
  const locked = !active || !directory || saving;
  const canCreate = !locked && valid && (!full || repeat);

  async function save(change?: Grant | 'archive') {
    if (writing.current || locked || (change ? !selected || selected.primary : !canCreate)) return;
    if (change === 'archive' && (!archiving || (selected?.archived && activeFull))) return;
    if (typeof change === 'object' && selected?.archived) return;
    writing.current = true;
    onWorking?.(true);
    setSaving(true); setFeedback(null);
    try {
      if (selected && change === 'archive') {
        returnToPicker.current = true;
        const archived = !selected.archived;
        const expectedRevision = selected.revision ?? 0;
        const updated = await window.studio.changeManagedProjectArchive({
          ...scope, projectId: selected.id, archived, expectedRevision,
        });
        if (!live.current) return;
        if (updated.projectId !== selected.id || updated.archived !== archived || updated.revision !== expectedRevision + 1)
          throw new Error('CLOUD_CONFLICT');
        if (archived) onDirectory?.(directory!.projects.map(item => item.id === selected.id ? { ...item, archived } : item));
        setFeedback({ text: archived ? t.archived : t.restored });
      } else if (selected && typeof change === 'object') {
        const updated = await window.studio.changeManagedProjectAccess({ ...scope, projectId: selected.id, ...change });
        if (!live.current) return;
        if (updated.projectId !== selected.id || updated.memberId !== change.memberId || updated.access !== change.access)
          throw new Error('CLOUD_CONFLICT');
        setFeedback({ text: change.access === 'none' ? t.revoked : t.accessUpdated });
      } else {
        const request = repeat && retry ? retry : { name, requestId: crypto.randomUUID() };
        setRetry(request);
        const created = await window.studio.createManagedTeamProject({ ...scope, ...request });
        if (!live.current) return;
        setRetry(null); setDraft(''); setSelectedId(created.id);
        setFeedback({ text: t.created });
      }
      onChanged();
    } catch (reason) {
      if (!live.current) return;
      const conflict = /CLOUD_CONFLICT/.test(String(reason));
      if (change === 'archive') {
        const text = selected?.archived
          ? t.restoreUnknown
          : conflict
            ? t.archiveBusy
            : t.archiveUnknown;
        setFeedback({ error: true, text });
        onChanged();
      } else setFeedback({ error: true, text: String(reason).includes('TEAM_MEMBER_GITHUB_')
        ? teamFailure(reason, language) : conflict
        ? t.changed
        : change ? t.accessUnknown
          : t.createUnknown });
    } finally {
      writing.current = false;
      onWorking?.(false);
      if (live.current) { setSaving(false); setReload(value => value + 1); }
    }
  }

  return <details className="managed-team-projects" hidden={!visible} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t.manage}</summary>
    {open && visible && <div>
      {offline ? <p role="status">{t.wait}</p>
        : readFailed ? <p role="alert">{t.unavailable} <button type="button" className="text-button"
          onClick={() => setReload(value => value + 1)}>{t.reload}</button></p>
        : !directory ? <p role="status">{t.loading}</p> : <>
          <div className="managed-projects-heading">
            <span>{directory.limit === 1 ? t.oneProject : `${activeCount} ${t.of} ${directory.limit} ${t.activeProjects}`}
              {directory.projects.length > activeCount && ` · ${directory.projects.length - activeCount} ${t.archivedCount}`}</span>
            <button type="button" className="icon-button" disabled={locked} aria-label={t.refresh}
              title={t.refresh} onClick={() => { setFeedback(null); setReload(value => value + 1); }}>
              <RefreshCw size={15} aria-hidden="true" />
            </button>
          </div>
          {full && !repeat ? <p>{directoryFull
            ? t.directoryFull : t.limit}</p> : <>
            <form onSubmit={event => { event.preventDefault(); void save(); }}>
              <label>{t.newProject}
                <input value={draft} maxLength={80} autoComplete="off" disabled={locked} readOnly={full}
                  onChange={event => setDraft(event.currentTarget.value)} />
              </label>
              <button type="submit" className="secondary-button" disabled={!canCreate}>
                {repeat ? t.repeat : t.create}
              </button>
            </form>
            <p>{draft && !valid ? t.invalidName : t.privateHint}</p>
          </>}
          <label>{t.project}
            <select ref={projectPicker} value={selected?.id ?? ''} disabled={locked} onChange={event => {
              setSelectedId(event.currentTarget.value); setFeedback(null);
            }}>
              {!selected && <option value="">{t.chooseProject}</option>}
              {directory.projects.filter(selectable).map(item => <option value={item.id} key={item.id}>
                {item.archived && t.archiveTag + ' '}{names.get(item.id)}{item.primary ? ' ' + t.primary : ''}
              </option>)}
            </select>
          </label>
          {selected && !selected.archived && <ProjectAccess key={selected.id} project={selected}
            members={directory.members.filter(item => item.memberId !== expectedMemberId)}
            disabled={locked} onSave={grant => void save(grant)} />}
          {archiving && selected && !selected.primary && <ProjectArchive key={'archive-' + selected.id} project={selected}
            full={activeFull} disabled={locked} onBegin={() => setFeedback(null)} onConfirm={() => void save('archive')} />}
        </>}
      {saving ? <p role="status">{t.saving}</p> : feedback &&
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </div>}
  </details>;
}
