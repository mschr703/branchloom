import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import type { Project, ProjectOrganization } from '../../shared/types';
import { russianCountForm, type LanguagePreference } from '../language';
import { projectSections } from '../project-organization';
import type { SharedProjectTarget } from '../use-team-projects';
import { sharedProjectChoices } from '../project-choice';
import type { ProjectProfileScope } from '../../shared/team-project-profile';
import { useProjectMarks, type ProjectScope } from '../project-marks';
import { ProjectMonogram } from './ProjectMonogram';
import { accountText } from './account-language';
import '../project-switcher.css';

interface Props {
  projects: Project[];
  projectId: string | null;
  organization: ProjectOrganization;
  compact?: boolean;
  language?: LanguagePreference;
  sharedProjects?: SharedProjectTarget[];
  activeShared?: SharedProjectTarget | null;
  /** The open project, with the own membership if it belongs to a team. */
  activeProfile?: ProjectScope;
  /** Memberships of teams hosted on this device, by workspace. */
  hostedMembers?: ReadonlyMap<string, string>;
  onNewProject?(): void;
  onSelectShared?(target: SharedProjectTarget): void;
  onRefreshShared?(): void;
  unavailableTeams?: number;
  loadingTeams?: boolean;
  onSelect(projectId: string): void;
  onOrganizationChange(value: ProjectOrganization): void;
  onError(message: string): void;
}

