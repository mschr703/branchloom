import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, Pencil, Plus, Search, Trash2, UsersRound } from 'lucide-react';
import type { Project, ProjectOrganization } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { projectSections } from '../project-organization';
import type { SharedProjectTarget } from '../use-team-projects';
import '../project-switcher.css';

interface Props {
  projects: Project[];
  projectId: string | null;
  organization: ProjectOrganization;
  compact?: boolean;
  language?: LanguagePreference;
  sharedProjects?: SharedProjectTarget[];
  activeShared?: SharedProjectTarget | null;
  onSelectShared?(target: SharedProjectTarget): void;
  onRefreshShared?(): void;
  unavailableTeams?: number;
  loadingTeams?: boolean;
  onSelect(projectId: string): void;
  onOrganizationChange(value: ProjectOrganization): void;
  onError(message: string): void;
}

const switcherCopy = {
  de: { select: 'Projekt auswählen', none: 'Kein Projekt', search: 'Projekte suchen', project: 'Projekt', projects: 'Projekte', done: 'Fertig', organize: 'Organisieren', sort: 'Sortieren', newest: 'Neueste', newGroup: 'Neue Gruppe', createGroup: 'Gruppe erstellen', noMatches: 'Keine passenden Projekte.', noProjects: 'Noch keine Projekte.', ungrouped: 'Ohne Gruppe', groupName: 'Gruppenname', renameGroup: 'Gruppe umbenennen', removeGroup: 'Gruppe entfernen', selectProject: 'auswählen', placeProject: 'einer Gruppe zuordnen' },
  en: { select: 'Select project', none: 'No project', search: 'Search projects', project: 'project', projects: 'projects', done: 'Done', organize: 'Organize', sort: 'Sort', newest: 'Newest', newGroup: 'New group', createGroup: 'Create group', noMatches: 'No matching projects.', noProjects: 'No projects yet.', ungrouped: 'Ungrouped', groupName: 'Group name', renameGroup: 'Rename group', removeGroup: 'Remove group', selectProject: 'select', placeProject: 'assign to a group' },
} as const;

const teamCopy = {
  de: { local: 'Auf diesem Gerät', projects: 'Teamprojekte', shared: 'Freigegeben', loading: 'Teamprojekte werden geladen…',
    unavailable: (n: number) => n === 1 ? 'Ein Team ist nicht verfügbar.' : `${n} Teams sind nicht verfügbar.` },
  en: { local: 'On this device', projects: 'Team projects', shared: 'Shared', loading: 'Loading team projects…',
    unavailable: (n: number) => n === 1 ? 'One team is unavailable.' : `${n} teams are unavailable.` },
};

function sameProject(a: SharedProjectTarget, b: SharedProjectTarget | null) {
  return a.workspaceId === b?.workspaceId && a.projectId === b.projectId;
}

