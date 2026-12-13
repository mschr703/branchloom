import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Download, MessageCircle, Moon, MoreHorizontal, Pause, Play, Plus, RefreshCw, Search, Settings2, Sun, Upload } from 'lucide-react';
import type { Project, ProjectOrganization, ProjectPackagePreview, ProjectSnapshot, Session } from '../shared/types';
import type { IdeaReply } from '../shared/ideas';
import { BoardView } from './components/BoardView';
import type { TaskDraftState } from './components/TaskDraftAssistant';
import { IdeasView } from './components/IdeasView';
import { AgentView } from './components/AgentView';
import { ProjectSettingsView, type SettingsSection } from './components/ProjectSettingsView';
import { TeamPresenceReporter } from './components/TeamPresenceReporter';
import { RemoteTeamBoardView } from './components/RemoteTeamBoardView';
import { ProjectCalendarView } from './components/ProjectCalendarView';
import { CommandTerminalView } from './components/CommandTerminalView';
import { MilestonesView } from './components/MilestonesView';
import { SearchPalette } from './components/SearchPalette';
import { ActivityView } from './components/ActivityView';
import { DecisionInbox } from './components/DecisionInbox';
import { ChangelogView } from './components/ChangelogView';
import { ProjectPackageDialog } from './components/ProjectPackageDialog';
import { ProjectFolderField } from './components/ProjectFolderField';
import { BranchloomMark } from './components/BranchloomMark';
import { sessionMemoryDraft } from './activity-transcript';
import { viewForSearchKind, type ProjectSearchResult, type SearchKind } from './project-search';
import { currentTheme, persistTheme, themeColorScheme, type ThemePreference } from './theme';
import { currentLanguage, languageText, persistLanguage, type LanguageKey, type LanguagePreference } from './language';
import { decisionNavigationStatus, useDecisionInboxIndicator } from './decision-navigation';
import type { ProjectConflictRadarResult } from '../shared/conflict-radar';
import type { GlobalInboxItem } from '../shared/global-inbox';
import type { TeamPresenceMember } from '../shared/team-presence';
import { ProjectConflictBanner } from './components/ProjectConflictBanner';
import { ProjectSwitcher } from './components/ProjectSwitcher';
import { NotificationCenter } from './components/NotificationCenter';
import { ProjectChatHost } from './components/ProjectChatHost';
import { NavigationPresenceBadge, navigationPresenceLabel, projectNavigationStatus, viewName, WorkspaceNavigation, views, type View } from './components/WorkspaceNavigation';
import { startConflictRadarRefresh } from './conflict-radar-schedule';
import { savePreparedChatCanvasNode } from './project-chat-canvas';
import './theme.css';
import './brand.css';
import './project-chat-dock.css';
import './first-run.css';
import './signals.css';

const WhiteboardView = lazy(() => import('./components/ProjectWhiteboardView').then((module) => ({ default: module.ProjectWhiteboardView })));
const TeamWorkspaceView = lazy(() => import('./components/TeamWorkspaceView').then((module) => ({ default: module.TeamWorkspaceView })));
const TeamProjectChatPane = lazy(() => import('./components/TeamProjectChatPane').then((module) => ({ default: module.TeamProjectChatPane })));
const WorkflowView = lazy(() => import('./components/WorkflowView').then((module) => ({ default: module.WorkflowView })));
const MemoryView = lazy(() => import('./components/MemoryView').then((module) => ({ default: module.MemoryView })));
const ProjectChat = lazy(() => import('./components/ProjectChat').then((module) => ({ default: module.ProjectChat })));
const BrowserView = lazy(() => import('./components/BrowserView').then((module) => ({ default: module.BrowserView })));
const DesignInspectionView = lazy(() => import('./components/DesignInspectionView').then((module) => ({ default: module.DesignInspectionView })));

type NavigationTarget = { kind: SearchKind; id: string; token: number; reviewCommentId?: string; qaReportId?: string };