const switcherCopy = {
  de: {
    select: 'Projekt auswählen', none: 'Kein Projekt', search: 'Projekte suchen',
    count: (n: number) => `${n} ${n === 1 ? 'Projekt' : 'Projekte'}`,
    done: 'Fertig', organize: 'Organisieren', sort: 'Sortieren', newest: 'Neueste', newGroup: 'Neue Gruppe',
    createGroup: 'Gruppe erstellen', noMatches: 'Keine passenden Projekte.', noProjects: 'Noch keine Projekte.',
    ungrouped: 'Ohne Gruppe', groupName: 'Gruppenname', renameGroup: 'Gruppe umbenennen', removeGroup: 'Gruppe entfernen',
    placeProject: 'einer Gruppe zuordnen', archived: 'Archiv',
    selectProject: (name: string) => `${name} auswählen`, groupFor: (name: string) => `Gruppe für ${name}`,
    assign: (name: string) => `${name} einer Gruppe zuordnen`,
    rename: (name: string) => `${name} umbenennen`, remove: (name: string) => `${name} entfernen`,
    confirm: (name: string) => `Gruppe „${name}“ entfernen? Die Projekte bleiben erhalten und erscheinen ohne Gruppe.`,
    local: 'Auf diesem Gerät', projects: 'Teamprojekte', shared: 'Freigegeben', loading: 'Teamprojekte werden geladen…',
    unavailable: (n: number) => n === 1 ? 'Ein Team ist nicht verfügbar.' : `${n} Teams sind nicht verfügbar.`,
  },
  en: {
    select: 'Select project', none: 'No project', search: 'Search projects',
    count: (n: number) => `${n} ${n === 1 ? 'project' : 'projects'}`,
    done: 'Done', organize: 'Organize', sort: 'Sort', newest: 'Newest', newGroup: 'New group',
    createGroup: 'Create group', noMatches: 'No matching projects.', noProjects: 'No projects yet.',
    ungrouped: 'Ungrouped', groupName: 'Group name', renameGroup: 'Rename group', removeGroup: 'Remove group',
    placeProject: 'Assign to a group', archived: 'Archived',
    selectProject: (name: string) => `Select ${name}`, groupFor: (name: string) => `Group for ${name}`,
    assign: (name: string) => `Assign ${name} to a group`,
    rename: (name: string) => `Rename ${name}`, remove: (name: string) => `Remove ${name}`,
    confirm: (name: string) => `Remove group “${name}”? Its projects will remain under Ungrouped.`,
    local: 'On this device', projects: 'Team projects', shared: 'Shared', loading: 'Loading team projects…',
    unavailable: (n: number) => n === 1 ? 'One team is unavailable.' : `${n} teams are unavailable.`,
  },
  fr: {
    select: 'Choisir un projet', none: 'Aucun projet', search: 'Rechercher des projets',
    count: (n: number) => `${n} ${n > 1 ? 'projets' : 'projet'}`,
    done: 'Terminé', organize: 'Organiser', sort: 'Trier', newest: 'Plus récents', newGroup: 'Nouveau groupe',
    createGroup: 'Créer un groupe', noMatches: 'Aucun projet trouvé.', noProjects: 'Aucun projet pour le moment.',
    ungrouped: 'Sans groupe', groupName: 'Nom du groupe', renameGroup: 'Renommer le groupe', removeGroup: 'Supprimer le groupe',
    placeProject: 'Affecter à un groupe', archived: 'Archivé',
    selectProject: (name: string) => `Choisir ${name}`, groupFor: (name: string) => `Groupe de ${name}`,
    assign: (name: string) => `Affecter ${name} à un groupe`,
    rename: (name: string) => `Renommer ${name}`, remove: (name: string) => `Supprimer ${name}`,
    confirm: (name: string) => `Supprimer le groupe « ${name} » ? Ses projets resteront disponibles dans « Sans groupe ».`,
    local: 'Sur cet appareil', projects: 'Projets d’équipe', shared: 'Partagé', loading: 'Chargement des projets d’équipe…',
    unavailable: (n: number) => n === 1 ? 'Une équipe est indisponible.' : `${n} équipes sont indisponibles.`,
  },
  'zh-CN': {
    select: '选择项目', none: '无项目', search: '搜索项目',
    count: (n: number) => `${n} 个项目`,
    done: '完成', organize: '整理', sort: '排序', newest: '最新优先', newGroup: '新建分组',
    createGroup: '创建分组', noMatches: '没有匹配的项目。', noProjects: '暂无项目。',
    ungrouped: '未分组', groupName: '分组名称', renameGroup: '重命名分组', removeGroup: '删除分组',
    placeProject: '分配到分组', archived: '已归档',
    selectProject: (name: string) => `选择“${name}”`, groupFor: (name: string) => `“${name}”的分组`,
    assign: (name: string) => `将“${name}”分配到分组`,
    rename: (name: string) => `重命名“${name}”`, remove: (name: string) => `删除“${name}”`,
    confirm: (name: string) => `要删除分组“${name}”吗？其中的项目会保留并显示在“未分组”下。`,
    local: '此设备上的项目', projects: '团队项目', shared: '已共享', loading: '正在加载团队项目…',
    unavailable: (n: number) => `${n} 个团队不可用。`,
  },
  ru: {
    select: 'Выбрать проект', none: 'Нет проекта', search: 'Поиск проектов',
    count: (n: number) => `${n} ${russianCountForm(n, 'проект', 'проекта', 'проектов')}`,
    done: 'Готово', organize: 'Упорядочить', sort: 'Сортировка', newest: 'Сначала новые', newGroup: 'Новая группа',
    createGroup: 'Создать группу', noMatches: 'Подходящих проектов нет.', noProjects: 'Проектов пока нет.',
    ungrouped: 'Без группы', groupName: 'Название группы', renameGroup: 'Переименовать группу', removeGroup: 'Удалить группу',
    placeProject: 'Добавить в группу', archived: 'В архиве',
    selectProject: (name: string) => `Выбрать «${name}»`, groupFor: (name: string) => `Группа для «${name}»`,
    assign: (name: string) => `Добавить «${name}» в группу`,
    rename: (name: string) => `Переименовать «${name}»`, remove: (name: string) => `Удалить «${name}»`,
    confirm: (name: string) => `Удалить группу «${name}»? Проекты сохранятся в разделе «Без группы».`,
    local: 'На этом устройстве', projects: 'Проекты команд', shared: 'Общий доступ', loading: 'Загрузка проектов команд…',
    unavailable: (n: number) => `Недоступно команд — ${n}.`,
  },
};