export function ProjectSwitcher({ projects, projectId, organization, compact = false, language = 'de',
  sharedProjects = [], activeShared = null, onSelectShared, onRefreshShared, unavailableTeams = 0, loadingTeams = false,
  onSelect, onOrganizationChange, onError }: Props) {
  const copy = switcherCopy[language];
  const teams = teamCopy[language];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [organizing, setOrganizing] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [placement, setPlacement] = useState<string | null>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const localId = activeShared ? null : projectId;
  const selectedName = activeShared?.projectName ?? projects.find((project) => project.id === localId)?.name;
  const total = projects.length + sharedProjects.length;
  const ungrouped = sharedProjects.length && !organization.groups.length && !organizing ? teams.local : copy.ungrouped;
  const sharedRows = useMemo(() => {
    const labels = new Map<string, number>();
    const key = (item: SharedProjectTarget) => JSON.stringify([item.projectName, item.workspaceName]);
    for (const item of sharedProjects) labels.set(key(item), (labels.get(key(item)) ?? 0) + 1);
    return sharedProjects.map((item) => {
      const team = item.workspaceName || teams.shared;
      const label = (labels.get(key(item)) ?? 0) > 1 ? `${team} · ${item.workspaceId.slice(0, 6)}` : team;
      return { item, label: item.archived ? label + (language === 'de' ? ' · Archiv' : ' · Archived') : label };
    });
  }, [sharedProjects, teams, language]);
  const activeTeam = activeShared ? sharedRows.find(({ item }) => sameProject(item, activeShared))?.label
    ?? activeShared.workspaceName ?? teams.shared : null;
  const search = query.trim().toLocaleLowerCase();
  const visibleShared = open ? sharedRows.filter(({ item, label }) =>
    `${item.projectName} ${label}`.toLocaleLowerCase().includes(search)) : [];
  const sections = projectSections(projects, organization, query);
  const visibleSections = organizing && !query.trim()
    ? [...organization.groups.map((group) => sections.find((section) => section.group?.id === group.id) ?? { group, projects: [] }), ...sections.filter((section) => section.group === null)]
    : sections;

  function close(restoreFocus = false) {
    setOpen(false);
    setOrganizing(false);
    setEditingGroup(null);
    setPlacement(null);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function toggle() {
    if (open) { close(true); return; }
    onRefreshShared?.();
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setPosition({ left: Math.min(rect.left, Math.max(8, window.innerWidth - 360)), top: rect.bottom + 6 });
    setQuery('');
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); close(true); }
    }
    function onPointer(event: PointerEvent) {
      if (panelRef.current?.contains(event.target as Node) || triggerRef.current?.contains(event.target as Node)) return;
      close();
    }
    function onResize() { close(); }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  async function update(action: () => Promise<ProjectOrganization>): Promise<boolean> {
    try { onOrganizationChange(await action()); onError(''); return true; }
    catch (reason) { onError(reason instanceof Error ? reason.message : String(reason)); return false; }
  }

  async function addGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupName.trim()) return;
    if (await update(() => window.studio.createProjectGroup(groupName))) setGroupName('');
  }

  async function renameGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingGroup || !editName.trim()) return;
    if (await update(() => window.studio.renameProjectGroup({ groupId: editingGroup, name: editName }))) setEditingGroup(null);
  }

  async function removeGroup(groupId: string, name: string) {
    if (!window.confirm(language === 'en' ? `Remove group “${name}”? Its projects will remain under Ungrouped.` : `Gruppe „${name}“ entfernen? Die Projekte bleiben erhalten und erscheinen ohne Gruppe.`)) return;
    await update(() => window.studio.deleteProjectGroup(groupId));
  }

  return <>
    <button ref={triggerRef} type="button" className={`project-switcher-trigger${compact ? ' is-compact' : ''}`}
      aria-label={`${copy.select}: ${selectedName ?? copy.none}${activeTeam ? ` · ${activeTeam}` : ''}`}
      aria-expanded={open} aria-haspopup="dialog" onClick={toggle}>
      <span className="project-monogram" aria-hidden="true">{activeShared ? <UsersRound size={15} />
        : selectedName?.trim().charAt(0).toLocaleUpperCase() || '·'}</span>
      <span className="project-switcher-name">{selectedName ?? copy.select}
        {activeTeam && <small className="project-switcher-team">{activeTeam}</small>}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={panelRef} className="project-switcher-panel" role="dialog" aria-label={copy.select} style={{ left: position.left, top: position.top }}>
      <label className="project-switcher-search"><Search size={16} aria-hidden="true" /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy.search} aria-label={copy.search} /></label>
      <div className="project-switcher-toolbar">
        <span>{total} {total === 1 ? copy.project : copy.projects}</span>
        {projects.length > 0 && <button type="button" onClick={() => setOrganizing((value) => !value)} aria-expanded={organizing}>{organizing ? copy.done : copy.organize}</button>}
      </div>
      {organizing && <div className="project-switcher-organize">
        <div className="project-switcher-sort"><span>{copy.sort}</span><button type="button" className={organization.sort === 'name' ? 'is-selected' : ''} onClick={() => void update(() => window.studio.setProjectSort('name'))}>A–Z</button><button type="button" className={organization.sort === 'newest' ? 'is-selected' : ''} onClick={() => void update(() => window.studio.setProjectSort('newest'))}>{copy.newest}</button></div>
        <form onSubmit={(event) => void addGroup(event)}><input value={groupName} onChange={(event) => setGroupName(event.target.value)} maxLength={60} aria-label={copy.newGroup} placeholder={copy.newGroup} /><button type="submit" disabled={!groupName.trim()} aria-label={copy.createGroup}><Plus size={17} /></button></form>
      </div>}
      <div className="project-switcher-list">
        {!visibleSections.length && !visibleShared.length && !loadingTeams && (total > 0 || !unavailableTeams) &&
          <p className="project-switcher-empty">{total ? copy.noMatches : copy.noProjects}</p>}
        {visibleSections.map((section) => <section key={section.group?.id ?? 'ungrouped'} aria-label={section.group?.name ?? ungrouped}>
          <div className="project-switcher-heading">
            {editingGroup === section.group?.id && section.group ? <form onSubmit={(event) => void renameGroup(event)}><input autoFocus aria-label={copy.groupName} value={editName} maxLength={60} onChange={(event) => setEditName(event.target.value)} /><button type="submit" aria-label={copy.renameGroup}><Check size={15} /></button></form> : <span>{section.group?.name ?? ungrouped}</span>}
            {organizing && section.group && editingGroup !== section.group.id && <div className="project-switcher-heading-actions"><button type="button" title={copy.renameGroup} aria-label={language === 'en' ? `Rename ${section.group.name}` : `${section.group.name} umbenennen`} onClick={() => { setEditingGroup(section.group!.id); setEditName(section.group!.name); }}><Pencil size={14} /></button><button type="button" title={copy.removeGroup} aria-label={language === 'en' ? `Remove ${section.group.name}` : `${section.group.name} entfernen`} onClick={() => void removeGroup(section.group!.id, section.group!.name)}><Trash2 size={14} /></button></div>}
          </div>
          {section.projects.map((project) => <div className="project-switcher-project" key={project.id} data-project-id={project.id}>
            <button type="button" className={project.id === localId ? 'is-active' : ''} onClick={() => { onSelect(project.id); close(true); }} title={project.path} aria-label={language === 'en' ? `Select ${project.name}` : `${project.name} auswählen`} aria-current={project.id === localId ? 'true' : undefined}><span className="project-monogram" aria-hidden="true">{project.name.trim().charAt(0).toLocaleUpperCase() || '·'}</span><span>{project.name}</span>{project.id === localId && <Check size={15} aria-hidden="true" />}</button>
            {organizing && <button type="button" className="project-switcher-place-trigger" title={copy.placeProject} aria-label={language === 'en' ? `Assign ${project.name} to a group` : `${project.name} einer Gruppe zuordnen`} aria-expanded={placement === project.id} onClick={() => setPlacement((value) => value === project.id ? null : project.id)}><Folder size={15} /></button>}
            {organizing && placement === project.id && <div className="project-switcher-place" aria-label={language === 'en' ? `Group for ${project.name}` : `Gruppe für ${project.name}`}><button type="button" onClick={() => { void update(() => window.studio.assignProjectGroup({ projectId: project.id, groupId: null })); setPlacement(null); }}>{copy.ungrouped}</button>{organization.groups.map((group) => <button key={group.id} type="button" onClick={() => { void update(() => window.studio.assignProjectGroup({ projectId: project.id, groupId: group.id })); setPlacement(null); }}>{group.name}</button>)}</div>}
          </div>)}
        </section>)}
        {visibleShared.length > 0 && <section aria-label={teams.projects}>
          <div className="project-switcher-heading"><span>{teams.projects}</span></div>
          {visibleShared.map(({ item, label }) => {
            const current = sameProject(item, activeShared);
            const title = `${item.projectName} · ${label}`;
            return <div className="project-switcher-project" key={`${item.workspaceId}/${item.projectId}`}
              data-project-id={item.projectId} data-workspace-id={item.workspaceId}>
              <button type="button" className={current ? 'is-active' : ''} aria-current={current ? 'true' : undefined}
                title={title} aria-label={language === 'en' ? `Select ${title}` : `${title} auswählen`}
                disabled={!onSelectShared} onClick={() => { onSelectShared?.(item); close(true); }}>
                <span className="project-monogram" aria-hidden="true"><UsersRound size={15} /></span>
                <span>{item.projectName}<small className="project-switcher-team">{label}</small></span>
                {current && <Check size={15} aria-hidden="true" />}
              </button>
            </div>;
          })}
        </section>}
        {loadingTeams && <p className="project-switcher-status" role="status">{teams.loading}</p>}
        {unavailableTeams > 0 && <p className="project-switcher-status" role="status">{teams.unavailable(unavailableTeams)}</p>}
      </div>
    </div>, document.body)}
  </>;
}
