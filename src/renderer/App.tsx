import { HeaderTools, ToolbarMenu } from './components/HeaderTools';
import { linkedTeamReview, type TeamCardRequest, type LinkedTeamReview } from './team-card-focus';
import { useCreationJump } from './creation-aim';
import { extensionsLabel } from './components/extension-copy';
import { LanguageSuggestion } from './components/LanguageSuggestion';
import { AppVersion } from './components/WhatsNew';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AgentIdentityProvider } from './components/AgentIdentity';
import { ReviewFollowupProvider } from './components/ReviewFollowups';
import { Bot, ChevronDown, Cloud, Download, FolderCog, Globe2, MonitorPlay, Moon, PanelsTopLeft, Pause, Play, Plus, Puzzle, RefreshCw, Search, Settings2, Sun, Upload, X } from 'lucide-react';
import type { Project, ProjectOrganization, ProjectPackagePreview, ProjectSnapshot, Session } from '../shared/types';
import type { IdeaReply } from '../shared/ideas';
import { BoardView, ColumnAgentSettings } from './components/BoardView';
import type { TaskDraftState } from './components/TaskDraftAssistant';
import { IdeasView } from './components/IdeasView';
import { AgentView } from './components/AgentView';
import { ProjectSettingsView, type SettingsSection } from './components/ProjectSettingsView';
import { TeamPresenceReporter } from './components/TeamPresenceReporter';
import { RequestedPlanning } from './components/ProjectPlanning';
import { RemoteTeamBoardView } from './components/RemoteTeamBoardView';
import { ConversationPlanProvider } from './components/ConversationPlan';
import { SketchHandoff } from './sketch-handoff';
import { ExtensionCatalog, MissingExtensions, type LibraryTarget } from './components/ExtensionCatalog';
import { PluginPause } from './components/PluginPause';
import { ProjectDetailsButton, ProjectDialog } from './components/TeamProjectProfile';
import { projectScopeKey } from './project-marks';
import { useCloudPlan } from './use-cloud-plan';
import { ProjectFolderDialog } from './components/ProjectFolderDialog';
import { useTeamExtensions } from './team-extensions';
import { JoinAgain } from './components/JoinAgain';
import { DeviceRunsDialog, type DeviceRunTarget } from './components/DeviceRunsDialog';
import { DeviceRunsLink } from './components/DeviceRunsLink';
import { questionJumpCopy } from './components/QuestionJumpSetting';
import { useQuestionJump } from './question-jump';
import { deviceRunCopy } from './components/device-runs-language';
import { ProjectCalendarView, TeamProjectCalendarView } from './components/ProjectCalendarView';
import { CommandTerminalView } from './components/CommandTerminalView';
import { TerminalLauncher } from './components/TerminalLauncher';
import { QuickPrompts, type PromptRun } from './components/QuickPrompts';
import { FeedbackRound, FeedbackRoundEntry } from './components/FeedbackRound';
import { StarterPack } from './components/StarterPack';
import { taskPlanningAvailable, waitingTasks } from './components/IdeaTaskPlan';
import { MilestonesView } from './components/MilestonesView';
import { SearchPalette, TeamSearchPalette } from './components/SearchPalette';
import { ActivityView } from './components/ActivityView';
import { ProjectHistoryNavigation } from './components/ProjectHistoryNavigation';
import { DECISIONS_CHANGED } from './components/DecisionDrafts';
import { DecisionInbox } from './components/DecisionInbox';
import { ChangelogView } from './components/ChangelogView';
import { ProjectPackageDialog } from './components/ProjectPackageDialog';
import { ProjectFolderField } from './components/ProjectFolderField';
import { BranchloomMark } from './components/BranchloomMark';
import { useCloudOrigin } from './components/TeamCloudAccount';
import { TopbarProfile } from './components/TeamProfile';
import { type AccountTarget, AccountActions, ProfileTrigger, SharedLanding, Welcome, useAccountEntry } from './components/AccountEntry';
import { accountText } from './components/account-language';
import { sessionMemoryDraft } from './activity-transcript';
import { viewForSearchKind, type ProjectSearchResult, type SearchKind } from './project-search';
import { themeColorScheme, useTheme } from './theme';
import './motion';
import { UiLanguageContext } from './ui-language';
import { boardLabels } from './board-language';
import { currentLanguage, languageText, persistLanguage, shellText, type LanguageKey, type LanguagePreference } from './language';
import { failureMessage } from './failure-message';
import { shownFailure } from './phrase-book';
import { failureText } from './failure-text';
import { FailureBanner } from './components/FailureBanner';
import { GitUploadNotice } from './components/GitUpload';
import { GithubDeadlineNotice } from './components/GithubDeadlineNotice';
import { SignedOutNotice } from './components/SignedOutNotice';
import { closeFloatingMenus } from './floating-menus';
import { isLastProject, lastProject, rememberProject, startProject } from './last-project';
import type { BrowserOwner } from '../shared/browser-space';
import { decisionNavigationStatus, notifyInboxChanged, useDecisionInboxIndicator } from './decision-navigation';
import type { GlobalInboxItem } from '../shared/global-inbox';
import type { EventNoticeTarget } from '../shared/event-notices';
import { requestPlanning } from './requested-planning';
import { useVisibleTeamPresence } from './use-visible-team-presence';
import { ProjectConflictMonitor } from './components/ProjectConflictBanner';
import { ProjectSwitcher } from './components/ProjectSwitcher';
import type { QuestionForManager } from './components/CloudPrivateChat';
import { NotificationCenter, type TeamUnread } from './components/NotificationCenter';
import { ProjectChatLauncher } from './components/ProjectChatLauncher';
import { hasCompletedWork } from './components/CommunityNotice';
import { limitedProgramAtWork, LimitContinueNotice } from './components/UsageLimit';
import { ManagerPulse } from './components/ManagerPulse';
import { SetupHintNotice } from './components/SetupHintNotice';
import type { ResultStart } from './components/ResultOverview';
import { settingTargets } from './settings-search';
import { useSetupHint } from './use-setup-hint';
import { useAway } from './away';
import { returnReportText } from './components/return-report-language';
import type { SetupHintKind } from '../shared/setup-hints';
import type { ProjectChatRun } from '../shared/project-chat';
import type { OpenChat } from './components/ProjectChat';
import { workCopy } from './components/work-chat-copy';
import type { WorkTarget } from './components/WorkHub';
import { useAgentFeed } from './use-agent-feed';
import type { AgentFeedItem } from './agent-feed-types';
import { feedCopy } from './components/agent-feed-copy';
import { resultPreviewCopy } from './components/result-preview-copy';
import './components/agent-feed.css';
import { ProjectChatHost } from './components/ProjectChatHost';
import { useWhiteboardChatHost, WhiteboardChat } from './components/WhiteboardChat';
import { projectChatText } from './components/project-chat-language';
import { noTeamNews, TeamNewsContext } from './team-news';
import { managerEntry, type ManagerNavigate } from './components/ManagerNavigation';
import { questionLabel } from './components/manager-question-language';
import { SharedProjectNavigation, projectNavigationStatus, WorkspaceNavigation } from './components/WorkspaceNavigation';
import { reportedView, sharedViewName, viewName, type View, type ProjectViews } from './project-views';
import { loadSnapshot } from './load-snapshot';
import { useTeamProjects, type SharedProjectTarget } from './use-team-projects';
import { useAccountTeams } from './use-account-teams';
import { projectProfileUpdates } from './project-profile-events';
import './project-collaboration.css';
import type { SketchRequest } from './chat-sketch-layout';
import { savePreparedChatCanvasNode } from './project-chat-canvas';
import './theme.css';
import './brand.css';
import './project-chat-dock.css';
import './project-stage.css';
import { CardChatLayout, useChatPlacement } from './components/useChatPlacement';
import './first-run.css';
import { comboLabel } from './shortcut-language';
import { appShortcut, useShortcuts } from './shortcuts';
import { queueTakesFrom } from '../shared/queue-route';
import { ShortcutKeys } from './components/ShortcutKeys';
import { ViewBoundary } from './components/ViewBoundary';
import { SharedProject } from './shared-project';
import { CanReload, useWindowReload, withoutDiscarding } from './window-reload';
import { canCloseResults, canLeaveFeedback, focusOpenRoundEditor } from './trial-feedback-leave';
import { Dictation } from './components/Dictation';
import './signals.css';

const WhiteboardView = lazy(() => import('./components/ProjectWhiteboardView').then((module) => ({ default: module.ProjectWhiteboardView })));
const TeamChangelogView = lazy(() => import('./components/TeamChangelogView').then((module) => ({ default: module.TeamChangelogView })));
const TeamMilestonesView = lazy(() => import('./components/TeamMilestonesView').then((module) => ({ default: module.TeamMilestonesView })));
const TeamWorkflowView = lazy(() => import('./components/TeamWorkflowView').then((module) => ({ default: module.TeamWorkflowView })));
const TeamTerminalView = lazy(() => import('./components/TeamTerminalView').then((module) => ({ default: module.TeamTerminalView })));
const AccountHub = lazy(() => import('./components/AccountHub').then(module => ({ default: module.AccountHub })));
const TeamWorkspaceView = lazy(() => import('./components/TeamWorkspaceView').then((module) => ({ default: module.TeamWorkspaceView })));
const JoinTeamDialog = lazy(() => import('./components/TeamWorkspaceView').then(module => ({ default: module.TeamAccessDialog })));
const TeamProjectChatPane = lazy(() => import('./components/TeamProjectChatPane').then((module) => ({ default: module.TeamProjectChatPane })));
const CloudPrivateChat = lazy(() => import('./components/CloudPrivateChat').then(module => ({ default: module.CloudPrivateChat })));
const WorkflowView = lazy(() => import('./components/WorkflowView').then((module) => ({ default: module.WorkflowView })));
const MemoryView = lazy(() => import('./components/MemoryView').then((module) => ({ default: module.MemoryView })));
const TeamMemoryView = lazy(() => import('./components/TeamMemoryView').then((module) => ({ default: module.TeamMemoryView })));
const WorkHub = lazy(() => import('./components/WorkHub').then(m => ({ default: m.WorkHub })));
const AgentFeedPanel = lazy(() => import('./components/AgentFeedPanel').then(m => ({ default: m.AgentFeedPanel })));
const ReturnReport = lazy(() => import('./components/ReturnReport').then(m => ({ default: m.ReturnReport })));
const ProjectResultView = lazy(() => import('./components/ProjectResultView').then(m => ({ default: m.ProjectResultView })));
const ProjectChat = lazy(() => import('./components/ProjectChat').then((module) => ({ default: module.ProjectChat })));
const BrowserView = lazy(() => import('./components/BrowserView').then((module) => ({ default: module.BrowserView })));
const SharedAgentView = lazy(() => import('./components/SharedAgentView').then(module => ({ default: module.SharedAgentView })));
const SharedIdeasView = lazy(() => import('./components/SharedIdeasView').then(module => ({ default: module.SharedIdeasView })));
const CreationPage = lazy(() => import('./components/CreationPage').then(module => ({ default: module.CreationPage })));
const SharedDesignView = lazy(() => import('./components/SharedDesignView').then(module => ({ default: module.SharedDesignView })));
const DesignInspectionView = lazy(() => import('./components/DesignInspectionView').then((module) => ({ default: module.DesignInspectionView })));

type NavigationTarget = { kind: SearchKind; id: string; token: number; reviewCommentId?: string; qaReportId?: string; designReviewId?: string; disclosureReviewId?: string; qaSetup?: boolean; worktree?: 'basis' | 'integration' | 'adopt'; draft?: string; fromWorkflowId?: string; fromCardId?: string };

