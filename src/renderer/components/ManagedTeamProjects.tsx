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
};

const accessLabel = { none: 'Kein Zugriff', read: 'Nur lesen', edit: 'Bearbeiten' };
const actionLabel = { none: 'Zugriff entziehen', read: 'Zum Lesen freigeben', edit: 'Bearbeitung erlauben' };

function ProjectArchive({ project, disabled, full, onBegin, onConfirm }: {
  project: Project; disabled: boolean; full: boolean; onBegin: () => void; onConfirm: () => void;
}) {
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
      <strong>„{project.name}“ {project.archived ? 'wiederherstellen' : 'archivieren'}?</strong>{' '}
      {project.archived
        ? 'Die bisherigen Zugriffsrechte gelten wieder. Verfallene Einladungen bleiben ungültig.'
        : 'Wer Zugriff hat, kann das Projekt nur noch lesen. Offene Projekteinladungen verfallen dauerhaft.'}
    </p> : project.archived && <p id={description}>
      Das Projekt ist schreibgeschützt.{blocked && ' Zum Wiederherstellen muss ein Projektplatz frei sein.'}
    </p>}
    <div>
      <button ref={toggle} type="button" className="text-button" disabled={disabled || blocked}
        aria-expanded={confirming} aria-describedby={confirming || project.archived ? description : undefined}
        onClick={() => { if (!confirming) onBegin(); setConfirming(!confirming); }}>
        {confirming ? 'Abbrechen' : project.archived ? 'Wiederherstellen' : 'Archivieren'}
      </button>
      {confirming && <button type="button" className="secondary-button" disabled={disabled || blocked}
        aria-describedby={description} onClick={onConfirm}>
        {project.archived ? 'Projekt wiederherstellen' : 'Projekt archivieren'}
      </button>}
    </div>
  </div>;
}

function ProjectAccess({ project, members, disabled, onSave }: {
  project: Project; members: TeamProjectDirectory['members']; disabled: boolean; onSave: (grant: Grant) => void;
}) {
  const [memberId, setMemberId] = useState('');
  const [choice, setChoice] = useState<Access | null>(null);
  if (project.primary) return <p>Der Zugriff auf das Hauptprojekt lässt sich hier nicht ändern.</p>;
  if (!members.length) return <p>Noch keine weiteren Teammitglieder.</p>;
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
    <label>Mitglied
      <select value={memberId} disabled={disabled} onChange={event => {
        setMemberId(event.currentTarget.value); setChoice(null);
      }}>
        <option value="">Person wählen</option>
        {members.map(item => <option key={item.memberId} value={item.memberId}>
          {item.displayName} · {accessLabel[permissions.get(item.memberId) ?? 'none']}
        </option>)}
      </select>
    </label>
    {member && <>
      <label>Projektzugriff
        <select value={access} disabled={disabled} onChange={event => setChoice(event.currentTarget.value as Access)}>
          <option value="none">Kein Zugriff</option>
          <option value="read">Nur lesen</option>
          {member.role !== 'viewer' && <option value="edit">Bearbeiten</option>}
        </select>
      </label>
      <button className="secondary-button" type="submit" disabled={!canSave}>
        {access === expectedAccess ? 'Zugriff ändern' : actionLabel[access]}
      </button>
    </>}
  </form>;
}

export function ManagedTeamProjects(props: Props) {
  const available = typeof window.studio.teamProjectDirectory === 'function' &&
    typeof window.studio.createManagedTeamProject === 'function' && typeof window.studio.changeManagedProjectAccess === 'function';
  const { capacity, failed } = useInvitationCapacity(props.workspaceId, available);
  if (capacity?.projectManagement !== true) return null;
  return <ProjectDirectory key={JSON.stringify([props.workspaceId, props.expectedMemberId])}
    {...props} offline={props.offline || Boolean(failed)} />;
}