function profileOf({ workspaceId, projectId, expectedMemberId }: SharedProjectTarget): ProjectProfileScope | undefined {
  return expectedMemberId ? { workspaceId, projectId, expectedMemberId } : undefined;
}

function sameProject(a: SharedProjectTarget, b: SharedProjectTarget | null) {
  return a.workspaceId === b?.workspaceId && a.projectId === b.projectId && a.expectedMemberId === b.expectedMemberId;
}

export function ProjectSwitcher({ projects, projectId, organization, compact = false, language = 'de',
  sharedProjects = [], activeShared = null, activeProfile, hostedMembers, onSelectShared, onRefreshShared, unavailableTeams = 0, loadingTeams = false,
  onNewProject, onSelect, onOrganizationChange, onError }: Props) {
  const copy = switcherCopy[language];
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
  const total = projects.length + sharedProjects.length;
  const ungrouped = sharedProjects.length && !organization.groups.length && !organizing ? copy.local : copy.ungrouped;
  const sharedRows = useMemo(() => {
    const { teams, names } = sharedProjectChoices(sharedProjects, copy.shared);
    return sharedProjects.map((item) => {
      const label = teams.get(item.workspaceId)!;
      return { item, name: names.get(item)!, label: item.archived ? label + ' · ' + copy.archived : label };
    });
  }, [sharedProjects, copy]);
  const activeRow = activeShared && sharedRows.find(({ item }) => sameProject(item, activeShared));
  const selectedName = activeRow?.name ?? activeShared?.projectName ?? projects.find((project) => project.id === localId)?.name;
  const activeTeam = activeShared ? activeRow?.label ?? activeShared.workspaceName ?? copy.shared : null;
  const search = query.trim().toLocaleLowerCase();
  const visibleShared = open ? sharedRows.filter(({ name, label }) =>
    `${name} ${label}`.toLocaleLowerCase().includes(search)) : [];
  const sections = projectSections(projects, organization, query);
  // Teams hosted on this device appear as ordinary projects. Their pictures come from the team.
  const [hosted, setHosted] = useState<ReadonlyMap<string, ProjectProfileScope> | null>(null);
  useEffect(() => {
    if (!open) return;
    if (!hostedMembers?.size) { setHosted(new Map()); return; }
    let live = true;
    void window.studio.localTeamDirectory?.().then(teams => {
      if (!live) return;
      setHosted(new Map(teams.flatMap(({ workspaceId, projects: rows }) => {
        const expectedMemberId = hostedMembers.get(workspaceId);
        return expectedMemberId ? rows.map(({ id }) => [id, { workspaceId, projectId: id, expectedMemberId }] as const) : [];
      })));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [open, hostedMembers]);
  const localProfile = (id: string): ProjectScope | undefined => hosted ? hosted.get(id) ?? { projectId: id } : undefined;
  const mark = useProjectMarks(activeProfile, open ? [...visibleShared.map(({ item }) => profileOf(item)),
    ...sections.flatMap(section => section.projects.map(({ id }) => localProfile(id)))].filter(scope => scope !== undefined) : []);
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
    if (!window.confirm(copy.confirm(name))) return;
    await update(() => window.studio.deleteProjectGroup(groupId));
  }

  return <>
    <button ref={triggerRef} type="button" className={`project-switcher-trigger${compact ? ' is-compact' : ''}`}
      aria-label={`${copy.select}: ${selectedName ?? copy.none}${activeTeam ? ` · ${activeTeam}` : ''}`}
      aria-expanded={open} aria-haspopup="dialog" onClick={toggle}>
      <ProjectMonogram name={selectedName} mark={mark(activeProfile)} />
      <span className="project-switcher-name">{selectedName ?? copy.select}
        {activeTeam && <small className="project-switcher-team">{activeTeam}</small>}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={panelRef} className="project-switcher-panel" role="dialog" aria-label={copy.select} style={{ left: position.left, top: position.top }}>
      <label className="project-switcher-search"><Search size={16} aria-hidden="true" /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy.search} aria-label={copy.search} /></label>
      <div className="project-switcher-toolbar">
        <span>{copy.count(total)}</span>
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
            {organizing && section.group && editingGroup !== section.group.id && <div className="project-switcher-heading-actions"><button type="button" title={copy.renameGroup} aria-label={copy.rename(section.group.name)} onClick={() => { setEditingGroup(section.group!.id); setEditName(section.group!.name); }}><Pencil size={14} /></button><button type="button" title={copy.removeGroup} aria-label={copy.remove(section.group.name)} onClick={() => void removeGroup(section.group!.id, section.group!.name)}><Trash2 size={14} /></button></div>}
          </div>
          {section.projects.map((project) => <div className="project-switcher-project" key={project.id} data-project-id={project.id}>
            <button type="button" className={project.id === localId ? 'is-active' : ''} onClick={() => { onSelect(project.id); close(true); }} title={project.path} aria-label={copy.selectProject(project.name)} aria-current={project.id === localId ? 'true' : undefined}><ProjectMonogram name={project.name} mark={mark(localProfile(project.id))} /><span>{project.name}</span>{project.id === localId && <Check size={15} aria-hidden="true" />}</button>
            {organizing && <button type="button" className="project-switcher-place-trigger" title={copy.placeProject} aria-label={copy.assign(project.name)} aria-expanded={placement === project.id} onClick={() => setPlacement((value) => value === project.id ? null : project.id)}><Folder size={15} /></button>}
            {organizing && placement === project.id && <div className="project-switcher-place" aria-label={copy.groupFor(project.name)}><button type="button" onClick={() => { void update(() => window.studio.assignProjectGroup({ projectId: project.id, groupId: null })); setPlacement(null); }}>{copy.ungrouped}</button>{organization.groups.map((group) => <button key={group.id} type="button" onClick={() => { void update(() => window.studio.assignProjectGroup({ projectId: project.id, groupId: group.id })); setPlacement(null); }}>{group.name}</button>)}</div>}
          </div>)}
        </section>)}
        {visibleShared.length > 0 && <section aria-label={copy.projects}>
          <div className="project-switcher-heading"><span>{copy.projects}</span></div>
          {visibleShared.map(({ item, name, label }) => {
            const current = sameProject(item, activeShared);
            const title = `${name} · ${label}`;
            return <div className="project-switcher-project" key={`${item.workspaceId}/${item.projectId}`}
              data-project-id={item.projectId} data-workspace-id={item.workspaceId}>
              <button type="button" className={current ? 'is-active' : ''} aria-current={current ? 'true' : undefined}
                title={title} aria-label={copy.selectProject(title)}
                disabled={!onSelectShared} onClick={() => { onSelectShared?.(item); close(true); }}>
                <ProjectMonogram name={item.projectName} mark={mark(profileOf(item))} />
                <span>{name}<small className="project-switcher-team">{label}</small></span>
                {current && <Check size={15} aria-hidden="true" />}
              </button>
            </div>;
          })}
        </section>}
        {loadingTeams && <p className="project-switcher-status" role="status">{copy.loading}</p>}
        {unavailableTeams > 0 && <p className="project-switcher-status" role="status">{copy.unavailable(unavailableTeams)}</p>}
      </div>
      {onNewProject && <button type="button" className="project-switcher-new" aria-haspopup="dialog"
        onClick={() => { close(); triggerRef.current?.focus(); onNewProject(); }}>
        <Plus size={16} aria-hidden />{accountText(language)('newPlan')}
      </button>}
    </div>, document.body)}
  </>;
}