export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectOrganization, setProjectOrganization] = useState<ProjectOrganization>({ groups: [], assignments: {}, sort: 'name' });
  const [projectId, setProjectId] = useState<string | null>(null);
  const [taskDraftReturn, setTaskDraftReturn] = useState<{ projectId: string; draft: TaskDraftState } | null>(null);
  const [remoteBoard, setRemoteBoard] = useState<SharedProjectTarget & {
    focusWorkflow?: { planId: string; memberId: string };
    focusCardId?: string; focusStart?: boolean; focusToken?: number } | null>(null);
  const activeRemoteBoard = useRef(remoteBoard);
  activeRemoteBoard.current = remoteBoard;
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const snapshotRequest = useRef(0);
  /** As it came, without what an agent has written live since. */
  const loadedSnapshot = useRef<ProjectSnapshot | null>(null);
  const [view, setCurrentView] = useState<View>('board');
  const currentView = useRef(view);
  currentView.current = view;
  const [teamEntryBusy, setTeamEntryBusy] = useState(false);
  const identity = useAccountEntry();
  const previousPersonal = useRef(identity.personal);
  const [joinRequested, setJoinRequested] = useState(false);
  const pendingTeamEntry = useRef(false);
  const onTeamEntryBusyChange = useCallback((busy: boolean) => {
    pendingTeamEntry.current = busy;
    setTeamEntryBusy(busy);
  }, []);
  const guards = useRef<Partial<Record<View, () => boolean>>>({});
  const register = useMemo(() => {
    const forView = (id: View) => (guard: () => boolean) => {
      guards.current[id] = guard;
      return () => { if (guards.current[id] === guard) delete guards.current[id]; };
    };
    return {
      board: forView('board'), ideas: forView('ideas'), design: forView('design'), whiteboard: forView('whiteboard'),
      memory: forView('memory'), team: forView('team'), calendar: forView('calendar'),
      workflows: forView('workflows'), chat: forView('chat'),
    };
  }, []);
  const canLeaveCurrentView = useCallback((keepFeedback = false) => {
    if (currentView.current === 'team' && pendingTeamEntry.current) return false;
    if (currentView.current !== 'chat' && guards.current.chat && !guards.current.chat()) return false;
    return (guards.current[currentView.current]?.() ?? true) && (keepFeedback || canLeaveFeedback());
  }, []);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** Page whose starter pack is on screen. */
  const [starterGoal, setStarterGoal] = useState<{ page: string; goal: string; firstProject?: true }>();
  const [starterPage, setStarterPage] = useState<string | null>(null);
  const [projectDetailsOpen, setProjectDetailsOpen] = useState(false);
  const [deviceRunsOpen, setDeviceRunsOpen] = useState(false);
  const [libraryTarget, setLibraryTarget] = useState<LibraryTarget>();
  const [workflowProfile, setWorkflowProfile] = useState<{ projectId: string; workflowId: string; agentId?: string }>();
  useEffect(() => {
    if (workflowProfile && (view !== 'agents' || workflowProfile.projectId !== projectId)) setWorkflowProfile(undefined);
  }, [workflowProfile, view, projectId]);
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [resultStart, setResultStart] = useState<ResultStart>();
  const [resultChat, setResultChat] = useState(false);
  const [chatDockOpen, setChatDockOpen] = useState(false);
  const chatWindow = useChatPlacement(chatDockOpen);
  const setView = useCallback((destination: View, replace = false): boolean => {
    // All chat launchers keep the current page and its drafts mounted.
    if (destination === 'chat') {
      if (currentView.current === 'team' && !canLeaveCurrentView(true)) return false;
      setChatDockOpen(true);
      return true;
    }
    if (replace || destination !== currentView.current) {
      if (!canLeaveCurrentView()) return false;
    } else if ((guards.current.chat && !guards.current.chat()) || !canCloseResults()) return false;
    setResultsFor(null);
    if (destination !== 'agents') setLibraryTarget(undefined);
    currentView.current = destination;
    setCurrentView(destination);
    return true;
  }, [canLeaveCurrentView]);
  useCreationJump(useCallback(() => setView('design'), [setView]));
  // The number changes with every request, so an open settings page moves to the wanted section too.
  const [settingsTarget, setSettingsTarget] = useState<{ section?: SettingsSection; target?: string; key: number }>({ key: 0 });
  const [privateManager, setPrivateManager] = useState(false);
  const [privateChatWork, setPrivateChatWork] = useState(false);
  // This conversation waits behind other tabs, pages and a closed chat. Only leaving the project ends it.
  const [cloudPrivateWork, setCloudPrivateWork] = useState(false);
  const [privatePage, setPrivatePage] = useState<string | null>(null);
  const [teamDraftWork, setTeamDraftWork] = useState(false);
  const [publicQuestionWork, setPublicQuestionWork] = useState(false);
  const [handoffFocus, setHandoffFocus] = useState<{ workspaceId: string; projectId: string; memberId: string }>();
  const closeChat = () => {
    if (!guards.current.chat || guards.current.chat()) { setResultChat(false); setChatDockOpen(false); }
  };
  const [workTarget, setWorkTarget] = useState<WorkTarget>();
  /** Null until the person or an event chooses a tab. */
  const [pickedScope, setChatScope] = useState<'private' | 'team' | 'agents' | null>(null);
  const [teamUnread, setTeamUnread] = useState<TeamUnread | null>(null);
  const [cloudQuestion, setCloudQuestion] = useState<{ workspaceId: string; projectId: string; memberId: string; question: QuestionForManager }>();
  const [chatCard, setChatCard] = useState<{
    cardId: string | null; runId?: string | null; token: number; memberId?: string; workspaceId?: string;
    draft?: string; intent?: 'revise' | 'why';
  } | null>(null);
  const [managerFocus, setManagerFocus] = useState(0);
  const [openManagerFor, setOpenManagerFor] = useState<{ workspaceId: string; projectId: string } | null>(null);
  function openCardChat(cardId: string | null, scope: 'private' | 'team', draft?: string) {
    setChatCard(current => ({ cardId, token: (current?.token ?? 0) + 1,
      ...(draft && { draft, memberId: remoteMemberId ?? undefined, workspaceId: remoteBoard?.workspaceId }) }));
    chatWindow.onBoardDiscussion();
    setChatScope(scope); setChatDockOpen(true);
  }
  const [whiteboardOpenNodeId, setWhiteboardOpenNodeId] = useState<string | null>(null);
  /** It belongs to this project as this member sees it. */
  const [chatSketch, setChatSketch] = useState<{ page: string | null; sketch: SketchRequest } | null>(null);
  const [ideaOpenId, setIdeaOpenId] = useState<string | null>(null);
  const [ideaPlacementDraft, setIdeaPlacementDraft] = useState<{ projectId: string; ideaId: string;
    placement: NonNullable<IdeaReply['suggestedPlacement']> } | null>(null);
  const [teamFocusRequest, setTeamFocusRequest] = useState<{ workspaceId: string; projectId: string; requestId: string } | null>(null);
  const [teamFocusDiscussion, setTeamFocusDiscussion] = useState<{ workspaceId: string; projectId: string;
    topicCardId: string | null; runId?: string; token: number } | null>(null);
  const [teamWorkflowFocus, setTeamWorkflowFocus] = useState<{ workspaceId: string; projectId: string;
    memberId: string; planId: string; cardId?: string; token: number } | null>(null);
  const [teamCalendarFocus, setTeamCalendarFocus] = useState<{ workspaceId: string; projectId: string;
    eventId?: string; startsAt?: string; token: number } | null>(null);
  const [teamWhiteboardFocus, setTeamWhiteboardFocus] = useState<{ workspaceId: string; projectId: string;
    nodeId: string; token: number } | null>(null);
  const activeProjectId = useRef(projectId);
  activeProjectId.current = projectId;
  useEffect(() => {
    if (taskDraftReturn && (taskDraftReturn.projectId !== projectId || (view !== 'agents' && view !== 'board'))) setTaskDraftReturn(null);
  }, [projectId, taskDraftReturn, view]);
  const [teamEpoch, setTeamEpoch] = useState(0);
  const teamProjects = useTeamProjects(teamEpoch);
  const cloudPlan = useCloudPlan(identity.confirmedPersonal, teamProjects);
  useAccountTeams(identity, teamProjects);
  const activeTeamProject = remoteBoard && teamProjects.projects.find(item => item.workspaceId === remoteBoard.workspaceId &&
    item.projectId === remoteBoard.projectId && (!remoteBoard.expectedMemberId || item.expectedMemberId === remoteBoard.expectedMemberId));
  const remoteMemberId = remoteBoard?.expectedMemberId ?? activeTeamProject?.expectedMemberId;
  const accessLost = Boolean(remoteBoard?.projectId && !activeTeamProject && (
    teamProjects.checked.has(remoteBoard.workspaceId) ||
    teamProjects.connections.some(row => row.workspaceId === remoteBoard.workspaceId &&
      remoteMemberId && row.memberId !== remoteMemberId) || (!teamProjects.loading && !teamProjects.unavailable &&
      !teamProjects.connections.some(row => row.workspaceId === remoteBoard.workspaceId && row.memberId === remoteMemberId))));
  useLayoutEffect(() => {
    setPrivateManager(false); setChatDockOpen(false); setChatScope(null); setWorkTarget(undefined); setChatCard(null); setManagerFocus(0);
    setHandoffFocus(undefined); setProjectDetailsOpen(false);
  }, [projectId, remoteBoard?.workspaceId, remoteBoard?.projectId, remoteMemberId]);
  const [teamLink, setTeamLink] = useState<{ projectId: string; workspaceId?: string; error?: string } | null>(null);
  const [calendarTasks, setCalendarTasks] = useState(false);
  const [teamReviewFocus, setTeamReviewFocus] = useState<LinkedTeamReview | null>(null);
  const localLink = teamLink?.projectId === projectId ? teamLink : null;
  const selectedWorkspace = remoteBoard?.workspaceId ?? localLink?.workspaceId;
  const selectedProject = remoteBoard?.projectId ?? projectId ?? undefined;
  const cloudOrigin = useCloudOrigin(Boolean(remoteBoard));
  const distributionOrigin = useCloudOrigin(!selectedProject, 'distribution');
  const connection = teamProjects.connections.find(row => row.workspaceId === selectedWorkspace &&
    (!remoteBoard || row.memberId === activeTeamProject?.expectedMemberId));
  const showCloud = !selectedProject ? !teamProjects.unavailable && distributionOrigin
    : remoteBoard && cloudOrigin && connection?.coordinatorUrl === cloudOrigin + '/cloud';
  const teamProfile = connection && selectedProject && !accessLost && !activeTeamProject?.archived
    ? { workspaceId: connection.workspaceId, projectId: selectedProject, expectedMemberId: connection.memberId } : undefined;
  // Wait for the link. A project hosted here for a team only changes through that team.
  const projectProfile = teamProfile ?? (!remoteBoard && projectId && localLink && !localLink.workspaceId && !localLink.error ? { projectId } : undefined);
  const canChangeProfile = !teamProfile || connection?.role === 'owner';
  const extensionProject = accessLost ? undefined : !remoteBoard ? projectId ? { projectId } : undefined
    : remoteMemberId ? { projectId: remoteBoard.projectId, team: { workspaceId: remoteBoard.workspaceId, expectedMemberId: remoteMemberId } } : undefined;
  const sharedExtensions = useTeamExtensions(connection && selectedProject && !accessLost
    ? { workspaceId: connection.workspaceId, projectId: selectedProject, expectedMemberId: connection.memberId } : undefined,
    extensionProject, !!activeTeamProject?.archived);
  const cloudChat = !!(remoteBoard && showCloud && remoteMemberId && !accessLost && window.studio.supportsDeviceManager?.());
  // The chat opens where a question can be asked right away. Without an own manager on this device that is the team.
  const chatScope = pickedScope ?? (remoteBoard ? 'team' : 'private');
  const teamRequest = useRef(0);
  const joining = useRef<{ workspaceId: string; token: number } | null>(null);
  const navigationProjectId = selectedProject ?? null;
  const navigationWorkspaceId = selectedWorkspace ?? null;
  const navigationPresence = useVisibleTeamPresence(navigationWorkspaceId, navigationProjectId, teamEpoch);
  useEffect(() => closeFloatingMenus(document), []);
  useEffect(() => { setWhiteboardOpenNodeId(null); }, [projectId]);
  const [designCardId, setDesignCardId] = useState<string | null>(null);
  const [teamProofFocus, setTeamProofFocus] = useState<{ workspaceId: string; projectId: string; memberId: string; cardId: string }>();
  useEffect(() => {
    if (teamProofFocus && (view !== 'design' || teamProofFocus.workspaceId !== remoteBoard?.workspaceId ||
      teamProofFocus.projectId !== remoteBoard.projectId || teamProofFocus.memberId !== remoteMemberId || accessLost))
      setTeamProofFocus(undefined);
  }, [view, teamProofFocus, remoteBoard, remoteMemberId, accessLost]);
  const [startDesignChat, setStartDesignChat] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  /** Holds the start back until the last team project is there. A local project would only flash up. */
  const [resuming, setResuming] = useState(() => Boolean(lastProject()?.workspaceId));
  const waitsForTeam = useRef(resuming);
  waitsForTeam.current = resuming;
  const [creatingProject, setCreatingProject] = useState(false);
  const [startIdea, setStartIdea] = useState<string>(), [projectProblem, setProjectProblem] = useState('');
  const planningProject = startIdea !== undefined;
  const [savingProject, setSavingProject] = useState(false), savingFolder = useRef(false);
  const folderForm = useRef(0), folderGeneration = folderForm.current;
  const acceptsFolder = () => folderGeneration === folderForm.current && !savingFolder.current;
  const closeProjectForm = () => { if (acceptsFolder()) { folderForm.current++; setCreatingProject(false); } };
  const resumeSetup = useRef<AccountTarget | null>(null);
  useEffect(() => {
    if (!creatingProject) { resumeSetup.current = null; setStartIdea(undefined); setProjectProblem(''); }
  }, [creatingProject]);
  const [newProject, setNewProject] = useState({ name: '', path: '' });
  const [importPreview, setImportPreview] = useState<ProjectPackagePreview | null>(null);
  const [importTarget, setImportTarget] = useState({ name: '', path: '' });
  const [notice, setNotice] = useState('');
  /** The notice that offers the way back into a team. */
  const [rejoinNotice, setRejoinNotice] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [navigationTarget, setNavigationTarget] = useState<NavigationTarget | null>(null);
  const [openPlan, setOpenPlan] = useState<{ id: string; token: number } | null>(null);
  const [pendingGlobalItem, setPendingGlobalItem] = useState<GlobalInboxItem | DeviceRunTarget | EventNoticeTarget | null>(null);
  const decisionIndicator = useDecisionInboxIndicator(projectId);
  const [queueNavigationToken, setQueueNavigationToken] = useState(0);
  const [queueCommand, setQueueCommand] = useState<{ projectId: string; text: string; token: number } | null>(null);
  const [theme, setTheme, toggleTheme] = useTheme();
  const [language, updateLanguage] = useState<LanguagePreference>(currentLanguage);
  const setLanguage = useCallback((value: LanguagePreference) => {
    persistLanguage(value);
    updateLanguage(value);
  }, []);
  const text = shellText[language];
  // The hub stays mounted across views and closes. Only a change of identity discards its drafts.
  const agentDraft = useRef(false);
  const draftConflict = useRef<((cardId: string, text: string) => boolean) | null>(null);
  const markAgentDraft = useCallback((dirty: boolean) => { agentDraft.current = dirty; }, []);
  const canLeaveProject = () => canLeaveCurrentView() &&
    (!agentDraft.current || window.confirm(workCopy(language)('leaveDraft'))) &&
    (!cloudPrivateWork || window.confirm(managerEntry[language].leave));
  // What waits for an answer or was typed to the manager stays with its project while another one is open.
  const openChats = useRef(new Map<string, OpenChat>());
  const reload = useWindowReload(() => !pendingTeamEntry.current && !taskDraftReturn &&
    !projects.some(({ id }) => id !== projectId && openChats.current.get(id)?.unsent) && canLeaveProject());
  useLayoutEffect(() => privateChatWork || publicQuestionWork || teamDraftWork ? register.chat(() =>
    window.confirm(teamDraftWork ? questionLabel(language)('leaveChat')
      : publicQuestionWork ? questionLabel(language)('leave') : managerEntry[language].leave)) : undefined,
    [register, privateChatWork, publicQuestionWork, teamDraftWork, language]);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const viewAreaRef = useRef<HTMLDivElement>(null);
  const focusBeforeSearch = useRef<HTMLElement | null>(null);
  const focusBeforeResults = useRef<HTMLElement | null>(null);

  function openSettings(section?: SettingsSection, target?: string) {
    const moved = setView('settings');
    if (moved) setSettingsTarget(({ key }) => ({ section, target, key: key + 1 }));
    return moved;
  }


  useEffect(() => {
    if (!projectId) { setTeamLink(null); return; }
    let active = true;
    void (window.studio.teamProjectLink?.(projectId) ?? Promise.resolve(null)).then((link) => {
      if (active) setTeamLink({ projectId, workspaceId: link?.workspaceId });
    }).catch((reason: unknown) => { if (active) setTeamLink({ projectId, error: messageOf(reason) }); });
    return () => { active = false; };
  }, [projectId, teamEpoch]);

  useEffect(() => {
    if (view !== 'design') { setDesignCardId(null); setStartDesignChat(false); }
    if (view !== 'decisions') setTeamFocusRequest(null);
    if (view !== 'team') { setTeamFocusDiscussion(null); setManagerFocus(0); setHandoffFocus(undefined); }
    if (view !== 'calendar') { setTeamCalendarFocus(null); setCalendarTasks(false); }
    if (view !== 'whiteboard') setTeamWhiteboardFocus(null);
    if (view !== 'board') {
      setTeamReviewFocus(null);
      setRemoteBoard((current) => current?.focusCardId ? { ...current, focusCardId: undefined, focusToken: undefined, focusWorkflow: undefined } : current);
      setNavigationTarget((old) => old?.kind === 'card' ? null : old);
    }
  }, [view]);

  function chooseLocalProject(id: string | null) {
    if (!(id === projectId && !remoteBoard ? canLeaveCurrentView() : canLeaveProject())) return false;
    teamRequest.current++;
    setPendingGlobalItem(null); setTeamReviewFocus(null); setTeamFocusDiscussion(null);
    setNotice(''); setError('');
    setRemoteBoard(null); setProjectId(id); setCalendarTasks(false);
    if (id) rememberProject({ projectId: id });
  }

  function chooseSharedProject(target: SharedProjectTarget | null, destination: View = 'board') {
    const same = target && remoteBoard && remoteBoard.projectId === target.projectId &&
      remoteBoard.workspaceId === target.workspaceId && remoteMemberId === target.expectedMemberId;
    if (!(same ? canLeaveCurrentView() : canLeaveProject())) return;
    return enterSharedProject(target, destination);
  }

  function enterSharedProject(target: SharedProjectTarget | null, destination: View) {
    teamRequest.current++;
    setPendingGlobalItem(null); setTeamReviewFocus(null); setTeamFocusDiscussion(null);
    setNotice(''); setError('');
    setCalendarTasks(false); setProjectId(null); setRemoteBoard(target);
    currentView.current = destination; setCurrentView(destination);
    return true;
  }

  function clearPersonalSession(workspaceIds?: string[]) {
    const previous = previousPersonal.current;
    previousPersonal.current = null;
    if (remoteBoard) {
      // A legacy login may point at the same workspace. Prefer its actual connection
      // over the last account directory, which is only a fallback during a refresh.
      const saved = teamProjects.connections.find(row => row.workspaceId === remoteBoard.workspaceId &&
        row.memberId === remoteMemberId);
      const personal = saved ? saved.personal : workspaceIds?.includes(remoteBoard.workspaceId) ||
        previous?.teams.some(team => team.workspaceId === remoteBoard.workspaceId && team.memberId === remoteMemberId);
      if (personal) enterSharedProject(null, 'board');
    }
    setTeamEpoch(value => value + 1);
  }

  useLayoutEffect(() => {
    // A revoked session can disappear on reload without an explicit sign-out.
    // Failed network checks leave the last confirmed identity unchanged.
    const previous = previousPersonal.current;
    if (previous && previous.account.id !== identity.personal?.account.id) clearPersonalSession();
    previousPersonal.current = identity.personal;
  }, [identity.personal]);

  const hostedMembers = useMemo(() => new Map(teamProjects.connections.filter(row => row.role === 'owner' && !row.personal)
    .map(row => [row.workspaceId, row.memberId])), [teamProjects.connections]);
  const sharedSwitcher = { sharedProjects: teamProjects.projects, activeShared: accessLost ? null : activeTeamProject ?? remoteBoard,
    activeProfile: projectProfile, hostedMembers,
    onRefreshShared: teamProjects.refresh,
    onNewProject: taskPlanningAvailable() ? () => {
      setStartIdea(''); setNewProject({ name: '', path: '' }); setCreatingProject(true);
    } : undefined,
    onSelectShared: (target: SharedProjectTarget) => chooseSharedProject(target), unavailableTeams: teamProjects.unavailable,
    loadingTeams: teamProjects.loading };

  function connectedToTeam(workspaceId: string, linkedProject?: string) {
    joining.current = linkedProject ? null : { workspaceId, token: ++teamRequest.current };
    setTeamEpoch((value) => value + 1);
    if (linkedProject) {
      setTeamLink({ workspaceId, projectId: linkedProject });
      void refresh().catch((reason) => setError(messageOf(reason)));
    }
  }

  // Login returns a workspace, not a project. Reuse the picker's verified response for that membership.
  useEffect(() => {
    const request = joining.current;
    if (!request || (teamProjects.loading && !teamProjects.checked.has(request.workspaceId))) return;
    joining.current = null;
    if (request.token !== teamRequest.current || currentView.current !== 'team') return;
    const { workspaceId } = request;
    const team = teamProjects.checked.get(workspaceId);
    if (!team) { setError(text.teamUnavailable); return; }
    const options = teamProjects.projects.filter(item => item.workspaceId === workspaceId);
    if (options.length > 1 || options[0]?.archived) chooseSharedProject(null);
    else chooseSharedProject(options[0] ?? { workspaceId, expectedMemberId: team.memberId,
      projectId: '', projectName: team.workspaceName ?? viewName('team', language) }, 'team');
  }, [teamProjects.checked, teamProjects.loading]);

  useLayoutEffect(() => {
    if (!accessLost || joining.current) return;
    const personal = teamProjects.connections.some(row => row.workspaceId === remoteBoard?.workspaceId && row.personal);
    // The team itself refused, not only this project. Then a new invitation is the way back.
    const team = remoteBoard && teamProjects.checked.get(remoteBoard.workspaceId) === null;
    const message = team ? text.teamAccessEnded(remoteBoard.workspaceName) : text.accessRevoked;
    if (chooseSharedProject(null)) {
      const request = teamRequest.current;
      const lost = () => { if (request === teamRequest.current) { setNotice(message); setRejoinNotice(team ? message : ''); } };
      // An expired sign-in looks the same from here. Only the account knows the difference.
      if (personal) void identity.reload().then(account => { if (account) lost(); }, lost);
      else lost();
    }
    else {
      // Respect the current editor's leave guard. Keep its identity pinned and remove the old label.
      setRemoteBoard(current => current && { ...current, projectName: text.projectUnavailable, workspaceName: undefined });
    }
  }, [accessLost]);

  // Only the initial load may auto-open a sole project. A later revocation must not switch projects.
  const firstProjectLoad = useRef(true);
  useEffect(() => {
    if (!firstProjectLoad.current || loading || teamProjects.loading) return;
    firstProjectLoad.current = false;
    const last = resuming ? lastProject() : null;
    const open = last && teamProjects.projects.find(item => !item.archived && isLastProject(last, item));
    setResuming(false);
    if (teamEpoch || remoteBoard || view !== 'board') return;
    if (open) setRemoteBoard(open);
    else if (resuming && !projectId && projects.length) setProjectId(startProject(projects));
    else if (!projectId && !projects.length && !teamProjects.unavailable && teamProjects.projects.length === 1 &&
      !teamProjects.projects[0]!.archived) setRemoteBoard(teamProjects.projects[0]!);
  }, [loading, resuming, projectId, projects, remoteBoard, view, teamEpoch, teamProjects]);
  useEffect(() => {
    if (!resuming || loading) return;
    // A team that does not answer must not hold up the local projects.
    const timer = setTimeout(() => {
      firstProjectLoad.current = false;
      setResuming(false);
      if (!activeRemoteBoard.current) setProjectId(current => current ?? startProject(projects));
    }, 8_000);
    return () => clearTimeout(timer);
  }, [resuming, loading, projects]);
  useEffect(() => { if (remoteBoard?.projectId && !accessLost) rememberProject({ ...remoteBoard, expectedMemberId: remoteMemberId }); },
    [remoteBoard?.workspaceId, remoteBoard?.projectId, remoteMemberId, accessLost]);

  const openProjectCard = (cardId: string, request?: TeamCardRequest, start = false,
    focusWorkflow?: { planId: string; memberId: string }) => {
    if (!setView('board')) return false;
    setTeamReviewFocus(current => linkedTeamReview(cardId, request, (current?.token ?? 0) + 1));
    if (remoteBoard) setRemoteBoard({ ...remoteBoard, focusCardId: cardId, focusWorkflow, focusStart: start, focusToken: (remoteBoard.focusToken ?? 0) + 1 });
    else {
      void refresh().catch((reason) => setError(messageOf(reason)));
      setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1 }));
    }
    return true;
  };

  useEffect(() => {
    if (teamWorkflowFocus && (view !== 'workflows' || teamWorkflowFocus.workspaceId !== remoteBoard?.workspaceId ||
      teamWorkflowFocus.projectId !== remoteBoard.projectId || teamWorkflowFocus.memberId !== remoteMemberId || accessLost))
      setTeamWorkflowFocus(null);
  }, [teamWorkflowFocus, view, remoteBoard, remoteMemberId, accessLost]);

  function showTeamWorkflow(planId: string, reader: string, cardId?: string) {
    if (!remoteBoard || accessLost || reader !== remoteMemberId ||
      !setView('workflows', true)) return false;
    setTeamWorkflowFocus(previous => ({ workspaceId: remoteBoard.workspaceId, projectId: remoteBoard.projectId,
      memberId: reader, planId, cardId, token: (previous?.token ?? 0) + 1 }));
    return true;
  }

  function showWhiteboard(nodeId?: string) {
    if (!setView('whiteboard')) return false;
    if (remoteBoard) setTeamWhiteboardFocus((current) => nodeId ? { workspaceId: remoteBoard.workspaceId,
      projectId: remoteBoard.projectId, nodeId, token: (current?.token ?? 0) + 1 } : null);
    else setWhiteboardOpenNodeId(nodeId ?? null);
    return true;
  }

  function showCalendar(event?: { id: string; startsAt: string }) {
    if (!selectedWorkspace || !selectedProject || !setView('calendar')) return false;
    setCalendarTasks(false);
    setTeamCalendarFocus((current) => ({ workspaceId: selectedWorkspace, projectId: selectedProject,
      eventId: event?.id, startsAt: event?.startsAt, token: (current?.token ?? 0) + 1 }));
    return true;
  }

  async function openTeamTarget(target: { workspaceId: string; projectId: string }, destination: View) {
    const request = ++teamRequest.current;
    if (selectedWorkspace === target.workspaceId && selectedProject === target.projectId) {
      return setView(destination) && (remoteBoard ? 'shared' : 'local');
    }
    const match = teamProjects.projects.find(item => item.workspaceId === target.workspaceId && item.projectId === target.projectId);
    if (match) return chooseSharedProject(match, destination) && 'shared';

    // A notification can outlive a project link. Matching a local ID alone could open a different project.
    const here = currentView.current;
    const link = projects.some(item => item.id === target.projectId)
      ? await window.studio.teamProjectLink?.(target.projectId).catch(() => null) : null;
    if (request !== teamRequest.current || here !== currentView.current || projectId !== activeProjectId.current ||
        remoteBoard !== activeRemoteBoard.current) return false;
    if (link?.workspaceId !== target.workspaceId) {
      setNotice(text.teamProjectUnavailable);
      return false;
    }
    if (!(projectId === target.projectId && !remoteBoard ? canLeaveCurrentView() : canLeaveProject())) return false;
    setPendingGlobalItem(null); setTeamReviewFocus(null);
    setRemoteBoard(null); setProjectId(target.projectId);
    currentView.current = destination; setCurrentView(destination);
    return 'local';
  }


  useLayoutEffect(() => {
    document.documentElement.dataset.theme = themeColorScheme(theme);
    document.documentElement.dataset.palette = theme;
    document.documentElement.style.colorScheme = themeColorScheme(theme);
  }, [theme]);

  useLayoutEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useLayoutEffect(() => {
    if (viewAreaRef.current) viewAreaRef.current.scrollTop = 0;
  }, [view, projectId, remoteBoard?.projectId]);

  useEffect(() => {
    if (view !== 'workflows' || queueNavigationToken === 0) return;
    const queue = document.getElementById('workflow-queue');
    if (queue instanceof HTMLDetailsElement) queue.open = true;
    queue?.scrollIntoView({ block: 'start' });
    setQueueNavigationToken(0);
  }, [view, queueNavigationToken]);

  const loadProjects = useCallback(async () => {
    if (!window.studio) throw new Error(text.desktopOffline);
    const [items, organization] = await Promise.all([window.studio.projects(), window.studio.projectOrganization()]);
    setProjects(items);
    setProjectOrganization(organization);
    setProjectId((previous) => activeRemoteBoard.current ? null : previous && items.some((item) => item.id === previous) ? previous
      : waitsForTeam.current ? null : startProject(items));
  }, []);

  const refresh = useCallback(async () => {
    // A late call from the project before must not cancel the load of the open one.
    if (!projectId || !window.studio || activeProjectId.current !== projectId) return;
    const request = ++snapshotRequest.current;
    const data = await loadSnapshot(projectId, loadedSnapshot.current);
    if (request === snapshotRequest.current && activeProjectId.current === projectId) { loadedSnapshot.current = data; setSnapshot(data); }
  }, [projectId]);

  useEffect(() => {
    const reload = () => {
      if (activeRemoteBoard.current) teamProjects.refresh();
      else void Promise.all([loadProjects(), refresh()]).catch(reason => setError(messageOf(reason)));
    };
    projectProfileUpdates.addEventListener('saved', reload);
    return () => projectProfileUpdates.removeEventListener('saved', reload);
  }, [teamProjects.refresh, loadProjects, refresh]);

  useEffect(() => {
    // A kept decision is a note, which Memory shows from the snapshot.
    const reload = () => void refresh().catch(() => undefined);
    window.addEventListener(DECISIONS_CHANGED, reload);
    return () => window.removeEventListener(DECISIONS_CHANGED, reload);
  }, [refresh]);

  useEffect(() => {
    if (!activeTeamProject) return;
    setRemoteBoard(current => current && current.workspaceId === activeTeamProject.workspaceId &&
      current.projectId === activeTeamProject.projectId && (!current.expectedMemberId ||
        current.expectedMemberId === activeTeamProject.expectedMemberId) && current.projectName !== activeTeamProject.projectName
      ? { ...current, projectName: activeTeamProject.projectName } : current);
  }, [activeTeamProject]);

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
    setQueueCommand(null); setQueueNavigationToken(0);
    setNavigationTarget(null);
    setOpenPlan(null);
    if (!projectId) return;
    let active = true;
    loadSnapshot(projectId, loadedSnapshot.current).then((data) => {
      if (active && request === snapshotRequest.current && activeProjectId.current === projectId) { loadedSnapshot.current = data; setSnapshot(data); }
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [projectId]);

  // A shared-to-shared switch keeps the local ID null. Close the search
  // synchronously, including when a different member opens the same project.
  useLayoutEffect(() => {
    setSearchOpen(false);
    focusBeforeSearch.current = null;
  }, [projectId, remoteBoard?.workspaceId, remoteBoard?.projectId, remoteMemberId]);

  const localSnapshot = !remoteBoard && snapshot?.project.id === projectId ? snapshot : null;
  const searchable = Boolean(remoteBoard?.projectId || localSnapshot) && !creatingProject;
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      const id = searchable ? appShortcut(event) : null;
      if (!id || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      if (id === 'search') openSearch(); else if (!event.repeat) setView(id.slice(5) as View);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [searchable, searchOpen, setView]);

  // The web preview is a page of its own. It only has to recognize the key of the search.
  const searchKeys = useShortcuts().search;
  useEffect(() => { void window.studio.setSearchShortcuts?.([...searchKeys])?.catch(() => {}); }, [searchKeys]);

  useEffect(() => window.studio.onBrowserSearchShortcut(() => {
    if (!searchable || document.querySelector('[aria-modal="true"]')) return;
    focusBeforeSearch.current = searchButtonRef.current;
    setSearchOpen(true);
  }), [searchable]);

  // The link opens an empty form. Do not navigate away from edits or read the clipboard.
  useEffect(() => window.studio.onOpenTeamInvitation?.(() => {
    if (pendingTeamEntry.current || document.querySelector('dialog[open]:not(.project-chat-layer), [aria-modal="true"], .modal-backdrop')) return;
    if (document.querySelector('.team-workspace-code-join')) return;
    setJoinRequested(true);
  }), []);

  function openSearch() {
    if (!searchOpen) focusBeforeSearch.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    const previous = focusBeforeSearch.current;
    requestAnimationFrame(() => (previous?.isConnected ? previous : searchButtonRef.current)?.focus());
  }

  function navigateToEntity(kind: SearchKind, id: string, fromWorkflowId?: string): boolean {
    if (!setView(viewForSearchKind(kind))) return false;
    setTeamReviewFocus(null);
    setNavigationTarget((old) => ({ kind, id, token: (old?.token ?? 0) + 1, fromWorkflowId,
      ...(kind === 'workflow' && old?.kind === 'card' && old.fromWorkflowId === id && { fromCardId: old.id }) }));
    return true;
  }

  function navigateToDiffComment(cardId: string, commentId: string) {
    if (!setView('board')) return;
    setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1, reviewCommentId: commentId }));
  }

  function navigateToQaReport(cardId: string, reportId: string, intent?: 'design' | 'disclosure') {
    if (!setView('board')) return false;
    setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1,
      ...(intent === 'design' ? { designReviewId: reportId }
        : intent === 'disclosure' ? { disclosureReviewId: reportId } : { qaReportId: reportId }) }));
    return true;
  }

  function openCardTarget(cardId: string, worktree?: 'basis' | 'integration' | 'adopt', draft?: string, fromWorkflowId?: string) {
    if (!snapshot || (snapshot.team && worktree !== 'adopt') || activeProjectId.current !== snapshot.project.id ||
      !snapshot.cards.some(card => card.id === cardId && !card.archivedAt) || !setView('board')) return false;
    setTeamReviewFocus(null);
    setNavigationTarget(old => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1, worktree, draft, fromWorkflowId }));
    return true;
  }

  function navigateToQaSetup(cardId: string) {
    if (!setView('board')) return;
    setNavigationTarget((old) => ({ kind: 'card', id: cardId, token: (old?.token ?? 0) + 1, qaSetup: true }));
  }

  function navigateToResult(result: ProjectSearchResult) {
    if (navigateToEntity(result.kind, result.id)) closeSearch();
  }

  function navigateToQueue() {
    if (!setView('workflows')) return;
    setNavigationTarget(null);
    setQueueNavigationToken((value) => value + 1);
  }

  function showProposal({ projectId, sourceId, team }: Pick<EventNoticeTarget, 'projectId' | 'sourceId' | 'team'>) {
    requestPlanning({ projectId, ...(team && { team }), ...(sourceId === 'ideas' && { source: 'ideas' as const }) });
  }

  function openGlobalItem(item: GlobalInboxItem | DeviceRunTarget | EventNoticeTarget) {
    if (item.kind === 'proposal' && item.team) {
      void openTeamTarget({ workspaceId: item.team.workspaceId, projectId: item.projectId }, item.sourceId === 'ideas' ? 'ideas' : 'board')
        .then((opened) => { if (opened) showProposal(item); });
      return;
    }
    if (item.kind === 'manager' && item.team) {
      void openTeamTarget({ workspaceId: item.team.workspaceId, projectId: item.projectId }, 'board')
        .then((opened) => { if (opened && (chatScope === 'team' || !guards.current.chat || guards.current.chat())) openCardChat(null, 'team'); });
      return;
    }
    if (!projects.some((project) => project.id === item.projectId)) {
      setError(text.missingProject);
      return false;
    }
    if (projectId !== item.projectId && !canLeaveProject()) return false;
    setPendingGlobalItem(item);
    if (projectId !== item.projectId) { setRemoteBoard(null); setProjectId(item.projectId); }
    return true;
  }

  useQuestionJump(question => {
    if (currentView.current === 'decisions' && projectId === question.projectId && !remoteBoard) return true;
    // An automatic step never asks and never discards. A view with unsaved work stays where it is.
    if (!withoutDiscarding(() => canLeaveProject() &&
      !!openGlobalItem({ kind: 'question', projectId: question.projectId, sourceId: question.id }))) return false;
    setNotice(questionJumpCopy(language).jumped(question.title));
    return true;
  });

  useEffect(() => {
    if (!pendingGlobalItem || snapshot?.project.id !== pendingGlobalItem.projectId || projectId !== pendingGlobalItem.projectId) return;
    const item = pendingGlobalItem;
    setPendingGlobalItem(null);
    if (item.kind === 'queue') setView('board');
    else if (item.kind === 'question') openFeedQuestion(item.sourceId);
    else if (item.kind === 'creation' || item.kind === 'agentRequest') setView('decisions');
    else if (item.kind === 'teamResult') openProjectCard(item.sourceId, item.id?.replace(/^result:/, ''));
    else if (item.kind === 'project') setView('board');
    else if (item.kind === 'workflow') navigateToEntity('workflow', item.sourceId);
    else if (item.kind === 'session') void openSessionFromMemory(item.sourceId);
    else if (item.kind === 'plan') { if (setView('workflows')) setOpenPlan((old) => ({ id: item.sourceId, token: (old?.token ?? 0) + 1 })); }
    else if (item.kind === 'proposal') { if (setView(item.sourceId === 'ideas' ? 'ideas' : 'board')) showProposal(item); }
    else if (item.kind === 'manager') { if (chatScope === 'private' || !guards.current.chat || guards.current.chat()) openCardChat(null, 'private'); }
    else if (item.kind === 'diff') navigateToDiffComment(item.sourceId, item.id.slice(5));
    else if (item.kind === 'guest' || item.kind === 'card' || item.kind === 'look' || item.kind === 'managerCard') navigateToEntity('card', item.sourceId);
    else if (item.kind === 'disclosure') navigateToQaReport(item.sourceId, item.id.slice('disclosure:'.length), 'disclosure');
    else if (item.kind === 'design') navigateToQaReport(item.sourceId, item.id.slice('design:'.length), 'design');
    else if (item.kind === 'qa') navigateToQaReport(item.sourceId, item.id.slice(3));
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

  async function openSessionFromMemory(sessionId: string, fromWorkflowId?: string) {
    if (!snapshot) return;
    try {
      setError('');
      const found = await window.studio.sessionForProject({ projectId: snapshot.project.id, sessionId });
      if (activeProjectId.current !== snapshot.project.id || found.projectId !== snapshot.project.id || found.id !== sessionId ||
        (fromWorkflowId && currentView.current !== 'workflows')) return false;
      // A lookup can fetch an older run outside the recent history window.
      // Keep newer sessions first for card status and review links.
      setSnapshot((old) => old && old.project.id === found.projectId && !old.sessions.some((item) => item.id === found.id)
        ? { ...old, sessions: [...old.sessions, found].sort((a, b) => b.startedAt.localeCompare(a.startedAt)) } : old);
      return navigateToEntity('session', sessionId, fromWorkflowId);
    } catch {
      if (activeProjectId.current === snapshot.project.id) setError(text.missingSession);
      return false;
    }
  }

  async function acknowledgeInterruptedSession(sessionId: string) {
    if (!snapshot || !window.confirm(text.acknowledgeSession)) return;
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
        if (event.type === 'evidence') notifyInboxChanged();
        void refresh().catch((reason: unknown) => setError(messageOf(reason)));
      }
    });
    const timer = window.setInterval(() => { if (!document.hidden) void refresh().catch(() => undefined); },
      selectedWorkspace && view === 'board' ? 3_000 : 15_000);
    return () => { unsubscribe(); window.clearInterval(timer); };
  }, [projectId, refresh, selectedWorkspace, view]);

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
      setError(failureMessage(reason, language));
      return null;
    }
  }

  async function createProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const goal = startIdea?.trim();
    if (!acceptsFolder() || planningProject && !goal) return;
    if (goal && projects.some(project => project.path === newProject.path)) {
      setProjectProblem(accountText(language)('usedFolder')); return;
    }
    if (!canLeaveProject()) return;
    const request = teamRequest.current;
    folderForm.current++;
    savingFolder.current = true;
    setSavingProject(true); setProjectProblem(''); setError('');
    try {
      // The sentence stays in this window. Only a newly created local project may receive it.
      const existing = !goal && projects.find(project => project.path === newProject.path);
      const created = existing || await window.studio.createProject(newProject);
      if (!existing) setProjects(items => items.some(item => item.id === created.id) ? items : [...items, created]);
      setCreatingProject(false);
      setNewProject({ name: '', path: '' });
      if (request !== teamRequest.current) return;
      setRemoteBoard(null); setProjectId(created.id); rememberProject({ projectId: created.id });
      if (resumeSetup.current) {
        identity.open({ ...resumeSetup.current, projectId: created.id });
        resumeSetup.current = null;
      } else {
        setResultsFor(null);
        currentView.current = goal ? 'ideas' : 'board';
        setCurrentView(currentView.current);
        if (goal) setStarterGoal({ page: created.id, goal, firstProject: true });
      }
      if (!existing) void loadProjects().catch(reason => setError(failureMessage(reason, language)));
    } catch (reason) {
      const problem = messageOf(reason);
      setProjectProblem(/UNIQUE constraint failed: projects\.path/i.test(problem) ? accountText(language)('usedFolder') :
        /ENOENT|ENOTDIR|EACCES|EPERM|Choose an absolute project folder|Project path must be a folder/.test(problem)
          ? accountText(language)('missingFolder') : failureMessage(reason, language));
    }
    finally { savingFolder.current = false; setSavingProject(false); }
  }

  async function exportProjectPackage() {
    if (!projectId) return;
    const token = teamRequest.current;
    try {
      setError('');
      const result = await window.studio.exportProjectPackage(projectId);
      if (result && teamRequest.current === token) setNotice(text.packageSaved(result.file));
    } catch (reason) { if (teamRequest.current === token) setError(messageOf(reason)); }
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
    if (!canLeaveProject()) return;
    const created = await mutate(() => window.studio.importProjectPackage({ fingerprint: importPreview.fingerprint, ...importTarget }));
    if (!created) return;
    await loadProjects();
    setRemoteBoard(null); setProjectId(created.id); rememberProject({ projectId: created.id });
    setImportPreview(null);
    setNotice(text.imported(created.name));
  }

  const ui = (key: LanguageKey) => languageText(language, key);
  const decisionStatus = decisionNavigationStatus(snapshot, projectId, decisionIndicator);
  const currentProjectName = projectId ? projects.find((project) => project.id === projectId)?.name ?? ui('project') : null;
  const placeName = remoteBoard?.projectName ?? currentProjectName;
  const teammates = navigationPresence?.workspaceId === selectedWorkspace && navigationPresence?.projectId === selectedProject
    ? navigationPresence?.members ?? [] : [];
  function openTeamDiscussion(target: { workspaceId: string; projectId: string; memberId: string;
    topicCardId: string | null; runId?: string | null; draft?: string }) {
    if (target.projectId !== selectedProject || target.workspaceId !== selectedWorkspace ||
        accessLost || (remoteMemberId && target.memberId !== remoteMemberId)) return;
    setChatCard(current => ({ cardId: target.topicCardId, runId: target.runId, token: (current?.token ?? 0) + 1,
      memberId: target.memberId, workspaceId: target.workspaceId, ...(target.draft && { draft: target.draft }) }));
    setTeamFocusDiscussion(null);
    if (target.topicCardId) chatWindow.onBoardDiscussion();
    setChatScope('team');
    setChatDockOpen(true);
  }
  const collaboration = (area: 'team' | 'calendar' | 'whiteboard' | 'reviews' | 'activity' | 'usage') =>
    <Suspense fallback={<div className="content-message" role="status">{text.loadingProject}</div>}>
      <TeamWorkspaceView key={`${selectedWorkspace}/${selectedProject}/${area}`} area={area}
        workspaceId={selectedWorkspace} projectId={selectedProject} projectName={placeName ?? undefined}
        onRefused={remoteBoard ? teamProjects.refresh : undefined} expectedMemberId={remoteMemberId ?? undefined} localOwner={Boolean(projectId && selectedWorkspace)} onEntryBusyChange={onTeamEntryBusyChange}
        onConnected={connectedToTeam} onSignedOut={(id) => {
          setTeamEpoch(value => value + 1);
          setNotice(''); setError('');
          if (activeRemoteBoard.current?.workspaceId !== id) return;
          teamRequest.current++;
          setTeamFocusDiscussion(null); setTeamReviewFocus(null); setPendingGlobalItem(null);
          setRemoteBoard(null); setChatDockOpen(false);
          currentView.current = 'team'; setCurrentView('team');
        }} onCreateProject={() => setCreatingProject(true)}
        onOpenCard={openProjectCard} onOpenWhiteboard={showWhiteboard}
        registerLeaveGuard={area === 'team' || area === 'calendar' || area === 'whiteboard' ? register[area] : undefined}
        onOpenCalendar={showCalendar} focusPlanRequest={teamFocusRequest} focusDiscussion={teamFocusDiscussion}
        focusCalendar={teamCalendarFocus} focusWhiteboard={teamWhiteboardFocus}
        onManagerNavigate={remoteBoard && !accessLost ? managerNavigate : undefined} onAskManager={cloudChat ? askManager : undefined}
        onOpenDiscussion={(area === 'team' || area === 'usage') && selectedProject && selectedWorkspace && !accessLost ? openTeamDiscussion : undefined}
        handoffFocus={handoffFocus} focusManager={managerFocus} chatOverlayProjectId={chatDockOpen && chatScope === 'team' ? selectedProject : null} />
    </Suspense>;
  useEffect(() => {
    if (!openManagerFor || view !== 'team' || !selectedWorkspace) return;
    if (selectedWorkspace === openManagerFor.workspaceId && selectedProject === openManagerFor.projectId) {
      setManagerFocus(value => value + 1);
    }
    setOpenManagerFor(null);
  }, [openManagerFor, view, selectedWorkspace, selectedProject]);
  const resolvingTeam = projectId && !localLink;
  const shared = remoteBoard && { ...remoteBoard, expectedMemberId: remoteMemberId ?? undefined };
  const browserOwner: BrowserOwner | null = shared ? remoteMemberId ? { kind: 'team', workspaceId: shared.workspaceId, projectId: shared.projectId, memberId: remoteMemberId } : null
    : projectId ? { kind: 'project', projectId } : { kind: 'none' };
  function openTeamManager() {
    if (!setView('team')) return;
    setChatDockOpen(false);
    setHandoffFocus(undefined);
    setTeamFocusDiscussion(null);
    setManagerFocus(value => value + 1);
  }
  /** Leads to the private conversation with the manager of this project. */
  function askManager(text: string, cardId: string | null = null, send = false) {
    if (!cloudChat || !remoteBoard || !selectedProject || !remoteMemberId || (guards.current.chat && !guards.current.chat())) return false;
    setCloudQuestion({ workspaceId: remoteBoard.workspaceId, projectId: selectedProject, memberId: remoteMemberId, question: { text, cardId, send } });
    setChatScope('private'); setChatDockOpen(true);
    return true;
  }
  const managerNavigate: ManagerNavigate = (target, scope) => {
    if (!remoteBoard || accessLost || scope.workspaceId !== remoteBoard.workspaceId ||
      scope.projectId !== remoteBoard.projectId || scope.memberId !== remoteMemberId) return;
    if (target === 'handoffs') {
      if (!setView('team')) return;
      setTeamFocusDiscussion(null);
      setHandoffFocus(scope);
      setManagerFocus(value => value + 1);
    } else if (target === 'calendar' ? !showCalendar() : !setView(target)) return;
    setChatDockOpen(false);
  };
  const pageKey = shared ? JSON.stringify([shared.workspaceId, shared.projectId, shared.expectedMemberId]) : projectId;
  const sketchHandoff = { sketch: chatSketch?.page === pageKey ? chatSketch.sketch : null, close: () => setChatSketch(null), show: (sketch: SketchRequest) => {
    // An open whiteboard can hold text that is not saved. Changing the page asks by itself.
    if (currentView.current === 'whiteboard' && !(guards.current.whiteboard?.() ?? true)) return;
    if (!showWhiteboard()) return;
    setChatSketch({ page: pageKey, sketch });
    if (!chatWindow.side) setChatDockOpen(false);
  } };
  const [historyTarget, setHistoryTarget] = useState<{ page: string; cardId: string }>();
  const historyCardId = historyTarget && historyTarget.page === pageKey && !accessLost ? historyTarget.cardId : undefined;
  useLayoutEffect(() => {
    if (view !== 'changelog' || !historyCardId) setHistoryTarget(undefined);
  }, [view, historyCardId]);
  function openCardHistory(cardId: string) {
    if (pageKey && !accessLost && setView('changelog')) setHistoryTarget({ page: pageKey, cardId });
  }
  const [feedQuestion, setFeedQuestion] = useState<{ projectId: string; id: string }>();
  const resultPage = Boolean(pageKey && pageKey === resultsFor && !accessLost && (localSnapshot || shared));
  const besideResults = resultPage && resultChat && !!chatWindow.onSideChange;
  const chatVisible = chatDockOpen || besideResults;
  const selectionChat = useWhiteboardChatHost(
    !accessLost && !resultPage && view === 'whiteboard' ? pageKey : null,
    chatVisible && chatScope === 'private', () => {
      if (guards.current.chat && !guards.current.chat()) return false;
      setChatScope('private');
      setChatDockOpen(true);
      return true;
    }, () => setChatDockOpen(false));
  const wasDiscussingSelection = useRef(false);
  useLayoutEffect(() => {
    if (wasDiscussingSelection.current && !selectionChat.active && remoteBoard && !cloudChat && chatScope === 'private') {
      // A host without a private cloud channel must not silently switch to a public composer.
      setChatDockOpen(false);
      setChatScope('team');
    }
    wasDiscussingSelection.current = selectionChat.active;
  }, [selectionChat.active, chatScope, cloudChat, remoteBoard]);
  useLayoutEffect(() => {
    if (!cloudChat || chatScope !== 'private' || (!chatVisible && view !== 'chat')) setCloudQuestion(undefined);
  }, [cloudChat, chatScope, chatVisible, view]);
  const privateShown = chatScope === 'private' && (chatVisible || view === 'chat');
  useLayoutEffect(() => {
    setPrivatePage(page => !cloudChat ? null : privateShown ? pageKey : page === pageKey ? page : null);
  }, [cloudChat, privateShown, pageKey]);
  const feedVisible = chatScope === 'agents' && (chatVisible || view === 'chat') && !accessLost;
  const teamTarget = selectedWorkspace && selectedProject && !accessLost && (!remoteBoard || remoteMemberId)
    ? { workspaceId: selectedWorkspace, projectId: selectedProject, expectedMemberId: remoteMemberId } : null;
  const { away, close: closeReport } = useAway(accessLost || !selectedProject ? null : pageKey);
  const [reporting, setReporting] = useState(false);
  const feed = useAgentFeed(localSnapshot, teamTarget, language, feedVisible && !workTarget && !resultPage,
    resultPage || !!away || (feedVisible && !!workTarget), (chatVisible || view === 'chat') && !accessLost);
  const setup = useSetupHint(!selectedProject || accessLost ? null : !remoteBoard ? { projectId: selectedProject }
    : remoteMemberId ? { projectId: selectedProject, workspaceId: remoteBoard.workspaceId, memberId: remoteMemberId } : null, localSnapshot?.cards.length);
  const feedText = feedCopy(language);
  const [followUp, setFollowUp] = useState<string>();
  const [followRun, setFollowRun] = useState<ProjectChatRun>();
  useLayoutEffect(() => { setResultsFor(null); setFeedQuestion(undefined); setFollowUp(undefined); setFollowRun(undefined); }, [pageKey, accessLost]);
  const localChatReady = !!(localSnapshot && !localSnapshot.team && localLink && !localLink.error && !localLink.workspaceId);
  const feedScope = feed.pulse?.team;
  const reader = remoteMemberId ?? feedScope?.expectedMemberId;
  // A citation can cover its own conversation on a small screen. Only an explicit
  // close of that card may bring it back. A fresh launcher click still opens unread work.
  const citedCard = useRef<string | null>(null);
  useLayoutEffect(() => {
    citedCard.current = null;
  }, [selectedProject, selectedWorkspace, reader, connection?.memberId, accessLost]);
  useLayoutEffect(() => {
    if (view !== 'board' || resultPage || chatVisible || chatScope !== 'team' || creatingProject)
      citedCard.current = null;
  }, [view, resultPage, chatVisible, chatScope, creatingProject]);
  const visitTeamSource = useCallback((id: string | null, closed = false) => {
    const returning = closed && id !== null && citedCard.current === id;
    if (closed || id !== citedCard.current) citedCard.current = null;
    if (returning) setChatDockOpen(true);
    return returning;
  }, []);
  const workTeam = selectedWorkspace && selectedProject && reader && !accessLost && !feed.unavailable &&
    feedScope?.workspaceId === selectedWorkspace && feedScope.projectId === selectedProject && feedScope.expectedMemberId === reader
    ? { workspaceId: selectedWorkspace, projectId: selectedProject, expectedMemberId: reader } : undefined;
  function openTeamWork(cardId: string | null, draft?: string, runId?: string, intent?: 'revise' | 'why') {
    if (!workTeam || (guards.current.chat && !guards.current.chat())) return false;
    setChatCard(old => ({ cardId, token: (old?.token ?? 0) + 1, memberId: workTeam.expectedMemberId,
      workspaceId: workTeam.workspaceId, draft, runId, intent }));
    setChatScope('team');
    return true;
  }
  const unreadHere = teamUnread && !accessLost && teamUnread.projectId === selectedProject && teamUnread.workspaceId === selectedWorkspace &&
    (!remoteMemberId || teamUnread.memberId === remoteMemberId) ? teamUnread : null;
  /** Leads to the topic of the newest message, unless the person is already looking at it or keeps an unfinished text. */
  function openNewTeamMessage() {
    if (!unreadHere) return false;
    const shown = chatScope === 'team' && (chatVisible || view === 'chat');
    if (shown && (chatCard?.cardId ?? null) === unreadHere.topicCardId) return false;
    if (guards.current.chat && !guards.current.chat()) return true;
    if (resultPage) setResultChat(true);
    openTeamDiscussion(unreadHere);
    return true;
  }
  function askPrivately(message: string, run?: ProjectChatRun) {
    if (!localSnapshot || activeProjectId.current !== localSnapshot.project.id) return false;
    if (message) { setFollowUp(message.slice(0, 3600)); setFollowRun(run); }
    setChatCard(null); setChatScope('private');
    return true;
  }
  function openWorkItem(item: AgentFeedItem, intent: 'revise' | 'why') {
    if (!selectedProject || item.projectId !== selectedProject || item.superseded || item.canOpenCard === false) return;
    if (item.source === 'team') {
      if (item.runId) openTeamWork(item.cardId, undefined, item.runId, intent);
    } else if (localSnapshot && item.sessionId) {
      if (intent === 'why') askPrivately(workCopy(language)('why'), { cardId: item.cardId, sessionId: item.sessionId });
      else setWorkTarget({ cardId: item.cardId, sessionId: item.sessionId });
    }
  }
  function previewTime(text: string) {
    if (!localSnapshot || activeProjectId.current !== localSnapshot.project.id || !setView('workflows')) return false;
    setQueueCommand(old => ({ projectId: localSnapshot.project.id, text, token: (old?.token ?? 0) + 1 }));
    setChatDockOpen(false); setQueueNavigationToken(value => value + 1);
    return true;
  }
  function showFeed() {
    if (chatScope !== 'agents' && guards.current.chat && !guards.current.chat()) return false;
    if (!canCloseResults() || (!chatDockOpen && !setView('chat'))) return false;
    setResultsFor(null);
    setWorkTarget(undefined); setChatScope('agents');
    return true;
  }
  function openResults(start?: ResultStart) {
    if (!pageKey || accessLost || resultPage || focusOpenRoundEditor()) return;
    const active = document.activeElement;
    focusBeforeResults.current = active instanceof HTMLButtonElement ? active : null;
    setResultStart(start); setResultsFor(pageKey);
  }
  const showProject = () => openResults();
  const resultReturn = useRef<{ key: typeof pageKey; opener: HTMLElement | null; nav: HTMLElement | null } | null>(null);
  function closeResults() {
    setResultsFor(null);
    if (besideResults && guards.current.chat) setChatDockOpen(true);
    const previous = focusBeforeResults.current;
    focusBeforeResults.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('.project-result-view, .project-result-launcher')) return;
    // The active navigation item changes when results close. Its button is still a fallback on small screens.
    resultReturn.current = { key: pageKey, opener: previous,
      nav: document.querySelector<HTMLElement>('nav.side-nav button[aria-current="page"]') };
  }
  useLayoutEffect(() => {
    // The inline dialog hides the opener in .view-area until React has removed the dialog.
    const pending = resultReturn.current;
    if (resultPage || !pending) return;
    resultReturn.current = null;
    if (pending.key !== pageKey || accessLost) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('.project-result-launcher')) return;
    for (const target of [pending.opener, document.querySelector<HTMLElement>('.project-result-launcher'), pending.nav]) {
      if (!target?.isConnected || target.closest('[hidden], [inert]') || target.checkVisibility?.() === false) continue;
      target.focus();
      if (document.activeElement === target) break;
    }
  }, [resultPage, pageKey, accessLost]);
  function discussResults(rows: AgentFeedItem[], overview: boolean) {
    const first = rows[0];
    if (!first || first.projectId !== selectedProject) return;
    if (!overview && first.source === 'team') {
      setChatCard(current => ({ cardId: first.cardId, runId: first.runId, token: (current?.token ?? 0) + 1,
        workspaceId: selectedWorkspace, memberId: remoteMemberId }));
      setChatScope('team');
      return;
    }
    if (!localSnapshot) return;
    // This is an editable local draft. Never post a device report to a team topic.
    const context = rows.filter(row => row.projectId === localSnapshot.project.id && row.source === 'local')
      .map(row => [row.cardTitle.slice(0, 120) + ' (#' + row.cardId.slice(0, 6) + ')', row.agentName, row.label,
        row.at, row.report?.slice(0, overview ? 280 : 1800), row.checks, row.commit?.slice(0, 12),
        localSnapshot.columns.find(column => column.id === localSnapshot.cards.find(card => card.id === row.cardId)?.columnId)?.name,
        row.nextStep]
        .filter(Boolean).join(' · ')).join('\n');
    if (!context) return;
    setFollowRun(!overview && first.sessionId && localChatReady ? { cardId: first.cardId, sessionId: first.sessionId } : undefined);
    setFollowUp([feedText(overview ? 'followBrief' : 'follow'), feedText('quote'), context].join('\n\n').slice(0, 3600));
    setChatCard(null);
    setChatScope('private');
  }
  function goFromResults(next: () => boolean) {
    // setView closes results only after every leave guard accepts the navigation.
    if (next()) setChatDockOpen(false);
  }
  /** Something else fills the page or already speaks for the manager. */
  const covered = chatDockOpen || view === 'chat' || resultPage || creatingProject || searchOpen || !!identity.target || view === 'browser';
  function openSetup(kind: SetupHintKind) {
    if (!(kind === 'signin' ? setView('agents') : kind === 'repository' ? setView('team') : openSettings(remoteBoard ? 'agents' : 'rights', settingTargets[kind]))) return;
    setResultsFor(null);
    if (!chatWindow.onSideChange) setChatDockOpen(false);
  }
  function openFeedCard(id: string, requestId?: string) {
    if (openProjectCard(id, requestId)) {
      setResultsFor(null);
      if (!chatWindow.onSideChange) setChatDockOpen(false);
    }
  }
  function openFeedQuestion(id: string) {
    goFromResults(() => {
      if (!localSnapshot || !setView('decisions')) return false;
      setFeedQuestion({ projectId: localSnapshot.project.id, id });
      return true;
    });
  }
  const showWorkItem = localChatReady || workTeam ? (item: AgentFeedItem, intent: 'why' | 'revise') => {
    if (resultPage && chatWindow.onSideChange) {
      if (guards.current.chat && !guards.current.chat()) return;
      setResultChat(true); setWorkTarget(undefined); setChatScope('agents');
      openWorkItem(item, intent);
    } else if (showFeed()) openWorkItem(item, intent);
  } : undefined;
  // A new team board has no private source text. Open an editable team draft, exactly as if typed.
  function planFromBoard(message: string) {
    if (!remoteBoard) return openPrivatePrompt(message);
    if (!remoteMemberId || accessLost || activeTeamProject?.archived || (guards.current.chat && !guards.current.chat())) return false;
    openCardChat(null, 'team', '@Manager ' + message);
    return true;
  }
  function openPrivatePrompt(message: string) {
    if (remoteBoard && !cloudChat) {
      if (!openTeamWork(null, message)) return false;
      setChatDockOpen(true);
      return true;
    }
    if (chatScope !== 'private' && guards.current.chat && !guards.current.chat()) return false;
    if (remoteBoard) {
      if (!remoteMemberId) return false;
      setCloudQuestion({ workspaceId: remoteBoard.workspaceId, projectId: remoteBoard.projectId, memberId: remoteMemberId, question: { text: message } });
      setChatScope('private');
    } else if (!askPrivately(message)) return false;
    chatWindow.onBoardDiscussion();
    setChatDockOpen(true);
    return true;
  }
  function openRunPrompt(run: PromptRun, message: string) {
    if (run.sessionId) {
      if (draftConflict.current?.(run.cardId, message)) return 'occupied' as const;
      if (chatScope !== 'agents' && guards.current.chat && !guards.current.chat()) return false;
      setWorkTarget({ cardId: run.cardId, sessionId: run.sessionId, text: message }); setChatScope('agents');
    } else if (!openTeamWork(run.cardId, message, run.runId, 'revise')) return false;
    chatWindow.onBoardDiscussion();
    setChatDockOpen(true);
    return true;
  }
  const promptScope = localChatReady && localSnapshot ? { projectId: localSnapshot.project.id }
    : remoteBoard && remoteMemberId ? { projectId: remoteBoard.projectId, team: { workspaceId: remoteBoard.workspaceId, expectedMemberId: remoteMemberId } }
      : workTeam && { projectId: workTeam.projectId, team: { workspaceId: workTeam.workspaceId, expectedMemberId: workTeam.expectedMemberId } };
  // Like the pause button, the prompts sit with the board's own actions there and in the top bar everywhere else.
  const quickPrompts = (onBoard: boolean) => selectedProject && (view === 'board' && !resultPage) === onBoard ? <QuickPrompts key={'prompts:' + pageKey}
    language={language} scope={promptScope} project={remoteBoard?.projectName ?? currentProjectName ?? ''} labelled={onBoard}
    disabled={accessLost} publicDraft={Boolean(remoteBoard && !cloudChat)} cards={localSnapshot?.cards.filter(card => !card.archivedAt).map(card => card.title)}
    runs={feed.items.filter(item => item.projectId === selectedProject && item.state === 'running' && !item.superseded && item.canOpenCard !== false &&
      (item.source === 'local' ? localChatReady && item.sessionId : workTeam && item.runId))
      .map(item => ({ key: item.id, cardId: item.cardId, sessionId: item.source === 'local' ? item.sessionId : undefined, runId: item.runId,
        agent: item.agentName, card: item.cardTitle }))}
    onManager={openPrivatePrompt} onRun={openRunPrompt} /> : null;
  const feedbackScope = remoteBoard ? accessLost ? undefined : extensionProject : localSnapshot ? { projectId: localSnapshot.project.id } : undefined;
  function openTaskPlan(goal: string) {
    if (!pageKey || accessLost || !setView('ideas')) return false;
    setStarterGoal({ page: pageKey, goal });
    return true;
  }
  // An empty board resumes the same unsent draft as the welcome page. Chat remains a separate choice.
  const firstPlan = {
    openDraft: taskPlanningAvailable() && (remoteBoard || !localSnapshot?.team) ? () => openTaskPlan('') : undefined,
    waiting: !remoteBoard && localSnapshot ? waitingTasks(localSnapshot.project.id) : 0,
    discuss: planFromBoard,
  };
  const starterPlan = starterGoal && starterGoal.page === pageKey && !accessLost
    ? { goal: starterGoal.goal, firstProject: starterGoal.firstProject, consumed: () => setStarterGoal(undefined) } : undefined;
  const showStarter = feedbackScope && !activeTeamProject?.archived ? () => setStarterPage(pageKey) : undefined;
  const feedbackColumns = localSnapshot && [...localSnapshot.columns].sort((a, b) => a.position - b.position)
    .map(column => ({ id: column.id, name: column.name, starts: column.autoStart || queueTakesFrom(localSnapshot.queue.state, column) }));
  const settings = { language, onLanguageChange: setLanguage, theme, onThemeChange: setTheme, onNavigate: setView, initialSection: settingsTarget.section, initialTarget: settingsTarget.target };
  const common = {
    create: () => (shared || localSnapshot) && <CreationPage
      source={shared ? { team: shared } : { local: { projectId: localSnapshot!.project.id, host: localLink?.workspaceId, cards: localSnapshot!.cards } }}
      onOpenCard={openProjectCard} onOpenAgents={() => setView('agents')} language={language} />,
    // The persistent chat host below also holds unsent messages while docked.
    chat: () => null,
    team: () => <>
      {!projectId && !remoteBoard && !teamProjects.projects.length &&
        <div className="first-run-settings-back"><button className="text-button" type="button" disabled={teamEntryBusy} onClick={() => setView('board')}>{ui('backToStart')}</button></div>}
      {localLink?.error ? <p className="inline-error" role="alert">{localLink.error}</p> : collaboration('team')}
    </>,
    browser: () => <BrowserView active={!resultPage && !creatingProject && !searchOpen && (!chatDockOpen || chatWindow.side)} shared={Boolean(shared)} snapshot={localSnapshot} owner={browserOwner}
      onOpenCard={localSnapshot ? async (id) => { await refresh(); navigateToEntity('card', id); } : undefined}
      onOpenSettings={localSnapshot ? () => openSettings('browser') : undefined} />,
    calendar: () => localLink?.error ? <p className="inline-error" role="alert">{localLink.error}</p> : <>
      {selectedProject && selectedWorkspace && <nav className="calendar-mode" aria-label={text.calendarView}>
        <button type="button" aria-pressed={!calendarTasks} onClick={() => setCalendarTasks(false)}>{text.events}</button>
        <button type="button" aria-pressed={calendarTasks} onClick={() => { if (!calendarTasks && canLeaveCurrentView()) setCalendarTasks(true); }}>{text.tasksAndRuns}</button>
      </nav>}
      {selectedWorkspace && !calendarTasks ? collaboration('calendar')
        : shared ? <TeamProjectCalendarView {...shared} onOpenCard={openProjectCard} />
        : localSnapshot && <ProjectCalendarView snapshot={localSnapshot} onOpenCard={openProjectCard} registerLeaveGuard={register.calendar} />}
    </>,
  };

  function connectedViews(target: NonNullable<typeof shared>): ProjectViews {
    const scope = { workspaceId: target.workspaceId, projectId: target.projectId, expectedMemberId: target.expectedMemberId };
    const focus = teamWorkflowFocus?.workspaceId === scope.workspaceId && teamWorkflowFocus.projectId === scope.projectId
      && teamWorkflowFocus.memberId === scope.expectedMemberId ? teamWorkflowFocus : null;
    const source = !accessLost && target.focusWorkflow?.memberId === scope.expectedMemberId ? target.focusWorkflow : undefined;
    const openAgents = () => setView('agents');
    const proofCardId = !accessLost && teamProofFocus?.workspaceId === scope.workspaceId &&
      teamProofFocus.projectId === scope.projectId && teamProofFocus.memberId === scope.expectedMemberId
      ? teamProofFocus.cardId : undefined;
    return {
      ...common,
      board: () => <RemoteTeamBoardView {...target} onSourceCard={visitTeamSource} language={language} prompts={quickPrompts(true)} onStarterPack={showStarter} teamReviewFocus={teamReviewFocus} teamPresence={teammates}
        onRefused={teamProjects.refresh} onOpenHistory={openCardHistory}
        onReturnToWorkflow={source && target.focusCardId ? cardId => {
          if (cardId === target.focusCardId) showTeamWorkflow(source.planId, source.memberId, cardId);
        } : undefined}
        firstPlan={firstPlan} onOpenAgents={openAgents} onOpenProjectSettings={() => openSettings('agents')}
        registerLeaveGuard={register.board}
        onOpenDesignProofs={!scope.expectedMemberId || accessLost ? undefined : (cardId, memberId) => {
          if (!accessLost && memberId === scope.expectedMemberId && setView('design'))
            setTeamProofFocus({ workspaceId: scope.workspaceId, projectId: scope.projectId, cardId, memberId });
        }}
        onOpenChat={(id, draft) => openCardChat(id, 'team', draft)} talk={(cardId, active, openChat) => <Suspense fallback={<p role="status">{text.loadingTeamChat}</p>}>
          <TeamProjectChatPane key={cardId} projectId={scope.projectId} remoteWorkspaceId={scope.workspaceId} expectedWorkspaceId={scope.workspaceId}
            expectedMemberId={scope.expectedMemberId} active={active && !accessLost} onlyCard={cardId} onOpenChat={openChat}
            viewers={navigationPresence?.members} onAskPrivately={cloudChat ? askManager : undefined} onDeviceManager={openTeamManager} />
        </Suspense>} onOpenBrowser={() => setView('browser')} onOpenWhiteboard={() => showWhiteboard()}
        onTeam={(nodeId) => { if (nodeId) showWhiteboard(nodeId); else setView('team'); }} />,
      ideas: () => <SharedIdeasView {...scope} starterPlan={starterPlan} refreshed={teamEpoch} onOpenAgents={openAgents} registerLeaveGuard={register.ideas} onOpenWhiteboard={showWhiteboard} onOpenCard={openProjectCard} />,
      whiteboard: () => collaboration('whiteboard'),
      workflows: () => <TeamWorkflowView key={focus?.token} {...scope} initialPlanId={focus?.planId} initialCardId={focus?.cardId}
        onOpenCard={openProjectCard} registerLeaveGuard={register.workflows}
        onOpenWorkflowCard={!scope.expectedMemberId || accessLost ? undefined : (cardId, planId) => {
          if (scope.expectedMemberId && scope.expectedMemberId === remoteMemberId)
            openProjectCard(cardId, undefined, false, { planId, memberId: scope.expectedMemberId });
        }}
        onOpenAgents={openAgents} onOpenDecisions={() => setView('decisions')} />,
      decisions: () => collaboration('reviews'),
      memory: () => <div className="standard-page"><div className="view-header"><h2>{text.teamMemory}</h2></div>
        <TeamMemoryView {...scope} withMap onOpenCard={openProjectCard} onAsk={cloudChat ? openPrivatePrompt : undefined}
          registerLeaveGuard={register.memory} />
      </div>,
      design: () => <SharedDesignView {...scope} initialProofCardId={proofCardId} onOpenCard={openProjectCard} onOpenAgents={openAgents} registerLeaveGuard={register.design} />,
      milestones: () => <TeamMilestonesView {...scope} onOpenCard={openProjectCard} />,
      activity: () => collaboration('activity'),
      usage: () => collaboration('usage'),
      changelog: () => <TeamChangelogView {...scope} cardId={historyCardId} onOpenCard={openProjectCard} />,
      agents: () => <SharedAgentView {...scope} libraryTarget={libraryTarget} onOpenConversation={setView} onNavigate={setView} onOpenManager={openTeamManager} />,
      terminal: () => <TeamTerminalView {...scope} onOpenTeam={() => setView('team')} onOpenAgents={openAgents}
        projects={teamProjects.projects} onOpenProject={project => chooseSharedProject(project, 'terminal')} />,
      settings: () => <ProjectSettingsView key={settingsTarget.key} {...settings} sharedProject={{ ...scope, projectName: target.projectName }}
        onOpenAgents={openAgents} onOpenTeam={() => setView('team')} onOpenWorkflows={() => setView('workflows')} />,
    };
  }

  function localViews(snapshot: ProjectSnapshot): ProjectViews {
    // One view with two sections, so a run that is open stays open and a chosen agent stays chosen.
    const history = (section: 'activity' | 'usage') => <ActivityView section={section} onSection={setView} snapshot={snapshot} openSession={navigationTarget?.kind === 'session' ? navigationTarget : null} onSessionClosed={() => setNavigationTarget((old) => old?.kind === 'session' ? null : old)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenWorkflow={(id) => navigateToEntity('workflow', id)} onSaveSessionAsNote={saveSessionAsNote}
      workspaceId={localLink?.workspaceId} onOpenTeamRun={({ cardId, runId, memberId }) => selectedWorkspace &&
        openTeamDiscussion({ workspaceId: selectedWorkspace, projectId: snapshot.project.id, memberId, topicCardId: cardId, runId })} />;
    return {
      ...common,
      board: () => <BoardView onSourceCard={visitTeamSource} onReturnToWorkflow={id => navigateToEntity('workflow', id)} firstPlan={firstPlan} onOpenAgents={() => setView('agents')} onOpenProjectSettings={() => openSettings('rights')} prompts={quickPrompts(true)} onStarterPack={showStarter} onTeamCardChanged={refresh} teamReviewFocus={teamReviewFocus} key={snapshot.project.id} snapshot={snapshot} mutate={mutate} openCard={navigationTarget?.kind === 'card' ? navigationTarget : null} decisionCount={decisionStatus?.count ?? null} decisionHasMore={decisionStatus?.hasMore} onNavigate={setView} onOpenQueue={navigateToQueue} onOpenIdea={(id) => { setIdeaOpenId(id); setView('ideas'); }} onOpenWhiteboard={(nodeId) => { setWhiteboardOpenNodeId(nodeId); setView('whiteboard'); }} onOpenDesignOverview={() => { setDesignCardId(null); setView('design'); }} onOpenDesign={(cardId) => { setDesignCardId(cardId); setView('design'); }} onOpenBrowser={() => setView('browser')} onOpenQaReport={navigateToQaReport} language={language} resumeTaskDraft={taskDraftReturn?.projectId === snapshot.project.id ? taskDraftReturn.draft : null} onResumeTaskDraftConsumed={() => setTaskDraftReturn(null)} onTaskDraftOpenAgents={(draft) => { setTaskDraftReturn({ projectId: snapshot.project.id, draft }); setView('agents'); }}
        registerLeaveGuard={register.board}
        teamPresence={navigationPresence?.projectId === projectId && navigationPresence.workspaceId === selectedWorkspace ? navigationPresence.members : []}
        onOpenTeamCard={selectedWorkspace ? (id) => openCardChat(id, 'team') : undefined}
        onOpenHistory={openCardHistory}
        onOpenWorkChat={localChatReady ? id => {
          if (guards.current.chat && !guards.current.chat()) return;
          setWorkTarget({ cardId: id }); chatWindow.onBoardDiscussion(); setChatScope('agents'); setChatDockOpen(true);
        } : undefined} onOpenPrivateChat={(id) => openCardChat(id, 'private')} />,
      ideas: () => <IdeasView starterPlan={starterPlan} key={snapshot.project.id} snapshot={snapshot} onPlanApplied={refresh} mutate={mutate} workspaceId={localLink?.workspaceId} onOpenCard={(id) => navigateToEntity('card', id)} onOpenAgents={() => setView('agents')} onOpenWhiteboard={(nodeId) => {
        // IdeasView already checks unsaved text before this explicit action. Placement finishes while its save is still busy.
        setWhiteboardOpenNodeId(nodeId); currentView.current = 'whiteboard'; setCurrentView('whiteboard');
          }} openIdeaId={ideaOpenId} openPlacement={ideaPlacementDraft?.projectId === snapshot.project.id && ideaPlacementDraft.ideaId === ideaOpenId ? ideaPlacementDraft.placement : null} onIdeaOpened={() => { setIdeaOpenId(null); setIdeaPlacementDraft(null); }} onNavigate={setView} registerLeaveGuard={register.ideas} language={language} />,
      activity: () => history('activity'),
      usage: () => history('usage'),
      changelog: () => <ChangelogView key={snapshot.project.id} projectId={snapshot.project.id} cardTitles={snapshot.cards} cardId={historyCardId}
        onOpenCard={(id) => navigateToEntity('card', id)} onOpenQaReport={navigateToQaReport} onOpenSession={(id) => void openSessionFromMemory(id)} />,
      workflows: () => <WorkflowView snapshot={snapshot} mutate={mutate} onOpenWorktree={openCardTarget} onShowProject={accessLost ? undefined : () => openResults({ tab: 'project' })}
        onOpenProfile={snapshot.team || accessLost ? undefined : (workflowId, agentId) => {
          if (snapshot.project.id !== activeProjectId.current || !setView('agents')) return;
          setWorkflowProfile({ projectId: snapshot.project.id, workflowId, agentId });
        }}
        onOpenStepSession={(id, workflowId) => void openSessionFromMemory(id, workflowId)}
        onOpenStepCard={(id, workflowId, target) => openCardTarget(id, target, undefined, workflowId)} onQuestion={openFeedQuestion} registerLeaveGuard={register.workflows} openWorkflow={navigationTarget?.kind === 'workflow' ? navigationTarget : null} openPlan={openPlan} queueCommand={queueCommand?.projectId === snapshot.project.id ? queueCommand : null} onQueueCommandHandled={() => setQueueCommand(null)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenSession={(id) => void openSessionFromMemory(id)} language={language} />,
      decisions: () => <DecisionInbox mutate={mutate} onOpenNote={(id) => navigateToEntity('note', id)} onOpenRules={navigateToQueue} focusQuestion={feedQuestion?.projectId === snapshot.project.id ? feedQuestion.id : undefined} onFocusConsumed={() => setFeedQuestion(undefined)} teamReviews={selectedWorkspace && collaboration('reviews')} snapshot={snapshot} onOpenWorkflow={(id) => navigateToEntity('workflow', id)} onOpenQueue={() => setView('board')} onOpenSession={(id) => void openSessionFromMemory(id)} onOpenCard={(id) => navigateToEntity('card', id)} onOpenDiffComment={navigateToDiffComment} onOpenQaReport={navigateToQaReport} onOpenPlan={(id) => { if (setView('workflows')) setOpenPlan((old) => ({ id, token: (old?.token ?? 0) + 1 })); }} onAcknowledgeSession={(id) => void acknowledgeInterruptedSession(id)} onRetryQueueCard={(input) => mutate(() => window.studio.retryQueueCard(input))} onOpenGlobalItem={openGlobalItem} onOpenTeamPlanRequest={async (target) => { if (await openTeamTarget(target, 'decisions')) setTeamFocusRequest(target); }} />,
      whiteboard: () => <WhiteboardView snapshot={snapshot} mutate={mutate} openNodeId={whiteboardOpenNodeId} sketch={sketchHandoff.sketch} onSketchClosed={sketchHandoff.close} onOpenCard={(id) => navigateToEntity('card', id)} onOpenIdea={(id) => { if (setView('ideas')) setIdeaOpenId(id); }} onOpenAgents={() => setView('agents')} registerLeaveGuard={register.whiteboard} />,
      memory: () => <MemoryView key={snapshot.project.id} workspaceId={localLink?.workspaceId} registerLeaveGuard={register.memory} snapshot={snapshot} mutate={mutate} openNote={navigationTarget?.kind === 'note' ? navigationTarget : null} onOpenSession={(id) => void openSessionFromMemory(id)} onOpenCard={(id) => navigateToEntity('card', id)} onAsk={promptScope ? openPrivatePrompt : undefined} />,
      milestones: () => <MilestonesView key={snapshot.project.id} projectId={snapshot.project.id} />,
      agents: () => <>{taskDraftReturn?.projectId === snapshot.project.id ? <div className="first-run-settings-back"><button className="secondary-button" type="button" onClick={() => setView('board')}>{text.backToDraft}</button></div> : null}<AgentView libraryTarget={libraryTarget} snapshot={snapshot} mutate={mutate}
        fromWorkflow={!snapshot.team && !accessLost && workflowProfile?.projectId === snapshot.project.id
          && snapshot.workflows.some(flow => flow.projectId === snapshot.project.id && flow.id === workflowProfile.workflowId)
          ? { agentId: workflowProfile.agentId, back: () => navigateToEntity('workflow', workflowProfile.workflowId) } : undefined}
        onOpenConversation={target => {
        if (setView(target) && target === 'design') setStartDesignChat(true);
      }} onOpenBrowserSettings={() => openSettings('browser')} /></>,
      settings: () => <ProjectSettingsView project={snapshot.project} teamLinked={Boolean(localLink?.workspaceId)} language={language} onLanguageChange={setLanguage} key={settingsTarget.key} initialSection={settingsTarget.section} initialTarget={settingsTarget.target} onOpenAgents={() => setView('agents')} onAgentsChanged={() => void refresh().catch(() => undefined)} onNavigate={setView} theme={theme} onThemeChange={setTheme}
        agentRoles={{ snapshot, editColumn: (column, agents) => <ColumnAgentSettings key={column.id} column={column} agents={agents} mutate={mutate} language={language} /> }} />,
      terminal: () => <CommandTerminalView key={snapshot.project.id} projectId={snapshot.project.id} projectPath={snapshot.project.path} columns={snapshot.columns} onOpenCard={async (card) => { await refresh(); navigateToEntity('card', card.id); }} />,
      design: () => <DesignInspectionView key={snapshot.project.id} projectId={snapshot.project.id} workspaceId={localLink?.workspaceId}
        registerLeaveGuard={register.design} onOpenAgents={() => setView('agents')} active={!resultPage && !creatingProject && !searchOpen} cards={snapshot.cards} startCardId={designCardId} startChat={startDesignChat} onOpenQaSetup={navigateToQaSetup} onOpenQaReport={navigateToQaReport} columns={snapshot.columns} queueState={snapshot.queue.state} onOpenCard={async (id) => { await refresh(); navigateToEntity('card', id); }} onCreated={refresh} />,
    };
  }

  function projectPage() {
    if (loading || resuming || (resolvingTeam && (view === 'team' || view === 'calendar'))) {
      return <div className="content-message">{ui('loadingProjects')}</div>;
    }
    const routes = shared ? connectedViews(shared) : localSnapshot ? localViews(localSnapshot) : null;
    if (routes && view === 'chat') return null;
    const render = routes?.[view] ?? (view === 'team' || view === 'browser' || view === 'calendar' ? common[view]
      : !projectId && view === 'settings' ? () => <>
        <div className="first-run-settings-back"><button className="secondary-button" type="button" onClick={() => setView('board')}>{ui('backToStart')}</button></div>
        <ProjectSettingsView key={settingsTarget.key} {...settings} />
      </> : undefined);
    if (render) {
      const title = shared ? sharedViewName(view, language) : viewName(view, language);
      return <div className="view-area" ref={viewAreaRef} key={pageKey}>
        <ProjectHistoryNavigation view={view} language={language} onView={setView}
          cardId={historyCardId} onClearCard={() => setHistoryTarget(undefined)} />
        <ViewBoundary about={view} place={{ view: title }}>
          <Suspense fallback={<div className="content-message" role="status">{text.loadingView(title)}</div>}>
            {render()}
          </Suspense>
        </ViewBoundary>
      </div>;
    }
    if (projectId) return <div className="content-message">{ui('loadingWorkspace')}</div>;
    return teamProjects.projects.length ? <SharedLanding title={text.sharedProjects} projects={teamProjects.projects}
      choose={chooseSharedProject} local={() => setCreatingProject(true)} /> : <Welcome local={idea => {
        setStartIdea(idea); setNewProject({ name: '', path: '' }); setCreatingProject(true);
      }} join={() => setView('team')}
      onImport={() => void previewProjectPackage()} signedOut={Boolean(identity.ended)} />;
  }

  const pauseLabel = snapshot?.runPause.state === 'paused' ? ui('resumeProject') : snapshot?.runPause.state === 'requested' ? ui('pauseRequested') : ui('pauseProject');
  const welcoming = !loading && !resuming && !selectedProject && !teamProjects.projects.length && view === 'board';
  return <UiLanguageContext.Provider value={language}>
  <CanReload.Provider value={reload.canReload}>
  <SharedProject.Provider value={Boolean(snapshot?.team)}>
  <WhiteboardChat.Provider value={selectionChat.bridge}>
  <ReviewFollowupProvider>
  <AgentIdentityProvider agents={localSnapshot?.agents ?? []} sessions={localSnapshot?.sessions}>
  <AccountActions.Provider value={{ open: target => {
    setJoinRequested(false);
    identity.open(target);
  }, personal: identity.personal, plan: cloudPlan }}>
  <LanguageSuggestion language={language} onChange={setLanguage} />
  <div className={'app-shell' + (welcoming ? ' is-welcome' : '')} onInputCapture={reload.onInputCapture}>
    <TeamPresenceReporter projectId={selectedWorkspace ? selectedProject ?? null : null}
      workspaceId={selectedWorkspace ?? null} view={reportedView(view)} />
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark"><BranchloomMark /></span>
        <div className="brand-name"><strong>Branchloom</strong>
          {showCloud && <span className="brand-cloud"><Cloud size={14} aria-hidden="true" />Cloud</span>}
        </div>
        <AppVersion language={language} />
      </div>
      {projects.length || remoteBoard || teamProjects.projects.length ? <div className="sidebar-projects">
        <span className="side-section-title">{ui('project')}</span>
        <ProjectSwitcher projects={projects} projectId={projectId} organization={projectOrganization} language={language} {...sharedSwitcher}
          onSelect={chooseLocalProject} onOrganizationChange={setProjectOrganization} onError={setError} />
        <ToolbarMenu className="project-actions" listClassName="project-actions-menu"
          summary={<><FolderCog size={16} aria-hidden />{ui('projectActions')}<ChevronDown size={14} aria-hidden /></>}>
          {projectProfile && <ProjectDetailsButton editable={canChangeProfile} onOpen={() => setProjectDetailsOpen(true)} />}
          {selectedProject && <button type="button" onClick={() => setExtensionsOpen(true)}><Puzzle size={15} aria-hidden /> {extensionsLabel[language]}<MissingExtensions shared={sharedExtensions} language={language} /></button>}
          <button type="button" onClick={() => identity.open({ page: 'teams' })}><Cloud size={15} aria-hidden /> {accountText(language)('teams')}</button>
          <button type="button" onClick={() => setCreatingProject(true)}><Plus size={15} aria-hidden /> {ui('addFolder')}</button>
          <button type="button" onClick={() => void previewProjectPackage()}><Upload size={15} aria-hidden /> {ui('importPackage')}</button>
          <button type="button" disabled={!projectId} onClick={() => void exportProjectPackage()}><Download size={15} aria-hidden /> {ui('exportProject')}</button>
        </ToolbarMenu>
      </div> : null}
      {/* The source Electron smoke still drives this non-interactive selector while its UI scripts migrate. */}
      {!loading && <select id="project-select" hidden aria-hidden="true" tabIndex={-1} value={projectId ?? ''} onChange={(event) => chooseLocalProject(event.target.value || null)}>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>}
      {projectId ? <WorkspaceNavigation onResults={accessLost ? undefined : showProject} resultsActive={resultPage} activeView={view} language={language} decisionCount={decisionStatus?.count ?? null} decisionHasMore={decisionStatus?.hasMore} onView={setView} onOpenCard={(id) => navigateToEntity('card', id)} status={projectNavigationStatus(localSnapshot, projectId)} teammates={teammates} /> : remoteBoard && remoteBoard.projectId ?
        <SharedProjectNavigation onResults={accessLost ? undefined : showProject} resultsActive={resultPage} activeView={view} language={language} teammates={teammates} onView={setView} />
        : <button type="button" className="nav-item" onClick={() => setView('team')}>{ui('openTeam')}</button>}
      {selectedProject && <DeviceRunsLink language={language} onOpen={() => setDeviceRunsOpen(true)} />}
    </aside>

    {extensionsOpen && <ExtensionCatalog language={language} project={extensionProject} projectName={placeName ?? undefined} shared={sharedExtensions} onClose={() => setExtensionsOpen(false)}
      onOpenCard={cardId => { if (openProjectCard(cardId)) setExtensionsOpen(false); }}
      manager={cloudChat && !activeTeamProject?.archived}
      onManage={(remoteBoard || localSnapshot) && !accessLost ? target => {
        if (setView('agents')) {
          setWorkflowProfile(undefined);
          setLibraryTarget(target);
          setExtensionsOpen(false);
        }
      } : undefined} />}
    {projectDetailsOpen && projectProfile && <ProjectDialog key={projectScopeKey(projectProfile)} scope={projectProfile}
      name={remoteBoard?.projectName ?? currentProjectName ?? ''} editable={canChangeProfile} close={() => setProjectDetailsOpen(false)} />}
    {deviceRunsOpen && <DeviceRunsDialog language={language} onClose={() => setDeviceRunsOpen(false)}
      onOpen={target => { setDeviceRunsOpen(false); openGlobalItem(target); }} />}
    <main className="main-area">
      <header className={projectId || remoteBoard ? view === 'board' ? 'topbar topbar-board' : 'topbar topbar-context' : 'topbar'}>
        <div className="topbar-title">{welcoming && <div className="welcome-brand"><BranchloomMark />Branchloom
          {showCloud && <span className="brand-cloud"><Cloud size={14} aria-hidden="true" />Cloud</span>}</div>}<h1>{placeName ? <><span>{placeName}</span><span className="topbar-breadcrumb-divider" aria-hidden="true">/</span>{resultPage ? resultPreviewCopy(language)('title') : sharedViewName(view, language)}</> : view === 'team' ? viewName('team', language) : view === 'settings' ? ui('settings') : ui('start')}</h1></div>
        <div className="topbar-actions">
          {selectedProject && <div className={searchOpen ? 'topbar-search-slot is-open' : 'topbar-search-slot'}>
            <button ref={searchButtonRef} className="search-trigger" type="button" title={ui('searchProject') + (searchKeys[0] ? ` (${comboLabel(searchKeys[0], language)})` : '')}
              aria-label={ui('searchProject')} aria-expanded={searchOpen} disabled={!searchable} onClick={openSearch}>
              <Search size={16} />
              <span className="search-full-label">{ui('searchPlaceholder')}</span>
              <span className="search-compact-label" aria-hidden="true">{ui('searchShort')}</span>
              <ShortcutKeys id="search" language={language} />
            </button>
            {searchOpen && (shared ? <TeamSearchPalette {...shared} onClose={closeSearch} onOpenWorkflow={showTeamWorkflow}
              onOpenCard={openProjectCard} onOpenWhiteboard={showWhiteboard} onOpenCalendar={showCalendar} />
              : localSnapshot && <SearchPalette snapshot={localSnapshot} onClose={closeSearch} onNavigate={navigateToResult} />)}
          </div>}
          {projectId && view !== 'board' ? <button className="project-pause-button" type="button"
            title={snapshot?.runPause.state === 'paused' ? pauseLabel : pauseLabel + ': ' + boardLabels(language)('pauseHint')} aria-label={pauseLabel} disabled={!snapshot || snapshot.project.id !== projectId || snapshot.runPause.state === 'requested'} onClick={() => snapshot && void mutate(() => window.studio.setProjectRunPause({ projectId: snapshot.project.id, paused: snapshot.runPause.state === 'active' }))}>{snapshot?.runPause.state === 'paused' ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}<span>{pauseLabel}</span></button> : null}
          {selectedProject && (localSnapshot || shared) && !accessLost && <button type="button" className="project-result-launcher" aria-haspopup="dialog" aria-expanded={resultPage}
            onClick={resultPage ? () => { if (canCloseResults()) closeResults(); } : showProject}
            title={resultPage ? viewName(view, language) : feedText('project')} aria-label={resultPage ? viewName(view, language) : feedText('project')}>
            <PanelsTopLeft size={16} aria-hidden /><span>{resultPage ? viewName(view, language) : feedText('project')}</span>
          </button>}
          {selectedProject && <ProjectChatLauncher language={language} team={teamUnread?.count ?? 0} mentions={teamUnread?.mentions} reports={feed.unread} expanded={view === 'chat' || chatVisible}
            disabled={!remoteBoard && (!snapshot || snapshot.project.id !== projectId)} onClick={() => {
              if (openNewTeamMessage()) return;
              if (chatVisible) closeChat();
              else if (resultPage && chatWindow.onSideChange) { setResultChat(true); if (!guards.current.chat) setChatScope('agents'); }
              // In a team the agents speak in the conversation of the team, and their questions are answered there.
              else if (feed.unread && !guards.current.chat && remoteBoard) { if (setView('chat')) setChatScope('team'); }
              else if (feed.unread && !guards.current.chat) showFeed();
              else setView('chat');
            }} />}
          <NotificationCenter language={language} activeProjectId={navigationProjectId} onOpenItem={openGlobalItem} onOpenSettings={() => openSettings('notices')} onTeamUnread={setTeamUnread}
            teamsReady={!teamProjects.loading}
            completedWork={hasCompletedWork(localSnapshot)}
            reminderAccount={connection && !accessLost ? { workspaceId: connection.workspaceId, memberId: connection.memberId } : null}
            onOpenInbox={() => setView('decisions')} onOpenTeamDiscussion={async (target) => {
              if (!await openTeamTarget(target, 'team')) return;
              setTeamFocusDiscussion((current) => ({ ...target, token: (current?.token ?? 0) + 1 }));
            }} onOpenTeamCalendar={async (target) => {
              if (!await openTeamTarget(target, 'calendar')) return;
              setCalendarTasks(false);
              setTeamCalendarFocus((current) => ({ ...target, token: (current?.token ?? 0) + 1 }));
            }} onOpenTeamCard={async (target) => {
              const route = await openTeamTarget(target, 'board');
              if (!route) return;
              setTeamReviewFocus(null);
              if (route === 'shared') setRemoteBoard(current => current?.workspaceId === target.workspaceId && current.projectId === target.projectId
                ? { ...current, focusCardId: target.cardId, focusWorkflow: undefined, focusToken: (current.focusToken ?? 0) + 1 } : current);
              else setNavigationTarget((old) => ({ kind: 'card', id: target.cardId, token: (old?.token ?? 0) + 1 }));
            }} />
          {selectedProject && <TerminalLauncher language={language} projectId={projectId} shared={remoteBoard}
            current={view === 'terminal' && !resultPage} disabled={accessLost} onOpen={() => setView('terminal')} />}
          {feedbackScope && <FeedbackRound key={'feedback:' + pageKey} scope={feedbackScope} columns={feedbackColumns ?? undefined} disabled={teamEntryBusy} open={feedbackOpen} onOpen={setFeedbackOpen} onOpenCard={openFeedCard}
            onVoiceSettings={() => openSettings('voice')} onCreated={message => { setNotice(message); setTeamEpoch(value => value + 1); void refresh().catch(reason => setError(messageOf(reason))); }} />}
          {feedbackScope && <StarterPack onStudio={() => !accessLost && openSettings(remoteBoard ? 'agents' : 'rights', settingTargets.studio)} onPlanWithManager={openTaskPlan} key={'starter:' + pageKey} scope={feedbackScope} shared={sharedExtensions} open={starterPage === pageKey} onOpen={open => setStarterPage(open ? pageKey : null)}
            onExtensions={() => setExtensionsOpen(true)} onChanged={message => { if (message) setNotice(message); setTeamEpoch(value => value + 1); void refresh().catch(reason => setError(messageOf(reason))); }} />}
          {quickPrompts(false)}
          <HeaderTools language={language} active={!!selectedProject}>
            {selectedProject && <>
              <button type="button" disabled={accessLost} aria-current={view === 'agents' && !resultPage ? 'page' : undefined}
                onClick={() => setView('agents')} aria-label={viewName('agents', language)}><Bot size={17} aria-hidden />{viewName('agents', language)}</button>
              <button type="button" disabled={accessLost} aria-current={view === 'browser' && !resultPage ? 'page' : undefined}
                onClick={() => setView('browser')} aria-label={viewName('browser', language)}><Globe2 size={17} aria-hidden />{viewName('browser', language)}</button>
              {projectProfile && <ProjectDetailsButton className="mobile-extensions" size={17} editable={canChangeProfile} onOpen={() => setProjectDetailsOpen(true)} />}
              <button type="button" className="mobile-extensions" onClick={() => setExtensionsOpen(true)}><Puzzle size={17} aria-hidden />{extensionsLabel[language]}<MissingExtensions shared={sharedExtensions} language={language} /></button>
              <button type="button" className="mobile-extensions" onClick={() => setDeviceRunsOpen(true)}><MonitorPlay size={17} aria-hidden />{deviceRunCopy(language).title}</button>
              {feedbackScope && <FeedbackRoundEntry disabled={teamEntryBusy} onOpen={() => setFeedbackOpen(true)} />}
            </>}
            <button className="icon-button" type="button" title={ui('settings')} aria-label={ui('settings')} disabled={teamEntryBusy} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => openSettings()}><Settings2 size={17} aria-hidden="true" />{selectedProject && ui('settings')}</button>
            <button className="icon-button theme-toggle" type="button" title={ui(themeColorScheme(theme) === 'dark' ? 'lightMode' : 'darkMode')} aria-label={ui(themeColorScheme(theme) === 'dark' ? 'lightMode' : 'darkMode')} onClick={toggleTheme}>{themeColorScheme(theme) === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}{selectedProject && ui(themeColorScheme(theme) === 'dark' ? 'lightMode' : 'darkMode')}</button>
            {projectId || remoteBoard ? <button className="icon-button" type="button" title={ui('refresh')} aria-label={ui('refresh')} onClick={() => { setTeamEpoch((value) => value + 1); void refresh(); }}><RefreshCw size={17} aria-hidden />{ui('refresh')}</button> : null}
          </HeaderTools>
          {connection && selectedProject && !identity.personal ?
            <TopbarProfile key={[connection.workspaceId, selectedProject, connection.memberId].join('/')}
              workspaceId={connection.workspaceId} projectId={selectedProject} memberId={connection.memberId}
              render={member => <ProfileTrigger disabled={teamEntryBusy} fallback={member} />} /> :
            <ProfileTrigger disabled={teamEntryBusy} />}
        </div>
      </header>
      {projectId || remoteBoard || teamProjects.projects.length ? <div className="mobile-workspace">
        <ProjectSwitcher compact projects={projects} projectId={projectId} organization={projectOrganization} language={language} {...sharedSwitcher}
          onSelect={chooseLocalProject} onOrganizationChange={setProjectOrganization} onError={setError} />
        <button className="icon-button" type="button" onClick={() => setCreatingProject(true)} aria-label={ui('addFolder')} title={ui('addFolder')}><Plus size={18} /></button>
        <button className="icon-button" type="button" onClick={() => void previewProjectPackage()} aria-label={ui('importPackage')} title={ui('importPackage')}><Upload size={18} /></button>
        <button className="icon-button" type="button" disabled={!projectId} onClick={() => void exportProjectPackage()} aria-label={ui('exportProject')} title={ui('exportProject')}><Download size={18} /></button>
      </div> : null}

      {snapshot?.project.id === projectId && snapshot.runPause.state !== 'active' ? <div className="project-pause-status" role="status">
        <strong>{snapshot.runPause.state === 'requested' ? ui('pauseRequested') : text.paused}</strong>
        {snapshot.runPause.state === 'requested' ? <details><summary>{text.finishing(snapshot.runPause.running.length)}</summary><ul>{snapshot.runPause.running.map((item) => <li key={`${item.kind}:${item.id}`}><button type="button" onClick={() => navigateToEntity('card', item.cardId)}>{item.kind === 'agent' ? text.agent : item.kind === 'team-agent' ? text.memberAgent : item.kind === 'integration-test' ? text.integrationTest : text.integration} · {item.title}</button></li>)}</ul></details> : <span>{text.resumeHint}</span>}
      </div> : null}

      <GitUploadNotice scope={shared ? remoteMemberId ? { workspaceId: shared.workspaceId, projectId: shared.projectId, memberId: remoteMemberId } : null : projectId ? { projectId } : null} />
      <LimitContinueNotice language={language} active={limitedProgramAtWork(localSnapshot)} />
      {localSnapshot && <ProjectConflictMonitor key={localSnapshot.project.id} projectId={localSnapshot.project.id}
        sessions={localSnapshot.sessions} running={localSnapshot.runPause.running}
        onOpenCard={id => navigateToEntity('card', id)} />}
      <GithubDeadlineNotice teams={teamProjects.checked} />
      <PluginPause key={'plugins:' + pageKey} language={language} scope={teamProfile} team={remoteBoard?.workspaceName ?? activeTeamProject?.workspaceName} shared={sharedExtensions}
        onLeft={message => { if (chooseSharedProject(null)) setNotice(message); teamProjects.refresh(); void identity.reload(); }} />
      {identity.ended && !welcoming && !loading && !resuming &&
        <SignedOutNotice onSignIn={() => identity.open({ page: 'login' })} onHide={identity.hideEnded} />}
      <RequestedPlanning language={language} onApplied={refresh} />
      {error ? <FailureBanner key={error} text={shownFailure(language, error)} dismissLabel={text.dismissError} onDismiss={() => setError('')} /> : null}
      {notice ? <div className="package-notice" role="status" data-tone={notice === rejoinNotice || notice === text.accessRevoked || notice === text.teamProjectUnavailable ? 'plain' : undefined}><span>{notice}</span>{notice === rejoinNotice && <JoinAgain />}<button type="button" onClick={() => setNotice('')} aria-label={text.dismissNotice}>×</button></div> : null}
      <div className={chatWindow.side || besideResults ? 'project-stage has-side-chat' : 'project-stage'} ref={chatWindow.stage}>
      <TeamNewsContext.Provider value={unreadHere?.topics ?? noTeamNews}><SketchHandoff.Provider value={accessLost ? null : sketchHandoff}><ConversationPlanProvider pageKey={accessLost ? null : pageKey} workflows={view === 'workflows'} open={() => {
        if (!setView('workflows', true)) return false;
        setTeamWorkflowFocus(null);
        setChatDockOpen(false);
        return true;
      }}>
      <CardChatLayout.Provider value={chatWindow.cardLayout}>{projectPage()}</CardChatLayout.Provider>
    {resultPage && selectedProject && <ViewBoundary place={{ view: resultPreviewCopy(language)('title') }}><Suspense fallback={null}><ProjectResultView key={pageKey} inline
      projectId={selectedProject} projectName={placeName ?? ''}
      snapshot={localSnapshot} remote={shared || undefined} items={feed.items} language={language}
      feed={feed} onQuestion={openFeedQuestion} onWork={showWorkItem}
      onClose={closeResults} onFeed={showFeed} onOpenCard={openFeedCard} start={resultStart}
      onCheck={(id, reportId) => goFromResults(() => navigateToQaReport(id, reportId))}
      onBrowser={() => goFromResults(() => setView('browser'))}
      onChanges={() => goFromResults(() => setView('changelog'))}
      onDesign={() => goFromResults(() => setView('design'))}
      onShowChanges={localSnapshot && !localSnapshot.team ? id => goFromResults(() => openCardTarget(id, 'integration')) : undefined}
      onWorktree={localSnapshot ? (id, draft) => goFromResults(() => openCardTarget(id, 'adopt', draft)) : undefined} /></Suspense></ViewBoundary>}
      {selectedProject && (remoteBoard || localSnapshot) ? <ProjectChatHost key={'chat:' + pageKey}
        page={view === 'chat' && !resultPage} open={chatVisible} onClose={closeChat}
        side={chatWindow.side || besideResults} onSideChange={besideResults ? undefined : chatWindow.onSideChange}
        projectName={placeName ?? ''} scope={chatScope}
        onAgents={accessLost ? undefined : besideResults ? () => {
          if (chatScope !== 'agents' && guards.current.chat && !guards.current.chat()) return;
          setWorkTarget(undefined); setChatScope('agents');
        } : showFeed} onReturnToTeam={() => setChatScope('team')} unread={feed.unread} teamUnread={teamUnread?.count} mentions={teamUnread?.mentions}
        privateManager={selectionChat.active || Boolean(remoteBoard && privateManager)} onScope={remoteBoard && (privateManager || (!cloudChat && (chatScope !== 'private' || selectionChat.active))) ? undefined : scope => {
          if (scope !== chatScope && (!guards.current.chat || guards.current.chat())) setChatScope(scope);
        }}>
        {chatScope !== 'agents' && (chatVisible || view === 'chat') && <SetupHintNotice place="chat" setup={setup} language={language} shared={!!selectedWorkspace} onOpen={openSetup} />}
        <ViewBoundary place="chat" about={chatScope}>
        <div ref={selectionChat.setSlot} hidden={!selectionChat.active} />
        {localSnapshot && snapshot && <div hidden={selectionChat.active || chatScope !== 'private'}><Suspense fallback={<div className="content-message" role="status">{text.loadingChat}</div>}><ProjectChat key={snapshot.project.id} openChats={openChats.current} onPlanApplied={refresh} followUp={followUp} followRun={followRun} onFollowUpUsed={() => { setFollowUp(undefined); setFollowRun(undefined); }} onBoardDiscussion={chatWindow.onBoardDiscussion} workspaceId={localLink?.workspaceId} onSharedDraft={nodeId => {
          if (showWhiteboard(nodeId)) setChatDockOpen(false);
        }} focusCard={chatCard?.cardId ? { cardId: chatCard.cardId, token: chatCard.token } : null} snapshot={snapshot} active={!selectionChat.active && chatScope === 'private' && (chatDockOpen || view === 'chat')}
        onOpenAgents={() => { if (setView('agents')) setChatDockOpen(false); }}
        onOpenCard={id => {
          if (navigateToEntity('card', id) && !chatWindow.onSideChange) setChatDockOpen(false);
        }}
        onOpenSession={async id => { if (await openSessionFromMemory(id)) setChatDockOpen(false); }}
        onOpenNote={id => { if (navigateToEntity('note', id)) setChatDockOpen(false); }}
        onOpenIdea={(id, placement) => {
          if (!setView('ideas')) return;
          setChatDockOpen(false); setIdeaOpenId(id);
          setIdeaPlacementDraft(placement ? { projectId: snapshot.project.id, ideaId: id, placement } : null);
        }} onQueueCommand={previewTime} onSaveTask={async (title, description, questions) => {
          const sourceProjectId = snapshot.project.id;
          const column = snapshot.columns.find((item) => item.name.trim().toLocaleLowerCase() === 'to do') ?? snapshot.columns[0];
          if (!column) throw new Error(text.noColumn);
          const card = await window.studio.createCard({ projectId: sourceProjectId, columnId: column.id, title, description });
          // The card is there either way. Without this the manager would only look at it once more.
          await window.studio.cardQuestions({ action: 'keep', projectId: sourceProjectId, cardId: card.id, questions }).catch(() => undefined);
          if (activeProjectId.current !== sourceProjectId) return;
          await refresh();
          if (activeProjectId.current !== sourceProjectId) return;
          setChatCard(current => ({ cardId: card.id, token: (current?.token ?? 0) + 1 }));
          if (navigateToEntity('card', card.id)) setChatDockOpen(false);
        }} onSaveCanvas={async (title, description) => {
          const sourceProjectId = snapshot.project.id;
          const linked = await window.studio.teamProjectLink(sourceProjectId);
          if (linked) {
            throw new Error(text.becameShared);
          }
          const node = await savePreparedChatCanvasNode(window.studio, sourceProjectId, title, description,
            () => activeProjectId.current === sourceProjectId);
          if (activeProjectId.current !== sourceProjectId) return;
          if (showWhiteboard(node.id)) setChatDockOpen(false);
        }} onShowSketch={async (sketch) => {
          const sourceProjectId = snapshot.project.id;
          const link = await window.studio.teamProjectLink(sourceProjectId);
          if (link && link.workspaceId !== localLink?.workspaceId) throw new Error(text.becameShared);
          if (activeProjectId.current !== sourceProjectId) return;
          sketchHandoff.show({ projectId: sourceProjectId, ...sketch });
        }} /></Suspense></div>}
        {remoteBoard && (privateShown || (cloudChat && privatePage === pageKey)) && <div hidden={selectionChat.active || !privateShown}>
          {cloudChat && remoteMemberId ? <Suspense fallback={<p role="status">{text.loadingChat}</p>}>
            <CloudPrivateChat workspaceId={remoteBoard.workspaceId} projectId={selectedProject} memberId={remoteMemberId}
              onPrepareTeamPlan={activeTeamProject && !activeTeamProject.archived ? text => {
                if (accessLost || (guards.current.chat && !guards.current.chat())) return false;
                openCardChat(null, 'team', text);
                return true;
              } : undefined}
              projectName={remoteBoard.projectName}
              initialQuestion={cloudQuestion?.workspaceId === remoteBoard.workspaceId && cloudQuestion.projectId === selectedProject &&
                cloudQuestion.memberId === remoteMemberId ? cloudQuestion.question : undefined}
              active={privateShown && !selectionChat.active} onPrivateWork={setCloudPrivateWork}
              onOpenCard={id => { if (openProjectCard(id) && !chatWindow.onSideChange) setChatDockOpen(false); }} />
          </Suspense> : <p role="alert">{projectChatText[language].accessChanged}</p>}
        </div>}
        <div className="project-chat-team" hidden={chatScope !== 'team'}>
          <Suspense fallback={<div className="content-message" role="status">{text.loadingTeamChat}</div>}>
            <TeamProjectChatPane projectId={selectedProject} onBoardDiscussion={chatWindow.onBoardDiscussion}
              remoteWorkspaceId={remoteBoard?.workspaceId} expectedWorkspaceId={chatCard?.workspaceId ?? selectedWorkspace}
              expectedMemberId={remoteMemberId ?? chatCard?.memberId} focusTopic={chatCard?.memberId && remoteBoard && chatCard.memberId !== remoteMemberId ? null : chatCard} viewers={navigationPresence?.members}
              onPrivateChange={remoteBoard ? setPrivateManager : undefined}
              onPrivateWork={setPrivateChatWork} onQuestionWork={setPublicQuestionWork} onDraftWork={setTeamDraftWork}
              onManagerNavigate={remoteBoard && !accessLost ? managerNavigate : undefined} onAskPrivately={cloudChat ? askManager : undefined}
              onOpenCard={(id, start, result) => {
                if (openProjectCard(id, result, start) && !chatWindow.onSideChange) {
                  if (!start && !result && !accessLost && chatVisible && chatScope === 'team' && !privateManager)
                    citedCard.current = id;
                  setChatDockOpen(false);
                }
              }}
              active={chatScope === 'team' && (chatVisible || view === 'chat')}
              onDeviceManager={openTeamManager} />
          </Suspense>
        </div>
        {!accessLost && <div className="project-chat-agents" hidden={!feedVisible}><Suspense fallback={<p role="status">{text.loadingChat}</p>}>
          <WorkHub key={JSON.stringify([pageKey, selectedWorkspace, reader])} active={feedVisible} target={workTarget} onTarget={setWorkTarget} onDraftChange={markAgentDraft} draftConflict={draftConflict}
            snapshot={localChatReady ? localSnapshot : null} items={feed.items} team={workTeam} evidence={feed.evidence}
            onOpenAgents={() => goFromResults(() => setView('agents'))}
            onQuestion={openFeedQuestion} onTeam={(id, text, run) =>
              openTeamWork(id, text, run, id && text && run ? (/[?？]$/.test(text.trim()) ? 'why' : 'revise') : undefined)}
            onPrivate={cloudChat && workTeam ? question => {
              if (guards.current.chat && !guards.current.chat()) return false;
              setCloudQuestion({ workspaceId: workTeam.workspaceId, projectId: workTeam.projectId,
                memberId: workTeam.expectedMemberId, question: { text: question } });
              setChatScope('private'); return true;
            } : undefined}
            refresh={refresh} onTime={previewTime} onAsk={askPrivately} onCard={openFeedCard} onProject={showProject}
            onRun={async id => { if (await openSessionFromMemory(id)) setChatDockOpen(false); }}>
          {request => <AgentFeedPanel request={request} language={language} feed={feed} target={teamTarget} local={localChatReady}
            onWork={localChatReady || workTeam ? openWorkItem : undefined}
            onProject={showProject} onDiscuss={discussResults} onCard={openFeedCard}
            onBoard={() => goFromResults(() => setView('board'))}
            onQuestion={openFeedQuestion}
            onCheck={(id, reportId) => goFromResults(() => navigateToQaReport(id, reportId))}
            onRun={async id => { if (await openSessionFromMemory(id)) setChatDockOpen(false); }} />}
          </WorkHub>
        </Suspense></div>}
        </ViewBoundary>
      </ProjectChatHost> : null}
      </ConversationPlanProvider></SketchHandoff.Provider></TeamNewsContext.Provider>
      </div>
    </main>
    <div className="manager-corner">
    <SetupHintNotice place="corner" setup={setup} language={language} shared={!!selectedWorkspace} onOpen={openSetup} hidden={covered || reporting} />
    {away && selectedProject && !accessLost && (localSnapshot || shared) && <ViewBoundary place={{ view: returnReportText.speak(language)('Bericht nach der Pause') }}
      dismiss={{ label: returnReportText.speak(language)('Schließen'), close: closeReport }}><Suspense fallback={null}><ReturnReport key={pageKey} away={away} projectId={selectedProject} language={language}
      snapshot={localSnapshot} remote={shared || undefined} items={feed.items} feed={feed} hidden={covered} onShow={setReporting}
      onClose={closeReport} onOpen={openResults} onCard={openFeedCard} onQuestion={openFeedQuestion} onDecisions={() => goFromResults(() => setView('decisions'))} /></Suspense></ViewBoundary>}
    <ManagerPulse feed={feed} language={language} onOpen={showFeed} local={localChatReady}
      onWork={showWorkItem} onCard={openFeedCard}
      onResult={resultPage ? undefined : item => {
        if (item.projectId === selectedProject && !accessLost && !item.superseded) openResults({ cardId: item.cardId, since: Date.parse(item.at) });
      }}
      hidden={!selectedProject || accessLost || covered} />
    </div>
    {identity.target && <Suspense fallback={null}><AccountHub key={JSON.stringify([identity.target.page, identity.target.projectId])}
      target={identity.target} personal={identity.personal} ended={identity.ended} replace={identity.replace} reload={identity.reload}
      projects={projects} activeId={projectId} connections={teamProjects.connections} teamProjects={teamProjects.projects}
      checked={teamProjects.checked}
      activeShared={activeTeamProject && connection ? { ...activeTeamProject, personal: Boolean(connection.personal) } : null}
      close={() => {
        // A team may have waited for the account that was just connected.
        if (identity.target?.page === 'github') teamProjects.refresh();
        identity.open(null);
      }} refresh={() => setTeamEpoch(v => v + 1)}
      beforeTransfer={canLeaveProject}
      onTransferred={target => {
        // The modal already checked the editor's leave guard before preparing the plan.
        // A second cancellation after the receipt would leave an archived local board mounted.
        enterSharedProject(target, 'board');
        setTeamEpoch(value => value + 1);
        identity.open(null);
        void loadProjects().catch(reason => setError(messageOf(reason)));
      }}
      onSignedOut={clearPersonalSession}
      onCreateLocal={next => { resumeSetup.current = next; identity.open(null); setCreatingProject(true); }}
      onOpenLocal={(id, workspaceId, board, manager) => {
        if (chooseLocalProject(id) === false) return;
        currentView.current = board ? 'board' : 'team';
        setCurrentView(currentView.current);
        connectedToTeam(workspaceId, id);
        if (manager) setOpenManagerFor({ workspaceId, projectId: id });
        identity.open(null);
      }}
      onConnected={(workspaceId) => {
        identity.open(null);
        if (setView('team')) connectedToTeam(workspaceId);
        else setTeamEpoch(value => value + 1);
      }}
      onOpen={(target, manage, manager) => {
        if (chooseSharedProject(target, manage ? 'team' : 'board')) {
          if (manager) setOpenManagerFor(target);
          setTeamEpoch(value => value + 1);
          identity.open(null);
        }
      }} /></Suspense>}
    {joinRequested && <Suspense fallback={null}><JoinTeamDialog mode="start" teamName=""
      onDismiss={() => setJoinRequested(false)}
      onConnectionChange={(workspaceId) => {
        setJoinRequested(false);
        if (setView('team')) void connectedToTeam(workspaceId);
        else setTeamEpoch(value => value + 1);
      }} /></Suspense>}

    {creatingProject ? <ProjectFolderDialog onClose={closeProjectForm}>
      <form className="dialog" aria-busy={savingProject} onSubmit={event => void createProject(event)}>
        <div className="dialog-heading">
          <h2 id="project-folder-heading">{planningProject ? accountText(language)('projectFolder') : ui('addFolder')}</h2>
          <button type="button" className="icon-button" disabled={savingProject} onClick={closeProjectForm} aria-label={ui('close')}><X size={18} aria-hidden /></button>
        </div>
        {planningProject && <label>{accountText(language)('build')}
          <textarea required rows={3} maxLength={500} value={startIdea} disabled={savingProject}
            onChange={event => setStartIdea(event.target.value)} placeholder={accountText(language)('example')} /></label>}
        <p className="field-help">{planningProject ? accountText(language)('chooseFolder') : ui('folderHelp')}</p>
        <label>{ui('projectName')}<input required maxLength={80} disabled={savingProject} value={newProject.name}
          onChange={event => setNewProject(old => ({ ...old, name: event.target.value }))} placeholder={ui('projectNamePlaceholder')} /></label>
        <fieldset className="project-folder-choice" disabled={savingProject}>
          <ProjectFolderField id="new-project-folder" value={newProject.path}
            label={planningProject ? accountText(language)('folderLabel') : undefined}
            onChange={path => { if (acceptsFolder()) { setProjectProblem(''); setNewProject(old => ({ ...old, path })); } }}
            onSelected={path => { if (acceptsFolder()) setNewProject(old => ({ path, name: old.name || path.split(/[\\/]/).filter(Boolean).at(-1)?.slice(0, 80) || '' })); }}
            onError={message => { if (acceptsFolder()) setError(message); }} />
        </fieldset>
        {!planningProject && <p className="field-help">{ui('agentFolderHelp')}</p>}
        {projectProblem && <p className="inline-error" role="alert">{projectProblem}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary-button" disabled={savingProject} onClick={closeProjectForm}>{ui('cancel')}</button>
          <button type="submit" className="primary-button" disabled={savingProject || planningProject && !startIdea.trim()}>{planningProject ? accountText(language)('openDraft') : ui('connectProject')}</button>
        </div>
      </form>
    </ProjectFolderDialog> : null}
    {importPreview ? <ProjectPackageDialog preview={importPreview} target={importTarget} onTarget={setImportTarget} onClose={() => setImportPreview(null)} onImport={(event) => void importProjectPackage(event)} onError={setError} /> : null}
    <Dictation language={language} />
  </div>
  </AccountActions.Provider>
  </AgentIdentityProvider>
  </ReviewFollowupProvider>
  </WhiteboardChat.Provider>
  </SharedProject.Provider>
  </CanReload.Provider>
  </UiLanguageContext.Provider>;
}

export const messageOf = failureText;