function ProjectDirectory({ workspaceId, expectedMemberId, projectId, visible, offline, onChanged }: Props) {
  const scope = { workspaceId, expectedMemberId };
  const [open, setOpen] = useState(false);
  const [directory, setDirectory] = useState<TeamProjectDirectory | null>(null);
  const [selectedId, setSelectedId] = useState(projectId);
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
      if (data.workspaceId !== workspaceId || data.memberId !== expectedMemberId) { setReadFailed(true); return; }
      setDirectory(data);
    }).catch(() => { if (current) setReadFailed(true); });
    return () => { current = false; };
  }, [workspaceId, expectedMemberId, active, saving, reload]);

  useLayoutEffect(() => {
    if (!active || readFailed) returnToPicker.current = false;
    if (!directory || !returnToPicker.current) return;
    returnToPicker.current = false;
    if (document.activeElement === document.body) projectPicker.current?.focus();
  }, [directory, active, readFailed]);

  const selected = directory?.projects.find(item => item.id === selectedId);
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
        setFeedback({ text: archived ? 'Projekt archiviert.' : 'Projekt wiederhergestellt.' });
      } else if (selected && typeof change === 'object') {
        const updated = await window.studio.changeManagedProjectAccess({ ...scope, projectId: selected.id, ...change });
        if (!live.current) return;
        if (updated.projectId !== selected.id || updated.memberId !== change.memberId || updated.access !== change.access)
          throw new Error('CLOUD_CONFLICT');
        setFeedback({ text: change.access === 'none' ? 'Projektzugriff entzogen.' : 'Projektzugriff aktualisiert.' });
      } else {
        const request = repeat && retry ? retry : { name, requestId: crypto.randomUUID() };
        setRetry(request);
        const created = await window.studio.createManagedTeamProject({ ...scope, ...request });
        if (!live.current) return;
        setRetry(null); setDraft(''); setSelectedId(created.id);
        setFeedback({ text: 'Projekt angelegt. Du kannst es im Projektmenü öffnen.' });
      }
      onChanged();
    } catch (reason) {
      if (!live.current) return;
      const conflict = /CLOUD_CONFLICT/.test(String(reason));
      if (change === 'archive') {
        const text = selected?.archived
          ? 'Wiederherstellung nicht bestätigt. Prüfe den Projektstatus und ob ein Projektplatz frei ist.'
          : conflict
            ? 'Archivierung nicht bestätigt. Prüfe den Projektstand und ob ein Agentenauftrag läuft oder reserviert ist.'
            : 'Archivierung nicht bestätigt. Prüfe den aktuellen Projektstatus.';
        setFeedback({ error: true, text });
        onChanged();
      } else setFeedback({ error: true, text: conflict
        ? 'Der Stand hat sich geändert. Prüfe die aktualisierte Projektliste und die Rechte.'
        : change ? 'Änderung nicht bestätigt. Prüfe den aktuellen Zugriff.'
          : 'Anlage nicht bestätigt. Wiederhole die Anfrage mit demselben Namen.' });
    } finally {
      writing.current = false;
      if (live.current) { setSaving(false); setReload(value => value + 1); }
    }
  }

  return <details className="managed-team-projects" hidden={!visible} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Teamprojekte verwalten</summary>
    {open && visible && <div>
      {offline ? <p role="status">Bitte warte, bis die Verbindung wiederhergestellt ist.</p>
        : readFailed ? <p role="alert">Projektliste nicht verfügbar. <button type="button" className="text-button"
          onClick={() => setReload(value => value + 1)}>Erneut laden</button></p>
        : !directory ? <p role="status">Projektliste wird geladen …</p> : <>
          <div className="managed-projects-heading">
            <span>{directory.limit === 1 ? '1 Projekt aktiv' : `${activeCount} von ${directory.limit} Projekten aktiv`}
              {directory.projects.length > activeCount && ` · ${directory.projects.length - activeCount} archiviert`}</span>
            <button type="button" className="icon-button" disabled={locked} aria-label="Projektliste aktualisieren"
              title="Projektliste aktualisieren" onClick={() => { setFeedback(null); setReload(value => value + 1); }}>
              <RefreshCw size={15} aria-hidden="true" />
            </button>
          </div>
          {full && !repeat ? <p>{directoryFull
            ? 'Das Projektverzeichnis ist einschließlich Archiv voll.' : 'Das Projektlimit ist erreicht.'}</p> : <>
            <form onSubmit={event => { event.preventDefault(); void save(); }}>
              <label>Neues Projekt
                <input value={draft} maxLength={80} autoComplete="off" disabled={locked} readOnly={full}
                  onChange={event => setDraft(event.currentTarget.value)} />
              </label>
              <button type="submit" className="secondary-button" disabled={!canCreate}>
                {repeat ? 'Anfrage wiederholen' : 'Projekt anlegen'}
              </button>
            </form>
            <p>{draft && !valid ? 'Verwende einen Namen ohne Steuerzeichen.' : 'Neue Projekte sind zunächst nur für dich sichtbar.'}</p>
          </>}
          <label>Projekt
            <select ref={projectPicker} value={selected?.id ?? ''} disabled={locked} onChange={event => {
              setSelectedId(event.currentTarget.value); setFeedback(null);
            }}>
              {!selected && <option value="">Projekt wählen</option>}
              {directory.projects.map(item => <option value={item.id} key={item.id}>
                {item.archived && 'Archiv · '}{item.name}{item.primary ? ' (Hauptprojekt)' : ''}
              </option>)}
            </select>
          </label>
          {selected && !selected.archived && <ProjectAccess key={selected.id} project={selected}
            members={directory.members.filter(item => item.memberId !== expectedMemberId)}
            disabled={locked} onSave={grant => void save(grant)} />}
          {archiving && selected && !selected.primary && <ProjectArchive key={'archive-' + selected.id} project={selected}
            full={activeFull} disabled={locked} onBegin={() => setFeedback(null)} onConfirm={() => void save('archive')} />}
        </>}
      {saving ? <p role="status">Wird gespeichert …</p> : feedback &&
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </div>}
  </details>;
}