export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectOrganization, setProjectOrganization] = useState<ProjectOrganization>({ groups: [], assignments: {}, sort: 'name' });
  const [projectId, setProjectId] = useState<string | null>(null);
  const [taskDraftReturn, setTaskDraftReturn] = useState<{ projectId: string; draft: TaskDraftState } | null>(null);
  const [remoteBoard, setRemoteBoard] = useState<{ workspaceId: string; projectId: string; projectName: string;
    focusCardId?: string; focusToken?: number } | null>(null);
  const activeRemoteBoard = useRef(remoteBoard);
  activeRemoteBoard.current = remoteBoard;
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [navigationPresence, setNavigationPresence] = useState<{ projectId: string; members: TeamPresenceMember[] } | null>(null);
  const snapshotRequest = useRef(0);
  const [view, setCurrentView] = useState<View>('board');
  const currentView = useRef(view);
  currentView.current = view;
  const ideasLeaveGuard = useRef<(() => boolean) | null>(null);
  const whiteboardLeaveGuard = useRef<(() => boolean) | null>(null);
  const registerIdeaLeaveGuard = useCallback((guard: () => boolean) => {
    ideasLeaveGuard.current = guard;
    return () => { if (ideasLeaveGuard.current === guard) ideasLeaveGuard.current = null; };
  }, []);
  const registerWhiteboardLeaveGuard = useCallback((guard: () => boolean) => {
    whiteboardLeaveGuard.current = guard;
    return () => { if (whiteboardLeaveGuard.current === guard) whiteboardLeaveGuard.current = null; };
  }, []);
  const canLeaveCurrentView = useCallback(() => {
    if (currentView.current === 'ideas') return !ideasLeaveGuard.current || ideasLeaveGuard.current();
    if (currentView.current === 'whiteboard') return !whiteboardLeaveGuard.current || whiteboardLeaveGuard.current();
    return true;
  }, []);
  const setView = useCallback((destination: View): boolean => {
    if (destination !== currentView.current && !canLeaveCurrentView()) return false;
    currentView.current = destination;
    setCurrentView(destination);
    return true;
  }, [canLeaveCurrentView]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('app');
  const [chatDockOpen, setChatDockOpen] = useState(false);
  const [chatScope, setChatScope] = useState<'private' | 'team'>('private');
  const [whiteboardOpenNodeId, setWhiteboardOpenNodeId] = useState<string | null>(null);
  const [ideaOpenId, setIdeaOpenId] = useState<string | null>(null);
  const [ideaPlacementDraft, setIdeaPlacementDraft] = useState<{ projectId: string; ideaId: string;
    placement: NonNullable<IdeaReply['suggestedPlacement']> } | null>(null);
  const [teamFocusRequest, setTeamFocusRequest] = useState<{ workspaceId: string; projectId: string; requestId: string } | null>(null);
  const [teamFocusDiscussion, setTeamFocusDiscussion] = useState<{ workspaceId: string; projectId: string;
    topicCardId: string | null; runId?: string; token: number } | null>(null);
  const [teamCalendarFocus, setTeamCalendarFocus] = useState<{ workspaceId: string; projectId: string;
    eventId?: string; startsAt?: string; token: number } | null>(null);
  const [teamWhiteboardFocus, setTeamWhiteboardFocus] = useState<{ workspaceId: string; projectId: string;
    nodeId: string; token: number } | null>(null);
  const [activeTeamProjectId, setActiveTeamProjectId] = useState<string | null>(null);
  useEffect(() => { if (view !== 'team') setTeamFocusDiscussion(null); }, [view]);
  useEffect(() => { if (view !== 'team') setTeamCalendarFocus(null); }, [view]);
  useEffect(() => { if (view !== 'team') setTeamWhiteboardFocus(null); }, [view]);
  const activeProjectId = useRef(projectId);
  activeProjectId.current = projectId;
  useEffect(() => {
    if (taskDraftReturn && (taskDraftReturn.projectId !== projectId || (view !== 'agents' && view !== 'board'))) setTaskDraftReturn(null);
  }, [projectId, taskDraftReturn, view]);
  const navigationProjectId = projectId ?? remoteBoard?.projectId ?? (view === 'team' ? activeTeamProjectId : null);
  const navigationWorkspaceId = remoteBoard?.workspaceId ?? null;
  const teamSelectsOwnProject = view === 'team';
  useEffect(() => {
    let active = true;
    let pending = false;
    let identity: { workspaceId: string; memberId: string } | null = null;
    setNavigationPresence(null);
    if (!navigationProjectId || teamSelectsOwnProject) return;
    const refreshPresence = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        if (!identity) {
          if (navigationWorkspaceId) {
            const joined = await window.studio.teamWorkspace(navigationWorkspaceId);
            identity = { workspaceId: navigationWorkspaceId, memberId: joined.member.id };
          } else {
            const hosted = await window.studio.hostedTeamProject(navigationProjectId);
            const owner = hosted?.members.find((member) => member.role === 'owner' && !member.revokedAt);
            if (!hosted || !owner) { if (active) setNavigationPresence(null); return; }
            identity = { workspaceId: hosted.workspaceId, memberId: owner.id };
          }
        }
        const members = await window.studio.teamProjectPresence({ workspaceId: identity.workspaceId, projectId: navigationProjectId });
        if (active) {
          const others = members.filter((member) => member.memberId !== identity!.memberId);
          setNavigationPresence((current) => current?.projectId === navigationProjectId &&
            current.members.length === others.length && others.every((member, index) =>
              member.memberId === current.members[index]?.memberId && member.displayName === current.members[index]?.displayName &&
              member.view === current.members[index]?.view && member.cardId === current.members[index]?.cardId)
            ? current : { projectId: navigationProjectId, members: others });
        }
      } catch {
        identity = null;
        if (active) setNavigationPresence(null);
      } finally { pending = false; }
    };
    const onVisibility = () => { if (document.hidden) setNavigationPresence(null); else void refreshPresence(); };
    void refreshPresence();
    const timer = setInterval(() => { void refreshPresence(); }, 4_000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [navigationProjectId, navigationWorkspaceId, teamSelectsOwnProject]);
  useEffect(() => { setWhiteboardOpenNodeId(null); }, [projectId]);
  const [designCardId, setDesignCardId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [creatingProject, setCreatingProject] = useState(false);
  const projectMenuRef = useRef<HTMLDetailsElement>(null);
  const [newProject, setNewProject] = useState({ name: '', path: '' });
  const [importPreview, setImportPreview] = useState<ProjectPackagePreview | null>(null);
  const [importTarget, setImportTarget] = useState({ name: '', path: '' });
  const [notice, setNotice] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [navigationTarget, setNavigationTarget] = useState<NavigationTarget | null>(null);
  const [openPlan, setOpenPlan] = useState<{ id: string; token: number } | null>(null);
  const [pendingGlobalItem, setPendingGlobalItem] = useState<GlobalInboxItem | null>(null);
  const decisionIndicator = useDecisionInboxIndicator(projectId);
  const [queueNavigationToken, setQueueNavigationToken] = useState(0);
  const [queueCommand, setQueueCommand] = useState<{ text: string; token: number } | null>(null);
  const [theme, setTheme] = useState<ThemePreference>(currentTheme);
  const [language, setLanguage] = useState<LanguagePreference>(currentLanguage);
  const [projectRadar, setProjectRadar] = useState<ProjectConflictRadarResult | null>(null);
  const [projectRadarBusy, setProjectRadarBusy] = useState(false);
  const radarGeneration = useRef(0);
  const radarInFlight = useRef(false);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const viewAreaRef = useRef<HTMLDivElement>(null);
  const focusBeforeSearch = useRef<HTMLElement | null>(null);

  function openSettings(section: SettingsSection = 'app') {
    if (setView('settings')) setSettingsSection(section);
  }

  const openTeamCalendar = useCallback((workspaceId: string) => {
    if (!projectId) return;
    setTeamCalendarFocus((current) => ({ workspaceId, projectId, token: (current?.token ?? 0) + 1 }));
    setView('team');
  }, [projectId]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = themeColorScheme(theme);
    document.documentElement.dataset.palette = theme;
    document.documentElement.style.colorScheme = themeColorScheme(theme);
    persistTheme(theme);
  }, [theme]);

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    persistLanguage(language);
  }, [language]);

  useLayoutEffect(() => {
    if (viewAreaRef.current) viewAreaRef.current.scrollTop = 0;
  }, [view, projectId]);

  useEffect(() => {
    if (view !== 'workflows' || queueNavigationToken === 0) return;
    document.querySelector('[aria-label="Automatische Warteschlange"]')?.scrollIntoView({ block: 'center' });
    setQueueNavigationToken(0);
  }, [view, queueNavigationToken]);

  const loadProjects = useCallback(async () => {
    if (!window.studio) throw new Error('Die Desktop-Verbindung ist nicht verfügbar. Bitte Branchloom als App starten.');
    const [items, organization] = await Promise.all([window.studio.projects(), window.studio.projectOrganization()]);
    setProjects(items);
    setProjectOrganization(organization);
    setProjectId((previous) => activeRemoteBoard.current ? null : previous && items.some((item) => item.id === previous) ? previous : items[0]?.id ?? null);
  }, []);

  const refresh = useCallback(async () => {
    if (!projectId || !window.studio) return;
    const request = ++snapshotRequest.current;
    const data = await window.studio.snapshot(projectId);
    if (request === snapshotRequest.current && activeProjectId.current === projectId) setSnapshot(data);
  }, [projectId]);

  const checkProjectRadar = useCallback(async () => {
    if (!projectId || radarInFlight.current) return;
    const generation = radarGeneration.current;
    radarInFlight.current = true;
    setProjectRadarBusy(true);
    try {
      const result = await window.studio.reviewProjectConflicts(projectId);
      if (generation === radarGeneration.current) setProjectRadar(result);
    } catch (reason) {
      if (generation === radarGeneration.current) setProjectRadar({ projectId, checkedAt: new Date().toISOString(), state: 'unknown', runningCount: null,
        pairCount: 0, pairs: [], issues: [], reason: messageOf(reason) });
    } finally {
      if (generation === radarGeneration.current) { radarInFlight.current = false; setProjectRadarBusy(false); }
    }
  }, [projectId]);

  useEffect(() => {
    radarGeneration.current += 1;
    radarInFlight.current = false;
    setProjectRadar(null);
    setProjectRadarBusy(false);
    if (!projectId) return;
    const stop = startConflictRadarRefresh(true, () => { void checkProjectRadar(); });
    return () => { radarGeneration.current += 1; radarInFlight.current = false; stop(); };
  }, [projectId, checkProjectRadar]);

  const runningSessionKey = snapshot?.project.id === projectId
    ? snapshot.sessions.filter((session) => session.state === 'running').map((session) => session.id).sort().join(':') : '';
  useEffect(() => {
    if (snapshot?.project.id === projectId) void checkProjectRadar();
  }, [projectId, runningSessionKey, checkProjectRadar]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadProjects().catch((reason: unknown) => {
      if (active) setError(messageOf(reason));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadProjects]);

  useEffect(() => {
    const request = ++snapshotRequest.current;
    setSnapshot(null);
    setSearchOpen(false);
    setNavigationTarget(null);
    setOpenPlan(null);
    if (!projectId) return;
    let active = true;
    window.studio.snapshot(projectId).then((data) => {
      if (active && request === snapshotRequest.current && activeProjectId.current === projectId) setSnapshot(data);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [projectId]);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (document.querySelector('[aria-modal="true"]')) return;
        event.preventDefault();
        if (snapshot?.project.id === projectId && !creatingProject) openSearch();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [snapshot, projectId, creatingProject]);

  useEffect(() => window.studio.onBrowserSearchShortcut(() => {
    if (snapshot?.project.id === projectId && !creatingProject) {
      focusBeforeSearch.current = searchButtonRef.current;
      setSearchOpen(true);
    }
  }), [snapshot?.project.id, projectId, creatingProject]);

  function openSearch() {
    if (!searchOpen) focusBeforeSearch.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    const previous = focusBeforeSearch.current;
    requestAnimationFrame(() => (previous?.isConnected ? previous : searchButtonRef.current)?.focus());
  }

  function navigateToEntity(kind: SearchKind, id: string): boolean {
    if (!setView(viewForSearchKind(kind))) return false;
    setNavigationTarget((old) => ({ kind, id, token: (old?.token ?? 0) + 1 }));
    return true;
  }

  function navigateToDiffComment(cardId: string, commentId: string) {
    if (!setView('board')) return;
    setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1, reviewCommentId: commentId }));
  }

  function navigateToQaReport(cardId: string, reportId: string) {
    if (!setView('board')) return;
    setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1, qaReportId: reportId }));
  }

  function navigateToResult(result: ProjectSearchResult) {
    if (navigateToEntity(result.kind, result.id)) closeSearch();
  }

  function navigateToQueue() {
    if (!setView('workflows')) return;
    setNavigationTarget(null);
    setQueueNavigationToken((value) => value + 1);
  }

  function openGlobalItem(item: GlobalInboxItem) {
    if (!projects.some((project) => project.id === item.projectId)) {
      setError('Das Projekt dieses Inbox-Eintrags ist nicht mehr vorhanden.');
      return;
    }
    if (projectId !== item.projectId && !canLeaveCurrentView()) return;
    setPendingGlobalItem(item);
    if (projectId !== item.projectId) setProjectId(item.projectId);
  }

  useEffect(() => {
    if (!pendingGlobalItem || snapshot?.project.id !== pendingGlobalItem.projectId || projectId !== pendingGlobalItem.projectId) return;
    const item = pendingGlobalItem;
    setPendingGlobalItem(null);
    if (item.kind === 'queue') navigateToQueue();
    else if (item.kind === 'workflow') navigateToEntity('workflow', item.sourceId);
    else if (item.kind === 'session') void openSessionFromMemory(item.sourceId);
    else if (item.kind === 'plan') { setOpenPlan((old) => ({ id: item.sourceId, token: (old?.token ?? 0) + 1 })); setView('workflows'); }
    else if (item.kind === 'diff') navigateToDiffComment(item.sourceId, item.id.slice(5));
    else if (item.kind === 'guest') navigateToEntity('card', item.sourceId);
    else navigateToQaReport(item.sourceId, item.id.slice(3));
  }, [pendingGlobalItem, projectId, snapshot?.project.id]);

  async function saveSessionAsNote(session: Session) {
    if (!snapshot || session.projectId !== snapshot.project.id || session.state === 'running') return;
    const existing = snapshot.notes.find((note) => note.tags.includes('agentenlauf') && note.body.includes(`Sitzung: ${session.id}\n`));
    if (existing) { navigateToEntity('note', existing.id); return; }
    const cardTitle = snapshot.cards.find((card) => card.id === session.cardId)?.title ?? 'Entfernte Karte';
    const agentName = snapshot.agents.find((agent) => agent.id === session.agentId)?.name ?? 'Entfernter Agent';
    const saved = await mutate(() => window.studio.saveNote({ projectId: snapshot.project.id, ...sessionMemoryDraft(session, cardTitle, agentName) }));
    if (saved) navigateToEntity('note', saved.id);
  }

  async function openSessionFromMemory(sessionId: string) {
    if (!snapshot) return;
    try {
      setError('');
      const found = await window.studio.sessionForProject({ projectId: snapshot.project.id, sessionId });
      setSnapshot((old) => old && old.project.id === found.projectId && !old.sessions.some((item) => item.id === found.id)
        ? { ...old, sessions: [found, ...old.sessions] } : old);
      navigateToEntity('session', sessionId);
    } catch {
      setError('Der Quellverlauf ist in diesem Projekt nicht mehr vorhanden.');
    }
  }

  async function acknowledgeInterruptedSession(sessionId: string) {
    if (!snapshot || !window.confirm('Hast du den gespeicherten Verlauf und die betroffenen Projektdateien geprüft? Das Quittieren startet keinen Agenten und löst einen pausierten Workflow nicht auf.')) return;
    await mutate(() => window.studio.acknowledgeInterruptedSession({ projectId: snapshot.project.id, sessionId }));
  }

  useEffect(() => {
    if (!projectId || !window.studio) return;
    const unsubscribe = window.studio.onSessionEvent((event) => {
      if (event.type === 'output') {
        setSnapshot((old) => old ? {
          ...old,
          sessions: old.sessions.map((session) => session.id === event.sessionId
            ? { ...session, output: (session.output + event.data).slice(-100_000) } : session),
        } : old);
      } else {
        void refresh().catch((reason: unknown) => setError(messageOf(reason)));
      }
    });
    const timer = window.setInterval(() => { void refresh().catch(() => undefined); }, 15_000);
    return () => { unsubscribe(); window.clearInterval(timer); };
  }, [projectId, refresh]);

  async function mutate<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      setError('');
      const result = await action();
      await refresh();
      return result;
    } catch (reason) {
      // A rejected action may still have persisted a paused workflow or a
      // partial diagnostic state. Show that state without hiding the error.
      try { await refresh(); } catch { /* Keep the original action error. */ }
      setError(messageOf(reason));
      return null;
    }
  }

  async function createProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canLeaveCurrentView()) return;
    const created = await mutate(() => window.studio.createProject(newProject));
    if (!created) return;
    await loadProjects();
    setProjectId(created.id);
    setCreatingProject(false);
    setNewProject({ name: '', path: '' });
  }

  async function exportProjectPackage() {
    if (!projectId) return;
    try {
      setError('');
      const result = await window.studio.exportProjectPackage(projectId);
      if (result) setNotice(`Projektpaket gespeichert: ${result.file}`);
    } catch (reason) { setError(messageOf(reason)); }
  }

  async function previewProjectPackage() {
    try {
      setError('');
      const preview = await window.studio.previewProjectPackage();
      if (!preview) return;
      setImportPreview(preview);
      setImportTarget({ name: `${preview.name} (Import)`, path: '' });
    } catch (reason) { setError(messageOf(reason)); }
  }

  async function importProjectPackage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importPreview) return;
    if (!canLeaveCurrentView()) return;
    const created = await mutate(() => window.studio.importProjectPackage({ fingerprint: importPreview.fingerprint, ...importTarget }));
    if (!created) return;
    await loadProjects();
    setProjectId(created.id);
    setImportPreview(null);
    setNotice(`Projekt „${created.name}“ wurde importiert. Agenten und Warteschlange bleiben ausgeschaltet.`);
  }

  const activeView = views.find((item) => item.id === view)!;
  const ui = (key: LanguageKey) => languageText(language, key);
  const decisionStatus = decisionNavigationStatus(snapshot, projectId, decisionIndicator);
  const currentProjectName = projectId ? projects.find((project) => project.id === projectId)?.name ?? ui('project') : null;
  // Team can display a different project selected inside TeamWorkspaceView.
  const teammates = view !== 'team' && navigationPresence?.projectId === navigationProjectId ? navigationPresence.members : [];

  return <div className="app-shell">
    <TeamPresenceReporter projectId={view === 'team' ? null : projectId ?? remoteBoard?.projectId ?? null}
      workspaceId={remoteBoard?.workspaceId ?? null} view={view} />
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><BranchloomMark /></span><strong>Branchloom</strong></div>
      {projects.length ? <div className="sidebar-projects">
        <span className="side-section-title">{ui('project')}</span>
        {remoteBoard ? <div className="sidebar-shared-project" title={remoteBoard.projectName}>Gemeinsam · {remoteBoard.projectName}</div> : null}
        <ProjectSwitcher projects={projects} projectId={projectId} organization={projectOrganization} language={language} onSelect={(id) => { if (!canLeaveCurrentView()) return; setPendingGlobalItem(null); setRemoteBoard(null); setProjectId(id); }} onOrganizationChange={setProjectOrganization} onError={setError} />
        <details className="project-actions" ref={projectMenuRef}><summary><MoreHorizontal size={17} aria-hidden="true" /> {ui('projectActions')}</summary><div className="project-actions-menu">
          <button type="button" onClick={() => { if (projectMenuRef.current) projectMenuRef.current.open = false; setCreatingProject(true); }}><Plus size={15} aria-hidden="true" /> {ui('addFolder')}</button>
          <button type="button" onClick={() => { if (projectMenuRef.current) projectMenuRef.current.open = false; void previewProjectPackage(); }}><Upload size={15} aria-hidden="true" /> {ui('importPackage')}</button>
          <button type="button" disabled={!projectId} onClick={() => { if (projectMenuRef.current) projectMenuRef.current.open = false; void exportProjectPackage(); }}><Download size={15} aria-hidden="true" /> {ui('exportProject')}</button>
        </div></details>
      </div> : null}
      {/* The source Electron smoke still drives this non-interactive selector while its UI scripts migrate. */}
      <select id="project-select" hidden aria-hidden="true" tabIndex={-1} value={projectId ?? ''} onChange={(event) => { if (!canLeaveCurrentView()) return; setPendingGlobalItem(null); setProjectId(event.target.value || null); }}>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      {projectId ? <WorkspaceNavigation activeView={view} language={language} decisionCount={decisionStatus?.count ?? null} decisionHasMore={decisionStatus?.hasMore} onView={setView} onOpenCard={(id) => navigateToEntity('card', id)} status={projectNavigationStatus(snapshot, projectId)} teammates={teammates} /> : remoteBoard ? <nav className="side-nav" aria-label="Gemeinsames Projekt">
        {(['board', 'team'] as const).map((destination) => {
          const name = destination === 'board' ? 'Board' : 'Team';
          const viewers = navigationPresenceLabel(teammates, destination, language);
          return <button key={destination} className={view === destination ? 'nav-item active' : 'nav-item'} type="button"
            aria-current={view === destination ? 'page' : undefined} aria-label={viewers ? `${name} · ${viewers}` : name}
            title={viewers ? `${name} · ${viewers}` : name} onClick={() => setView(destination)}>
            <span className="nav-label">{name}</span><NavigationPresenceBadge teammates={teammates} view={destination} />
          </button>;
        })}</nav> : <button type="button" className="nav-item" onClick={() => setView('team')}>{ui('openTeam')}</button>}
    </aside>

    <main className="main-area">
      <header className={projectId || remoteBoard ? view === 'board' ? 'topbar topbar-board' : 'topbar topbar-context' : 'topbar'}>
        <div className="topbar-title"><h1>{remoteBoard && view === 'board' ? <><span>{remoteBoard.projectName}</span><span className="topbar-breadcrumb-divider" aria-hidden="true">/</span>Board</> : projectId && view === 'board' ? <><span>{ui('projects')}</span><span className="topbar-breadcrumb-divider" aria-hidden="true">/</span>Board</> : projectId ? <><span>{ui('projects')}</span><span className="topbar-breadcrumb-divider" aria-hidden="true">/</span><span className="topbar-project-name">{currentProjectName}</span></> : view === 'team' ? 'Team' : view === 'settings' ? ui('settings') : ui('start')}</h1></div>
        <div className="topbar-actions">
          {projectId ? <><div className={searchOpen ? 'topbar-search-slot is-open' : 'topbar-search-slot'}><button ref={searchButtonRef} className="search-trigger" type="button" title={`${ui('searchProject')} (Strg+K)`} aria-label={ui('searchProject')} aria-expanded={searchOpen} disabled={!snapshot || snapshot.project.id !== projectId} onClick={openSearch}><Search size={16} /><span>{ui('searchPlaceholder')}</span><kbd>Strg K</kbd></button>{searchOpen && snapshot?.project.id === projectId ? <SearchPalette snapshot={snapshot} onClose={closeSearch} onNavigate={navigateToResult} /> : null}</div>{view !== 'board' ? <button className="project-pause-button" type="button" aria-label={snapshot?.runPause.state === 'paused' ? ui('resumeProject') : snapshot?.runPause.state === 'requested' ? ui('pauseRequested') : ui('pauseProject')} disabled={!snapshot || snapshot.project.id !== projectId || snapshot.runPause.state === 'requested'} onClick={() => snapshot && void mutate(() => window.studio.setProjectRunPause({ projectId: snapshot.project.id, paused: snapshot.runPause.state === 'active' }))}>{snapshot?.runPause.state === 'paused' ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}<span>{snapshot?.runPause.state === 'paused' ? ui('resumeProject') : snapshot?.runPause.state === 'requested' ? ui('pauseRequested') : ui('pauseProject')}</span></button> : null}<button className="icon-button" type="button" title={ui('projectConversation')} aria-label={ui('projectConversation')} aria-expanded={view === 'chat' || chatDockOpen} disabled={!snapshot || snapshot.project.id !== projectId} onClick={() => { if (view === 'chat') { setView('board'); setChatDockOpen(true); } else setChatDockOpen((open) => !open); }}><MessageCircle size={17} aria-hidden="true" /></button></> : null}
          <NotificationCenter language={language} activeProjectId={navigationProjectId} onOpenItem={openGlobalItem}
            onOpenInbox={() => setView('decisions')} onOpenTeamDiscussion={(target) => {
              if (!setView('team')) return;
              setTeamFocusDiscussion((current) => ({ ...target, token: (current?.token ?? 0) + 1 }));
            }} onOpenTeamCalendar={(target) => {
              if (!setView('team')) return;
              setTeamCalendarFocus((current) => ({ ...target, token: (current?.token ?? 0) + 1 }));
            }} onOpenTeamCard={(target) => {
              if (!setView('board')) return;
              setProjectId(null);
              setRemoteBoard((current) => ({ workspaceId: target.workspaceId, projectId: target.projectId,
                projectName: target.projectName, focusCardId: target.cardId,
                focusToken: (current?.focusToken ?? 0) + 1 }));
            }} />
          <button className="icon-button" type="button" title={ui('settings')} aria-label={ui('settings')} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => openSettings()}><Settings2 size={17} aria-hidden="true" /></button>
          <button className="icon-button theme-toggle" type="button" title={ui(themeColorScheme(theme) === 'dark' ? 'lightMode' : 'darkMode')} aria-label={ui(themeColorScheme(theme) === 'dark' ? 'lightMode' : 'darkMode')} onClick={() => setTheme((previous) => themeColorScheme(previous) === 'dark' ? 'light' : 'dark')}>{themeColorScheme(theme) === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}</button>
          {projectId ? <button className="icon-button" type="button" title={ui('refresh')} aria-label={ui('refresh')} onClick={() => void refresh()}><RefreshCw size={17} /></button> : null}
        </div>
      </header>
      {projectId ? <div className="mobile-workspace">
        <ProjectSwitcher compact projects={projects} projectId={projectId} organization={projectOrganization} language={language} onSelect={(id) => { if (!canLeaveCurrentView()) return; setPendingGlobalItem(null); setRemoteBoard(null); setProjectId(id); }} onOrganizationChange={setProjectOrganization} onError={setError} />
        <button className="icon-button" type="button" onClick={() => setCreatingProject(true)} aria-label={ui('addFolder')} title={ui('addFolder')}><Plus size={18} /></button>
        <button className="icon-button" type="button" onClick={() => void previewProjectPackage()} aria-label={ui('importPackage')} title={ui('importPackage')}><Upload size={18} /></button>
        <button className="icon-button" type="button" disabled={!projectId} onClick={() => void exportProjectPackage()} aria-label={ui('exportProject')} title={ui('exportProject')}><Download size={18} /></button>
      </div> : null}

      {snapshot?.project.id === projectId && snapshot.runPause.state !== 'active' ? <div className="project-pause-status" role="status">
        <strong>{snapshot.runPause.state === 'requested' ? 'Anhalten angefordert' : 'Projekt angehalten'}</strong>
        {snapshot.runPause.state === 'requested' ? <details><summary>{snapshot.runPause.running.length} laufende {snapshot.runPause.running.length === 1 ? 'Arbeit' : 'Arbeiten'} beenden sich noch</summary><ul>{snapshot.runPause.running.map((item) => <li key={`${item.kind}:${item.id}`}><button type="button" onClick={() => navigateToEntity('card', item.cardId)}>{item.kind === 'agent' ? 'Agent' : item.kind === 'team-agent' ? 'Mitglieder-Agent' : item.kind === 'integration-test' ? 'Integrationstest' : 'Integration'} · {item.title}</button></li>)}</ul></details> : <span>Queue und Workflows bleiben pausiert. Fortsetzen startet keinen Lauf automatisch.</span>}
      </div> : null}

      {projectRadar?.projectId === projectId ? <ProjectConflictBanner result={projectRadar} busy={projectRadarBusy}
        onRefresh={() => void checkProjectRadar()} onOpenCard={(id) => navigateToEntity('card', id)} /> : null}
      {error ? <div className="error-banner" role="alert"><span>{error}</span><button type="button" onClick={() => setError('')} aria-label="Fehler schließen">×</button></div> : null}
      {notice ? <div className="package-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Hinweis schließen">×</button></div> : null}
      {loading ? <div className="content-message">{ui('loadingProjects')}</div> : view === 'team' ? <div className="view-area" ref={viewAreaRef}><Suspense fallback={<div className="content-message" role="status">{language === 'en' ? 'Team workspace is loading…' : 'Team-Arbeitsbereich wird geladen…'}</div>}><TeamWorkspaceView projectId={projectId ?? undefined} focusPlanRequest={teamFocusRequest} focusDiscussion={teamFocusDiscussion} focusCalendar={teamCalendarFocus} focusWhiteboard={teamWhiteboardFocus} onSelectedProject={setActiveTeamProjectId} chatOverlayProjectId={chatDockOpen && chatScope === 'team' ? projectId : null} onOpenBoard={(target) => { setProjectId(null); setRemoteBoard(target); setView('board'); }} /></Suspense></div> : remoteBoard && view === 'board' ? <div className="view-area" ref={viewAreaRef}><RemoteTeamBoardView {...remoteBoard} onTeam={(nodeId) => { if (nodeId) setTeamWhiteboardFocus((current) => ({ workspaceId: remoteBoard.workspaceId, projectId: remoteBoard.projectId, nodeId, token: (current?.token ?? 0) + 1 })); setView('team'); }} /></div> : view === 'browser' ? <div className="view-area" ref={viewAreaRef}><Suspense fallback={<div className="content-message" role="status">Browser wird geladen…</div>}><BrowserView active={!creatingProject && !searchOpen} snapshot={snapshot?.project.id === projectId ? snapshot : null} onOpenCard={async (id) => { await refresh(); navigateToEntity('card', id); }} onOpenSettings={snapshot?.project.id === projectId ? () => openSettings('browser') : undefined} /></Suspense></div> : !projectId && view === 'settings' ? <div className="view-area" ref={viewAreaRef}><div className="first-run-settings-back"><button className="secondary-button" type="button" onClick={() => setView('board')}>{ui('backToStart')}</button></div><ProjectSettingsView language={language} onLanguageChange={setLanguage} theme={theme} onThemeChange={setTheme} /></div> : !projectId ? <div className="empty-intro"><h2>{ui('firstRunTitle')}</h2><p>{ui('firstRunText')}</p><button className="primary-button" type="button" onClick={() => setCreatingProject(true)}><Plus size={17} /> {ui('chooseFolder')}</button><p className="first-run-detail">{ui('firstRunDetail')}</p><button className="first-run-import" type="button" onClick={() => void previewProjectPackage()}>{ui('firstRunImport')}</button></div> : !snapshot || snapshot.project.id !== projectId ? <div className="content-message">{ui('loadingWorkspace')}</div> : <div className="view-area" ref={viewAreaRef}>
        <Suspense fallback={<div className="content-message" role="status">{viewName(activeView.id, language)} {language === 'en' ? 'is loading…' : 'wird geladen…'}</div>}>
        {view === 'board' ? <BoardView key={snapshot.project.id} snapshot={snapshot} mutate={mutate} openCard={navigationTarget?.kind === 'card' ? navigationTarget : null} decisionCount={decisionStatus?.count ?? null} decisionHasMore={decisionStatus?.hasMore} onNavigate={setView} onOpenIdea={(id) => { setIdeaOpenId(id); setView('ideas'); }} onOpenWhiteboard={(nodeId) => { setWhiteboardOpenNodeId(nodeId); setView('whiteboard'); }} onOpenDesign={(cardId) => { setDesignCardId(cardId); setView('design'); }} onOpenBrowser={() => setView('browser')} onOpenQaReport={navigateToQaReport} language={language} resumeTaskDraft={taskDraftReturn?.projectId === snapshot.project.id ? taskDraftReturn.draft : null} onResumeTaskDraftConsumed={() => setTaskDraftReturn(null)} onTaskDraftOpenAgents={(draft) => { setTaskDraftReturn({ projectId: snapshot.project.id, draft }); setView('agents'); }}
          teamPresence={navigationPresence?.projectId === projectId ? navigationPresence.members : []}
          onOpenTeamCard={navigationPresence?.projectId === projectId ? (cardId) => {
            void window.studio.hostedTeamProject(projectId).then((hosted) => {
              if (!hosted || hosted.projectId !== projectId) { setNotice('Für dieses Projekt ist kein Teamgespräch verfügbar.'); return; }
              setTeamFocusDiscussion((current) => ({ workspaceId: hosted.workspaceId, projectId, topicCardId: cardId, token: (current?.token ?? 0) + 1 }));
              setView('team');
            }).catch(() => setNotice('Teamgespräch konnte nicht geöffnet werden.'));
          } : undefined} /> : null}
        {view === 'calendar' ? <ProjectCalendarView snapshot={snapshot} onOpenCard={(id) => navigateToEntity('card', id)}
          onOpenTeamCalendar={openTeamCalendar} /> : null}
        {view === 'ideas' ? <IdeasView key={snapshot.project.id} snapshot={snapshot} mutate={mutate} onOpenCard={(id) => navigateToEntity('card', id)} onOpenAgents={() => setView('agents')} onOpenWhiteboard={(nodeId) => {
          // IdeasView already checks unsaved text before this explicit action. Placement finishes while its save is still busy.
          setWhiteboardOpenNodeId(nodeId); currentView.current = 'whiteboard'; setCurrentView('whiteboard');
        }} openIdeaId={ideaOpenId} openPlacement={ideaPlacementDraft?.projectId === snapshot.project.id && ideaPlacementDraft.ideaId === ideaOpenId ? ideaPlacementDraft.placement : null} onIdeaOpened={() => { setIdeaOpenId(null); setIdeaPlacementDraft(null); }} onNavigate={setView} registerLeaveGuard={registerIdeaLeaveGuard} language={language} /> : null}
        {view === 'activity' ? <ActivityView snapshot={snapshot} openSession={navigationTarget?.kind === 'session' ? navigationTarget : null} onSessionClosed={() => setNavigationTarget((old) => old?.kind === 'session' ? null : old)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenWorkflow={(id) => navigateToEntity('workflow', id)} onSaveSessionAsNote={saveSessionAsNote} /> : null}
        {view === 'changelog' ? <ChangelogView key={snapshot.project.id} projectId={snapshot.project.id} cardTitles={snapshot.cards}
          onOpenCard={(id) => navigateToEntity('card', id)} onOpenQaReport={navigateToQaReport} onOpenSession={(id) => void openSessionFromMemory(id)} /> : null}
        {view === 'workflows' ? <WorkflowView snapshot={snapshot} mutate={mutate} openWorkflow={navigationTarget?.kind === 'workflow' ? navigationTarget : null} openPlan={openPlan} queueCommand={queueCommand} onQueueCommandHandled={() => setQueueCommand(null)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenSession={(id) => void openSessionFromMemory(id)} onNavigate={setView} language={language} /> : null}
        {view === 'decisions' ? <DecisionInbox snapshot={snapshot} onOpenWorkflow={(id) => navigateToEntity('workflow', id)} onOpenQueue={navigateToQueue} onOpenSession={(id) => void openSessionFromMemory(id)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenDiffComment={navigateToDiffComment} onOpenQaReport={navigateToQaReport} onOpenPlan={(id) => { setOpenPlan((old) => ({ id, token: (old?.token ?? 0) + 1 })); setView('workflows'); }} onAcknowledgeSession={(id) => void acknowledgeInterruptedSession(id)} onOpenGlobalItem={openGlobalItem} onOpenTeamPlanRequest={(target) => { setTeamFocusRequest(target); setView('team'); }} /> : null}
        {view === 'whiteboard' ? <WhiteboardView snapshot={snapshot} mutate={mutate} openNodeId={whiteboardOpenNodeId} onOpenCard={(id) => navigateToEntity('card', id)} onOpenIdea={(id) => { if (setView('ideas')) setIdeaOpenId(id); }} registerLeaveGuard={registerWhiteboardLeaveGuard} /> : null}
        {view === 'memory' ? <MemoryView snapshot={snapshot} mutate={mutate} openNote={navigationTarget?.kind === 'note' ? navigationTarget : null} onOpenSession={(id) => void openSessionFromMemory(id)} onOpenCard={(id) => navigateToEntity('card', id)} /> : null}
        {view === 'milestones' ? <MilestonesView key={snapshot.project.id} projectId={snapshot.project.id} /> : null}
        {view === 'agents' ? <>{taskDraftReturn?.projectId === snapshot.project.id ? <div className="first-run-settings-back"><button className="secondary-button" type="button" onClick={() => setView('board')}>Zur Aufgabenklärung zurück</button></div> : null}<AgentView snapshot={snapshot} mutate={mutate} onOpenBrowserSettings={() => openSettings('browser')} /></> : null}
        {view === 'settings' ? <ProjectSettingsView project={snapshot.project} language={language} onLanguageChange={setLanguage} initialSection={settingsSection} onOpenAgents={() => setView('agents')} theme={theme} onThemeChange={setTheme} /> : null}
        {view === 'terminal' ? <CommandTerminalView key={snapshot.project.id} projectId={snapshot.project.id} projectPath={snapshot.project.path} columns={snapshot.columns} onOpenCard={async (card) => { await refresh(); navigateToEntity('card', card.id); }} /> : null}
        {view === 'design' ? <DesignInspectionView key={snapshot.project.id} projectId={snapshot.project.id} active={!creatingProject && !searchOpen} cards={snapshot.cards} startCardId={designCardId} columns={snapshot.columns} queueState={snapshot.queue.state} onOpenCard={async (id) => { await refresh(); navigateToEntity('card', id); }} onCreated={refresh} /> : null}
        </Suspense>
      </div>}
      {snapshot?.project.id === projectId ? <ProjectChatHost page={view === 'chat'} open={chatDockOpen} onClose={() => setChatDockOpen(false)}>
        <nav className="project-chat-scope" aria-label="Projektgespräch Bereich"><button type="button" aria-current={chatScope === 'private' ? 'page' : undefined} onClick={() => setChatScope('private')}>Privat</button><button type="button" aria-current={chatScope === 'team' ? 'page' : undefined} onClick={() => setChatScope('team')}>Team</button></nav>
        <div hidden={chatScope !== 'private'}><Suspense fallback={<div className="content-message" role="status">Projektgespräch wird geladen…</div>}><ProjectChat key={snapshot.project.id} snapshot={snapshot} active={chatScope === 'private' && (chatDockOpen || view === 'chat')} onOpenAgents={() => { setChatDockOpen(false); setView('agents'); }} onOpenCard={(id) => { setChatDockOpen(false); navigateToEntity('card', id); }} onOpenSession={(id) => { setChatDockOpen(false); void openSessionFromMemory(id); }} onOpenIdea={(id, placement) => { setChatDockOpen(false); setIdeaOpenId(id); setIdeaPlacementDraft(placement ? { projectId: snapshot.project.id, ideaId: id, placement } : null); setView('ideas'); }} onQueueCommand={(text) => { setQueueCommand((old) => ({ text, token: (old?.token ?? 0) + 1 })); setChatDockOpen(false); setView('workflows'); setQueueNavigationToken((value) => value + 1); }} onSaveTask={async (title, description) => {
          const sourceProjectId = snapshot.project.id;
          const column = snapshot.columns.find((item) => item.name.trim().toLocaleLowerCase() === 'to do') ?? snapshot.columns[0];
          if (!column) throw new Error('Dieses Projekt hat keine Boardspalte.');
          const card = await window.studio.createCard({ projectId: sourceProjectId, columnId: column.id, title, description });
          if (activeProjectId.current !== sourceProjectId) return;
          await refresh();
          if (activeProjectId.current !== sourceProjectId) return;
          setChatDockOpen(false);
          navigateToEntity('card', card.id);
        }} onSaveCanvas={async (title, description) => {
          const sourceProjectId = snapshot.project.id;
          const linked = await window.studio.teamProjectLink(sourceProjectId);
          if (linked) {
            throw new Error('Öffne das gemeinsame Whiteboard und speichere den Entwurf dort. Projektgespräch kann Team-Skizzen noch nicht sicher einreihen.');
          }
          const node = await savePreparedChatCanvasNode(window.studio, sourceProjectId, title, description,
            () => activeProjectId.current === sourceProjectId);
          if (activeProjectId.current !== sourceProjectId) return;
          setWhiteboardOpenNodeId(node.id);
          setChatDockOpen(false);
          setView('whiteboard');
        }} /></Suspense></div>
        <div hidden={chatScope !== 'team'}><Suspense fallback={<div className="content-message" role="status">Teamgespräch wird geladen…</div>}><TeamProjectChatPane projectId={snapshot.project.id} active={chatScope === 'team' && (chatDockOpen || view === 'chat')} /></Suspense></div>
      </ProjectChatHost> : null}
    </main>

    {creatingProject ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreatingProject(false); }}><form className="dialog" onSubmit={(event) => void createProject(event)}><div className="dialog-heading"><div><small>{ui('project')}</small><h2>{ui('addFolder')}</h2></div><button type="button" className="icon-button" onClick={() => setCreatingProject(false)} aria-label={ui('close')}>×</button></div><p className="field-help">{ui('folderHelp')}</p><label>{ui('projectName')}<input autoFocus required maxLength={80} value={newProject.name} onChange={(event) => setNewProject((old) => ({ ...old, name: event.target.value }))} placeholder={ui('projectNamePlaceholder')} /></label><ProjectFolderField id="new-project-folder" value={newProject.path} onChange={(path) => setNewProject((old) => ({ ...old, path }))} onSelected={(path) => setNewProject((old) => ({ path, name: old.name || path.split(/[\\/]/).filter(Boolean).at(-1)?.slice(0, 80) || '' }))} onError={setError} /><p className="field-help">{ui('agentFolderHelp')}</p><div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setCreatingProject(false)}>{ui('cancel')}</button><button type="submit" className="primary-button">{ui('connectProject')}</button></div></form></div> : null}
    {importPreview ? <ProjectPackageDialog preview={importPreview} target={importTarget} onTarget={setImportTarget} onClose={() => setImportPreview(null)} onImport={(event) => void importProjectPackage(event)} onError={setError} /> : null}
  </div>;
}

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
