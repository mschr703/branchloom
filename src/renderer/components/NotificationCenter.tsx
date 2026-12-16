import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, SlidersHorizontal, X } from 'lucide-react';
import type { GlobalInboxItem, GlobalInboxPage } from '../../shared/global-inbox';
import type { ReleaseUpdateState } from '../../shared/release-update';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { INBOX_CHANGED_EVENT } from '../decision-navigation';
import { scheduleVisibleInboxRefresh } from '../inbox-refresh';
import { loadTeamCalendarNotices, type TeamCalendarNotice } from '../team-calendar-notices';
import { loadTeamRunNotices, teamRunNoticeFingerprint, teamRunNoticeScopeKey,
  type TeamRunNotice } from '../team-run-notices';
import { dismissTeamCardDueNotice, dueAssignedTeamCards, loadTeamCardDueNotices,
  type TeamCardDueNotice } from '../team-card-due-notices';
import { clearTeamReminderState, dismissTeamReminder, dueTeamReminders, loadTeamReminderState,
  readTeamReminderPreferences, saveTeamReminderPreferences, snoozeTeamReminder,
  type TeamReminderPreferences } from '../team-calendar-reminders';
import { readNotificationPreferences, saveNotificationPreferences, setAgentMuted, showInboxNotification,
  type NotificationPreferences } from '../notification-preferences';
import { ReleaseUpdateNotice } from './ReleaseUpdateNotice';
import './notification-center.css';

const STORAGE_KEY = 'branchloom:notification-seen:v1';
const MAX_SEEN = 500;
const TEAM_SEEN_KEY = 'branchloom:team-discussion-seen:v1';
const TEAM_BASELINE_KEY = 'branchloom:team-discussion-baseline:v1';
const TEAM_RUN_SEEN_KEY = 'branchloom:team-run-notice-seen:v1';
const TEAM_RUN_BASELINE_KEY = 'branchloom:team-run-notice-baseline:v1';
const MAX_TEAM_SEEN = 2_000;
const MAX_TEAM_CONNECTIONS = 12;

type TeamDiscussionNotice = { workspaceId: string; projectId: string;
  memberId: string; message: TeamProjectMessage };
type TeamDiscussionScope = { workspaceId: string; projectId: string; memberId: string };

function teamScopeKey(item: TeamDiscussionScope): string {
  return `${item.workspaceId}:${item.memberId}:${item.projectId}`;
}

export function teamNoticeFingerprint(item: TeamDiscussionNotice): string {
  return `${item.workspaceId}:${item.memberId}:${item.projectId}:${item.message.id}`;
}

export function readSeenTeamMessages(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const value = JSON.parse(storage?.getItem(TEAM_SEEN_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-MAX_TEAM_SEEN) : [];
  } catch { return []; }
}

export function readTeamBaselines(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const value = JSON.parse(storage?.getItem(TEAM_BASELINE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-500) : [];
  } catch { return []; }
}

function recordTeamBaselines(storage: Pick<Storage, 'setItem'> | null, current: string[], keys: string[]): string[] {
  const next = [...new Set([...current, ...keys])].slice(-500);
  try { storage?.setItem(TEAM_BASELINE_KEY, JSON.stringify(next)); } catch { /* Keep in memory for this session. */ }
  return next;
}

function recordSeenTeamMessages(storage: Pick<Storage, 'setItem'> | null, current: string[], ids: string[]): string[] {
  const next = [...new Set([...current, ...ids])].slice(-MAX_TEAM_SEEN);
  try { storage?.setItem(TEAM_SEEN_KEY, JSON.stringify(next)); } catch { /* The current session still keeps read state. */ }
  return next;
}

function readRunIds(storage: Pick<Storage, 'getItem'> | null, key: string, limit: number): string[] {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-limit) : [];
  } catch { return []; }
}

function recordRunIds(storage: Pick<Storage, 'setItem'> | null, key: string, current: string[],
  ids: string[], limit: number): string[] {
  const next = [...new Set([...current, ...ids])].slice(-limit);
  try { storage?.setItem(key, JSON.stringify(next)); } catch { /* Keep current-session read state. */ }
  return next;
}

const runKindLabel: Record<TeamRunNotice['event']['kind'], { de: string; en: string }> = {
  reserved: { de: 'Reserviert', en: 'Reserved' }, dispatching: { de: 'Start übergeben', en: 'Dispatched' },
  running: { de: 'Lauf gemeldet', en: 'Run reported' },
  succeeded: { de: 'Erfolg gemeldet', en: 'Success reported' },
  failed: { de: 'Fehler gemeldet', en: 'Failure reported' },
  cancelled: { de: 'Abbruch gemeldet', en: 'Cancellation reported' },
  expired: { de: 'Reservierung abgelaufen', en: 'Reservation expired' },
  stop_requested: { de: 'Stopp angefordert', en: 'Stop requested' },
  owner_resolved: { de: 'Vom Owner geklärt', en: 'Resolved by owner' },
};

function runNoticeTime(occurredAt: string, language: LanguagePreference): string {
  const date = new Date(occurredAt);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(language === 'en' ? 'en-US' : 'de-DE', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  }) : '';
}

/** Only current authenticated project reads can create a notification row. */
export async function loadTeamDiscussionNotices(projectId: string): Promise<{ items: TeamDiscussionNotice[]; scopes: TeamDiscussionScope[]; limited: boolean }> {
  const connections = await window.studio.teamConnections();
  const selected = connections.slice(0, MAX_TEAM_CONNECTIONS);
  const settled = await Promise.allSettled(selected.map(async (connection) => {
    const workspace = await window.studio.teamWorkspace(connection.workspaceId);
    if (workspace.member.id !== connection.memberId) return null;
    const project = workspace.projects.find((item) => item.id === projectId);
    if (!project) return null;
    const [messages, muted] = await Promise.all([
      window.studio.listTeamProjectMessages({ workspaceId: connection.workspaceId, expectedMemberId: connection.memberId, projectId }),
      typeof window.studio.listTeamTopicMutes === 'function'
        ? window.studio.listTeamTopicMutes({ workspaceId: connection.workspaceId, expectedMemberId: connection.memberId, projectId }) : Promise.resolve([]),
    ]);
    return { scope: { workspaceId: connection.workspaceId, projectId, memberId: connection.memberId },
      items: messages.filter((message) => message.projectId === projectId && message.authorId !== connection.memberId &&
        !muted.includes(message.topicCardId ?? null))
      .map((message) => ({ workspaceId: connection.workspaceId, projectId,
        memberId: connection.memberId, message })) };
  }));
  const successful = settled.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
  const items = successful.flatMap((value) => value.items);
  items.sort((left, right) => right.message.createdAt.localeCompare(left.message.createdAt) ||
    right.message.id.localeCompare(left.message.id));
  return { items, scopes: successful.map((value) => value.scope),
    limited: connections.length > MAX_TEAM_CONNECTIONS || settled.some((result) => result.status === 'rejected') };
}

function availableStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; }
  catch { return null; }
}

export function notificationFingerprint(item: Pick<GlobalInboxItem, 'id' | 'recordedAt'>): string {
  return `${item.id}|${item.recordedAt}`;
}

export function readSeenNotifications(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-MAX_SEEN) : [];
  } catch { return []; }
}

export function recordSeenNotifications(storage: Pick<Storage, 'setItem'> | null, current: string[], items: GlobalInboxItem[]): string[] {
  const next = [...new Set([...current, ...items.map(notificationFingerprint)])].slice(-MAX_SEEN);
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* Keep current-session state when storage is unavailable. */ }
  return next;
}

export function unreadRecentCount(page: GlobalInboxPage | null, seen: string[]): number {
  if (!page) return 0;
  const known = new Set(seen);
  return page.items.filter((item) => !known.has(notificationFingerprint(item))).length;
}

export function hasActionableUpdate(state: ReleaseUpdateState | null): boolean {
  return Boolean(state?.availableVersion && ['available', 'blocked', 'error'].includes(state.phase));
}

const kindLabel: Record<GlobalInboxItem['kind'], string> = {
  workflow: 'Workflow', queue: 'Warteschlange', session: 'Agentenlauf', plan: 'Plan-Review',
  diff: 'Code-Review', qa: 'Browser-QA', guest: 'Gastfeedback', design: 'Designprüfung möglich',
  disclosure: 'Lokaler Datenschutzcheck',
};

export function NotificationCenter({ onOpenItem, onOpenInbox, onOpenTeamDiscussion, onOpenTeamCalendar, onOpenTeamCard,
  activeProjectId, language = 'de' }: {
  onOpenItem: (item: GlobalInboxItem) => void;
  onOpenInbox: () => void;
  onOpenTeamDiscussion?: (target: { workspaceId: string; projectId: string; topicCardId: string | null;
    runId?: string }) => void;
  onOpenTeamCalendar?: (target: { workspaceId: string; projectId: string; eventId: string; startsAt: string }) => void;
  onOpenTeamCard?: (target: { workspaceId: string; projectId: string; projectName: string; cardId: string }) => void;
  activeProjectId?: string | null;
  language?: LanguagePreference;
}) {
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preferences, setPreferences] = useState(() => readNotificationPreferences(availableStorage()));
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentsError, setAgentsError] = useState(false);
  const [page, setPage] = useState<GlobalInboxPage | null>(null);
  const [error, setError] = useState('');
  const [seen, setSeen] = useState(() => readSeenNotifications(availableStorage()));
  const [update, setUpdate] = useState<ReleaseUpdateState | null>(null);
  const [showUpdateDock, setShowUpdateDock] = useState(false);
  const [teamNotices, setTeamNotices] = useState<TeamDiscussionNotice[]>([]);
  const [teamLimited, setTeamLimited] = useState(false);
  const [teamSeen, setTeamSeen] = useState(() => readSeenTeamMessages(availableStorage()));
  const [teamBaselines, setTeamBaselines] = useState(() => readTeamBaselines(availableStorage()));
  const teamBaselinesRef = useRef(teamBaselines);
  teamBaselinesRef.current = teamBaselines;
  const [teamError, setTeamError] = useState('');
  const [teamOpening, setTeamOpening] = useState('');
  const [runNotices, setRunNotices] = useState<TeamRunNotice[]>([]);
  const [runLimited, setRunLimited] = useState(false);
  const [runTruncated, setRunTruncated] = useState(false);
  const [runError, setRunError] = useState('');
  const [runOpening, setRunOpening] = useState('');
  const [runSeen, setRunSeen] = useState(() => readRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, MAX_TEAM_SEEN));
  const [runBaselines, setRunBaselines] = useState(() => readRunIds(availableStorage(), TEAM_RUN_BASELINE_KEY, 500));
  const runBaselinesRef = useRef(runBaselines);
  runBaselinesRef.current = runBaselines;
  const [reminderPreferences, setReminderPreferences] = useState(() => readTeamReminderPreferences(availableStorage()));
  const [calendarNotices, setCalendarNotices] = useState<TeamCalendarNotice[]>([]);
  const [calendarLimited, setCalendarLimited] = useState(false);
  const [calendarError, setCalendarError] = useState('');
  const [calendarOpening, setCalendarOpening] = useState('');
  const [dueCards, setDueCards] = useState<TeamCardDueNotice[]>([]);
  const [dueCardsLimited, setDueCardsLimited] = useState(false);
  const [dueCardsError, setDueCardsError] = useState<'' | 'load' | 'stale' | 'access'>('');
  const [dueCardOpening, setDueCardOpening] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const teamRefresh = useRef<(() => void) | null>(null);
  const runRefresh = useRef<(() => void) | null>(null);
  const calendarRefresh = useRef<(() => void) | null>(null);
  const dueCardRefresh = useRef<(() => void) | null>(null);
  const currentTeamProject = useRef(activeProjectId);
  currentTeamProject.current = activeProjectId;

  useEffect(() => {
    if (!activeProjectId || !onOpenTeamCard || !preferences.teamCardDue ||
      typeof window.studio?.teamConnections !== 'function') {
      setDueCards([]); setDueCardsLimited(false); setDueCardsError(''); dueCardRefresh.current = null; return;
    }
    let active = true;
    let generation = 0;
    const refresh = () => {
      if (document.hidden) return;
      const requestId = ++generation;
      setDueCards([]); setDueCardsLimited(false); setDueCardsError('');
      void loadTeamCardDueNotices(activeProjectId, true,
        { start: reminderPreferences.quietStart, end: reminderPreferences.quietEnd },
        availableStorage()).then((page) => {
          if (active && requestId === generation) {
            setDueCards(page.items); setDueCardsLimited(page.limited);
          }
        }).catch(() => {
          if (active && requestId === generation) setDueCardsError('load');
        });
    };
    dueCardRefresh.current = refresh;
    refresh();
    const timer = setInterval(refresh, 30_000);
    const visible = () => { if (document.hidden) { generation++; setDueCards([]); } else refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; generation++; clearInterval(timer); dueCardRefresh.current = null;
      document.removeEventListener('visibilitychange', visible); };
  }, [activeProjectId, Boolean(onOpenTeamCard), preferences.teamCardDue,
    reminderPreferences.quietStart, reminderPreferences.quietEnd]);

  useEffect(() => {
    if (!activeProjectId || !onOpenTeamCalendar || typeof window.studio?.teamConnections !== 'function') {
      setCalendarNotices([]); setCalendarLimited(false); setCalendarError(''); calendarRefresh.current = null; return;
    }
    let active = true;
    let generation = 0;
    const refresh = () => {
      if (document.hidden) return;
      const requestId = ++generation;
      setCalendarNotices([]); setCalendarLimited(false); setCalendarError('');
      void loadTeamCalendarNotices(activeProjectId, reminderPreferences, availableStorage()).then((page) => {
        if (active && requestId === generation) {
          const currentTime = Date.now();
          const storage = availableStorage();
          setCalendarNotices(page.items.filter((item) => {
            return dueTeamReminders([item.event], item.scope, reminderPreferences,
              loadTeamReminderState(storage, item.scope), new Date(currentTime)).length > 0;
          }));
          setCalendarLimited(page.limited);
        }
      }).catch(() => {
        if (active && requestId === generation) setCalendarError('Teamtermine konnten nicht geprüft werden.');
      });
    };
    calendarRefresh.current = refresh;
    refresh();
    const timer = setInterval(refresh, 30_000);
    const visible = () => {
      if (document.hidden) { generation++; setCalendarNotices([]); }
      else refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; generation++; clearInterval(timer); calendarRefresh.current = null;
      document.removeEventListener('visibilitychange', visible); };
  }, [activeProjectId, Boolean(onOpenTeamCalendar), reminderPreferences]);

  useEffect(() => {
    if (!activeProjectId || !onOpenTeamDiscussion || typeof window.studio?.teamConnections !== 'function') {
      setTeamNotices([]); setTeamLimited(false); setTeamError(''); return;
    }
    let alive = true;
    let running = false;
    let rerun = false;
    let generation = 0;
    const refresh = () => {
      if (document.hidden) return;
      if (running) { rerun = true; generation++; setTeamNotices([]); return; }
      running = true;
      const current = ++generation;
      // Recheck access before keeping any cached team text or badge in the UI.
      setTeamNotices([]); setTeamLimited(false); setTeamError('');
      void loadTeamDiscussionNotices(activeProjectId).then((next) => {
        if (alive && current === generation) {
          const known = teamBaselinesRef.current;
          const freshScopes = next.scopes.filter((scope) => !known.includes(teamScopeKey(scope)));
          if (freshScopes.length) {
            const ids = next.items.filter((item) => freshScopes.some((scope) => teamScopeKey(scope) === teamScopeKey(item)))
              .map(teamNoticeFingerprint);
            setTeamSeen((old) => recordSeenTeamMessages(availableStorage(), old, ids));
            setTeamBaselines((old) => recordTeamBaselines(availableStorage(), old, freshScopes.map(teamScopeKey)));
          }
          setTeamNotices(next.items); setTeamLimited(next.limited);
        }
      }).catch(() => { if (alive && current === generation) setTeamError('Teamnachrichten konnten nicht geprüft werden.'); })
        .finally(() => { running = false; if (rerun && alive) { rerun = false; refresh(); } });
    };
    teamRefresh.current = refresh;
    refresh();
    const timer = setInterval(refresh, 30_000);
    const visibility = () => { if (document.hidden) { generation++; setTeamNotices([]); }
      else refresh(); };
    const read = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId: string; projectId: string; memberId: string; messageIds: string[] }>).detail;
      if (!detail || detail.projectId !== activeProjectId || !Array.isArray(detail.messageIds)) return;
      const ids = detail.messageIds.filter((id) => typeof id === 'string')
        .map((id) => `${detail.workspaceId}:${detail.memberId}:${detail.projectId}:${id}`);
      setTeamSeen((current) => recordSeenTeamMessages(availableStorage(), current, ids));
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('branchloom:team-discussion-read', read);
    const muteChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId: string; projectId: string }>).detail;
      if (detail?.projectId === activeProjectId) refresh();
    };
    window.addEventListener('branchloom:team-topic-mute-changed', muteChanged);
    return () => { alive = false; generation++; clearInterval(timer); teamRefresh.current = null;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('branchloom:team-discussion-read', read);
      window.removeEventListener('branchloom:team-topic-mute-changed', muteChanged); };
  }, [activeProjectId, Boolean(onOpenTeamDiscussion)]);

  useEffect(() => {
    if (!activeProjectId || !onOpenTeamDiscussion || !preferences.teamMessages ||
      typeof window.studio?.teamMemberRunEvents !== 'function') {
      setRunNotices([]); setRunLimited(false); setRunTruncated(false); setRunError(''); runRefresh.current = null; return;
    }
    let active = true;
    let generation = 0;
    const refresh = () => {
      if (document.hidden) return;
      const current = ++generation;
      // Discard cached facts until access and topic mute state have been checked again.
      setRunNotices([]); setRunLimited(false); setRunTruncated(false); setRunError('');
      void loadTeamRunNotices(activeProjectId).then((next) => {
        if (!active || current !== generation) return;
        if (next.mutedIds.length) setRunSeen((old) => recordRunIds(availableStorage(),
          TEAM_RUN_SEEN_KEY, old, next.mutedIds, MAX_TEAM_SEEN));
        const freshScopes = next.scopes.filter((scope) =>
          !runBaselinesRef.current.includes(teamRunNoticeScopeKey(scope)));
        if (freshScopes.length) {
          const ids = next.items.filter((item) => freshScopes.some((scope) =>
            teamRunNoticeScopeKey(scope) === teamRunNoticeScopeKey(item))).map(teamRunNoticeFingerprint);
          setRunSeen((old) => recordRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, old, ids, MAX_TEAM_SEEN));
          setRunBaselines((old) => recordRunIds(availableStorage(), TEAM_RUN_BASELINE_KEY, old,
            freshScopes.map(teamRunNoticeScopeKey), 500));
        }
        setRunNotices(next.items); setRunLimited(next.limited); setRunTruncated(next.truncated);
      }).catch(() => { if (active && current === generation)
        setRunError(language === 'en' ? 'Team run updates could not be checked.' : 'Teamläufe konnten nicht geprüft werden.'); });
    };
    runRefresh.current = refresh;
    refresh();
    const timer = setInterval(refresh, 30_000);
    const visibility = () => {
      if (document.hidden) { generation++; setRunNotices([]); } else refresh();
    };
    const muteChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId: string }>).detail;
      if (detail?.projectId === activeProjectId) refresh();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('branchloom:team-topic-mute-changed', muteChanged);
    const settingsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId: string }>).detail;
      if (detail?.workspaceId) refresh();
    };
    window.addEventListener('branchloom:team-manager-settings-changed', settingsChanged);
    return () => { active = false; generation++; clearInterval(timer); runRefresh.current = null;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('branchloom:team-topic-mute-changed', muteChanged);
      window.removeEventListener('branchloom:team-manager-settings-changed', settingsChanged); };
  }, [activeProjectId, Boolean(onOpenTeamDiscussion), preferences.teamMessages, language]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (typeof window.studio?.globalInboxItems !== 'function') return;
      const current = ++request.current;
      void window.studio.globalInboxItems({}).then((next) => {
        if (alive && current === request.current) { setPage(next); setError(''); }
      }).catch(() => { if (alive && current === request.current) setError('Hinweise konnten nicht geladen werden.'); });
    };
    refresh();
    const stop = scheduleVisibleInboxRefresh(refresh);
    window.addEventListener(INBOX_CHANGED_EVENT, refresh);
    return () => { alive = false; request.current++; stop(); window.removeEventListener(INBOX_CHANGED_EVENT, refresh); };
  }, []);

  useEffect(() => {
    if (!settingsOpen || typeof window.studio?.agents !== 'function') return;
    let active = true;
    void window.studio.agents().then((items) => {
      if (active) { setAgents(items); setAgentsError(false); }
    }).catch(() => { if (active) { setAgents([]); setAgentsError(true); } });
    return () => { active = false; };
  }, [settingsOpen]);

  useEffect(() => {
    if (typeof window.studio?.onReleaseUpdateState !== 'function' || typeof window.studio?.releaseUpdateState !== 'function') return;
    let alive = true;
    const unsubscribe = window.studio.onReleaseUpdateState((next) => { if (alive) setUpdate(next); });
    void window.studio.releaseUpdateState().then((next) => { if (alive) setUpdate((current) => current ?? next); }).catch(() => undefined);
    return () => { alive = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (update?.phase === 'downloading' || update?.phase === 'installing' || update?.phase === 'blocked') {
      setShowUpdateDock(true);
      if (open) trigger.current?.focus();
      setOpen(false);
    } else if (update?.phase === 'current' || update?.phase === 'unsupported' || update?.phase === 'available') {
      setShowUpdateDock(false);
    }
  }, [update?.phase]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  function markSeen(items: GlobalInboxItem[]) {
    setSeen((current) => recordSeenNotifications(availableStorage(), current, items));
  }

  const shownPage = page ? { ...page, items: page.items.filter((item) => showInboxNotification(item, preferences)) } : null;
  const unseen = unreadRecentCount(shownPage, seen);
  const updateCount = preferences.updates && hasActionableUpdate(update) ? 1 : 0;
  const unreadTeam = teamNotices.filter((item) => item.projectId === activeProjectId &&
    preferences.teamMessages &&
    teamBaselines.includes(teamScopeKey(item)) &&
    !teamSeen.includes(teamNoticeFingerprint(item)));
  const unreadRuns = runNotices.filter((item) => item.projectId === activeProjectId &&
    preferences.teamMessages && runBaselines.includes(teamRunNoticeScopeKey(item)) &&
    !runSeen.includes(teamRunNoticeFingerprint(item)));
  const badge = unseen + unreadTeam.length + unreadRuns.length + calendarNotices.length + dueCards.length + updateCount;
  const label = language === 'en' ? 'Notifications' : 'Mitteilungen';
  const preferenceOptions: Array<{ key: Exclude<keyof NotificationPreferences, 'mutedAgentIds'>; de: string; en: string }> = [
    { key: 'teamMessages', de: 'Teamnachrichten und Laufmeldungen', en: 'Team messages and run updates' },
    { key: 'teamCardDue', de: 'Meine fälligen Teamaufgaben', en: 'My due team tasks' },
    { key: 'agentRuns', de: 'Unterbrochene Agentenläufe', en: 'Interrupted agent runs' },
    { key: 'workflows', de: 'Pausierte Abläufe', en: 'Paused workflows' },
    { key: 'reviews', de: 'Reviews und QA', en: 'Reviews and QA' },
    { key: 'updates', de: 'Verfügbare App-Updates', en: 'Available app updates' },
  ];
  function changePreference(key: Exclude<keyof NotificationPreferences, 'mutedAgentIds'>, value: boolean) {
    setPreferences((current) => {
      const next = { ...current, [key]: value };
      saveNotificationPreferences(availableStorage(), next);
      return next;
    });
  }
  function changeAgentPreference(agentId: string, enabled: boolean) {
    setPreferences((current) => {
      const next = setAgentMuted(current, agentId, !enabled);
      saveNotificationPreferences(availableStorage(), next);
      return next;
    });
  }
  function changeReminderPreferences(patch: Partial<TeamReminderPreferences>) {
    setReminderPreferences((current) => saveTeamReminderPreferences(availableStorage(),
      { ...current, ...patch }));
  }
  function clearReminder(item: TeamCalendarNotice, action: 'dismiss' | 'snooze') {
    const storage = availableStorage();
    const state = loadTeamReminderState(storage, item.scope);
    const until = Date.now() + 10 * 60_000;
    if (action === 'dismiss') dismissTeamReminder(storage, item.scope, state, item.key);
    else snoozeTeamReminder(storage, item.scope, state, item.key, new Date(until));
    setCalendarNotices((current) => current.filter((entry) =>
      !(entry.scope.workspaceId === item.scope.workspaceId &&
        entry.scope.memberId === item.scope.memberId && entry.key === item.key)));
  }

  return <div className="notification-center" ref={root}>
    <button ref={trigger} className="icon-button notification-trigger" type="button" title={label}
      aria-label={`${label}${badge ? `: ${badge} ${language === 'en' ? 'new' : 'neu'}` : ''}`}
      aria-expanded={open} aria-haspopup="dialog" onClick={() => {
        if (!open) { teamRefresh.current?.(); runRefresh.current?.(); calendarRefresh.current?.(); dueCardRefresh.current?.(); }
        setOpen((value) => !value);
      }}>
      <Bell size={17} aria-hidden="true" />{badge ? <span className="notification-count" aria-hidden="true">{badge > 99 ? '99+' : badge}</span> : null}
    </button>
    {open ? <section className="notification-panel" role="dialog" aria-label={label}>
      <header className="notification-heading"><h2>{label}</h2><div className="notification-heading-actions"><button type="button" className="icon-button" aria-label={language === 'en' ? 'Notification settings' : 'Mitteilungen anpassen'} aria-expanded={settingsOpen} onClick={() => setSettingsOpen((value) => !value)}><SlidersHorizontal size={16} /></button><button type="button" className="icon-button" aria-label={language === 'en' ? 'Close notifications' : 'Mitteilungen schließen'} onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={16} /></button></div></header>
      {settingsOpen ? <fieldset className="notification-preferences"><legend>{language === 'en' ? 'Show notifications for' : 'Hinweise anzeigen für'}</legend>{preferenceOptions.map((option) => <label key={option.key}><input type="checkbox" checked={preferences[option.key]} onChange={(event) => changePreference(option.key, event.target.checked)} /><span>{language === 'en' ? option.en : option.de}</span></label>)}
        {agents.length || agentsError ? <div className="notification-agent-settings"><strong>{language === 'en' ? 'Agent run notices' : 'Hinweise nach Agent'}</strong>
          {agentsError ? <p role="status">{language === 'en' ? 'Agent list unavailable.' : 'Agentenliste nicht verfügbar.'}</p> : agents.map((agent) =>
            <label key={agent.id}><input type="checkbox" checked={!preferences.mutedAgentIds.includes(agent.id)} onChange={(event) => changeAgentPreference(agent.id, event.target.checked)} /><AgentIdentity agent={agent} /></label>)}
          <p>{language === 'en' ? 'Only interrupted runs with a recorded agent ID are filtered here. Reviews and QA without one remain visible.' : 'Hier werden nur unterbrochene Läufe mit gespeicherter Agenten-ID gefiltert. Reviews und QA ohne eindeutige Zuordnung bleiben sichtbar.'}</p></div> : null}
        <div className="notification-calendar-settings"><strong>{language === 'en' ? 'Team calendar reminders' : 'Teamkalender-Erinnerungen'}</strong>
          <label><input type="checkbox" checked={reminderPreferences.enabled} onChange={(event) =>
            changeReminderPreferences({ enabled: event.currentTarget.checked })} />
            <span>{language === 'en' ? 'Remind me about my meetings and reviews' : 'An meine Meetings und Reviews erinnern'}</span></label>
          <label className="notification-reminder-field"><span>{language === 'en' ? 'Before start' : 'Vorlauf'}</span>
            <select value={reminderPreferences.leadMinutes} disabled={!reminderPreferences.enabled} onChange={(event) =>
              changeReminderPreferences({ leadMinutes: Number(event.currentTarget.value) as TeamReminderPreferences['leadMinutes'] })}>
              <option value={0}>{language === 'en' ? 'At start' : 'Zum Beginn'}</option><option value={5}>5 Min.</option>
              <option value={15}>15 Min.</option><option value={30}>30 Min.</option><option value={60}>1 Std.</option>
              <option value={1440}>1 Tag</option></select></label>
          <div className="notification-reminder-quiet"><span>{language === 'en' ? 'Quiet hours for team reminders' : 'Ruhezeit für Team-Erinnerungen'}</span>
            <label><span>{language === 'en' ? 'From' : 'Von'}</span><input type="time" value={reminderPreferences.quietStart}
              disabled={!reminderPreferences.enabled && !preferences.teamCardDue} onChange={(event) =>
                changeReminderPreferences({ quietStart: event.currentTarget.value })} /></label>
            <label><span>{language === 'en' ? 'Until' : 'Bis'}</span><input type="time" value={reminderPreferences.quietEnd}
              disabled={!reminderPreferences.enabled && !preferences.teamCardDue} onChange={(event) =>
                changeReminderPreferences({ quietEnd: event.currentTarget.value })} /></label></div>
          <p>{language === 'en' ? 'In-app only, on this device. Calendar reminders can appear up to 24 hours after a meeting starts; due task notices cover today and the previous 14 days when enabled.' : 'Nur in Branchloom auf diesem Gerät. Kalenderhinweise können bis zu 24 Stunden nach Terminbeginn erscheinen; eingeschaltete Aufgabenhinweise betreffen heute und die letzten 14 Tage.'}</p>
        </div>
        <p>{language === 'en' ? 'These settings affect this device only. Work remains available in its original view.' : 'Diese Auswahl gilt nur auf diesem Gerät. Die Vorgänge bleiben in ihren Ansichten erhalten.'}</p></fieldset> : null}
      {preferences.updates && update && update.phase !== 'unsupported' && update.phase !== 'current' && !showUpdateDock ? <ReleaseUpdateNotice state={update} onState={setUpdate} /> : null}
      {reminderPreferences.enabled && activeProjectId && onOpenTeamCalendar &&
        (calendarNotices.length > 0 || calendarError || calendarLimited) ? <>
        <div className="notification-list-heading"><strong>{language === 'en' ? 'Team calendar' : 'Teamkalender'}</strong>
          {calendarNotices.length ? <span>{calendarNotices.length} {language === 'en' ? 'due' : 'fällig'}</span> : null}</div>
        {calendarError ? <p className="notification-error" role="status">{calendarError}</p> : null}
        {calendarNotices.slice(0, 5).map((item) => <div key={`${item.scope.workspaceId}:${item.key}`}
          className="notification-item notification-reminder">
          <button type="button" className="notification-reminder-open" disabled={calendarOpening === item.key}
            onClick={() => {
              setCalendarOpening(item.key);
              void Promise.all([
                window.studio.teamWorkspace(item.scope.workspaceId),
                window.studio.teamCalendarEvents({ workspaceId: item.scope.workspaceId,
                  projectId: item.scope.projectId, expectedMemberId: item.scope.memberId }),
              ]).then(([workspace, page]) => {
                const current = page.events.find((event) => event.id === item.event.id &&
                  event.startsAt === item.event.startsAt && !event.cancelledAt &&
                  event.participantIds.includes(item.scope.memberId));
                if (currentTeamProject.current !== item.scope.projectId ||
                  workspace.member.id !== item.scope.memberId ||
                  !workspace.projects.some((project) => project.id === item.scope.projectId) || !current) {
                  if (workspace.member.id !== item.scope.memberId ||
                    !workspace.projects.some((project) => project.id === item.scope.projectId)) {
                    clearTeamReminderState(availableStorage(), item.scope);
                  }
                  setCalendarNotices((items) => items.filter((entry) =>
                    !(entry.scope.workspaceId === item.scope.workspaceId &&
                      entry.scope.memberId === item.scope.memberId && entry.key === item.key)));
                  setCalendarError(language === 'en' ? 'This event is no longer available.' : 'Dieser Termin ist nicht mehr aktuell.');
                  return;
                }
                setOpen(false);
                onOpenTeamCalendar({ workspaceId: item.scope.workspaceId, projectId: item.scope.projectId,
                  eventId: item.event.id, startsAt: item.event.startsAt });
              }).catch((reason: unknown) => {
                if (/access was revoked|not permitted/i.test(reason instanceof Error ? reason.message : String(reason))) {
                  clearTeamReminderState(availableStorage(), item.scope);
                }
                setCalendarNotices([]);
                setCalendarError(language === 'en' ? 'Team access could not be confirmed.' : 'Teamzugriff konnte nicht bestätigt werden.');
              }).finally(() => setCalendarOpening(''));
            }}>
            <span className="notification-item-meta"><span>{item.event.kind === 'review' ? 'Review' : 'Meeting'} · {new Date(item.event.startsAt).toLocaleString(language === 'en' ? 'en-US' : 'de-DE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              <span className="notification-new">{item.late ? (language === 'en' ? 'Missed' : 'Verpasst') : (language === 'en' ? 'Due' : 'Fällig')}</span></span>
            <strong>{item.event.title}</strong>
            <span className="notification-item-detail">{language === 'en' ? 'Open the source event' : 'Quelltermin öffnen'}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
          <div className="notification-reminder-actions"><button type="button" onClick={() => clearReminder(item, 'snooze')}>{language === 'en' ? 'Later (10 min)' : 'Später (10 Min.)'}</button>
            <button type="button" onClick={() => clearReminder(item, 'dismiss')}>{language === 'en' ? 'Dismiss reminder' : 'Hinweis erledigen'}</button></div>
        </div>)}
        {calendarNotices.length > 5 || calendarLimited ? <p className="notification-more">{calendarLimited
          ? (language === 'en' ? 'Some team calendars could not be checked.' : 'Einige Teamkalender konnten nicht geprüft werden.')
          : (language === 'en' ? 'More due reminders are waiting.' : 'Weitere Erinnerungen sind fällig.')}</p> : null}
      </> : null}
      {preferences.teamCardDue && activeProjectId && onOpenTeamCard &&
        (dueCards.length > 0 || dueCardsError || dueCardsLimited) ? <>
        <div className="notification-list-heading"><strong>{language === 'en' ? 'My due team tasks' : 'Meine fälligen Teamaufgaben'}</strong>
          {dueCards.length ? <span>{dueCards.length} {language === 'en' ? 'due' : 'fällig'}</span> : null}</div>
        {dueCardsError ? <p className="notification-error" role="status">{{
          load: language === 'en' ? 'Assigned tasks could not be checked.' : 'Teamaufgaben konnten nicht geprüft werden.',
          stale: language === 'en' ? 'This task is no longer a due assignment.' : 'Diese Aufgabe ist nicht mehr als fällige Zuweisung verfügbar.',
          access: language === 'en' ? 'Team access could not be confirmed.' : 'Teamzugriff konnte nicht bestätigt werden.',
        }[dueCardsError]}</p> : null}
        {dueCards.map((item) => <div key={`${item.scope.workspaceId}:${item.key}`}
          className="notification-item notification-reminder notification-due-card">
          <button type="button" className="notification-reminder-open" disabled={dueCardOpening === item.key}
            onClick={() => {
              setDueCardOpening(item.key);
              void Promise.all([
                window.studio.teamWorkspace(item.scope.workspaceId),
                window.studio.teamBoard({ workspaceId: item.scope.workspaceId, projectId: item.scope.projectId }),
              ]).then(([workspace, board]) => {
                const current = dueAssignedTeamCards(board, item.scope, [], new Date())
                  .find((entry) => entry.key === item.key);
                const project = workspace.projects.find((entry) => entry.id === item.scope.projectId);
                if (currentTeamProject.current !== item.scope.projectId ||
                  workspace.member.id !== item.scope.memberId || !project || !current) {
                  setDueCards((entries) => entries.filter((entry) =>
                    !(entry.scope.workspaceId === item.scope.workspaceId && entry.key === item.key)));
                  setDueCardsError('stale');
                  return;
                }
                dismissTeamCardDueNotice(availableStorage(), item.scope, item.key);
                setDueCards((entries) => entries.filter((entry) =>
                  !(entry.scope.workspaceId === item.scope.workspaceId && entry.key === item.key)));
                setOpen(false);
                onOpenTeamCard({ workspaceId: item.scope.workspaceId, projectId: item.scope.projectId,
                  projectName: project.name, cardId: item.card.id });
              }).catch(() => {
                setDueCards([]); setDueCardsError('access');
              }).finally(() => setDueCardOpening(''));
            }}>
            <span className="notification-item-meta"><span>{item.overdue ? (language === 'en' ? 'Overdue' : 'Überfällig') : (language === 'en' ? 'Due today' : 'Heute fällig')}
              {' · '}{item.card.plannedDueDate}</span><span className="notification-new">{language === 'en' ? 'Task' : 'Aufgabe'}</span></span>
            <strong>{item.card.title}</strong>
            <span className="notification-item-detail">{language === 'en' ? 'Open the assigned card' : 'Zugewiesene Karte öffnen'}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
          <div className="notification-reminder-actions"><button type="button" onClick={() => {
            dismissTeamCardDueNotice(availableStorage(), item.scope, item.key);
            setDueCards((entries) => entries.filter((entry) =>
              !(entry.scope.workspaceId === item.scope.workspaceId && entry.key === item.key)));
          }}>{language === 'en' ? 'Dismiss' : 'Hinweis erledigen'}</button></div>
        </div>)}
        {dueCardsLimited ? <p className="notification-more">{language === 'en'
          ? 'More assignments may exist outside the checked board or visible list.'
          : 'Weitere Aufgaben können außerhalb des geprüften Board-Ausschnitts oder dieser Liste liegen.'}</p> : null}
      </> : null}
      {preferences.teamMessages && activeProjectId && onOpenTeamDiscussion && (unreadTeam.length > 0 || teamError || teamLimited) ? <>
        <div className="notification-list-heading"><strong>{language === 'en' ? 'Team discussion' : 'Teamgespräch'}</strong>
          {unreadTeam.length > 0 ? <span>{unreadTeam.length} {language === 'en' ? 'new' : 'neu'}</span> : null}</div>
        {teamError ? <p className="notification-error" role="status">{teamError}</p> : null}
        {unreadTeam.slice(0, 5).map((item) => <button key={teamNoticeFingerprint(item)} type="button" className="notification-item"
          disabled={teamOpening === teamNoticeFingerprint(item)} onClick={() => {
            const id = teamNoticeFingerprint(item);
            setTeamOpening(id);
            void Promise.all([window.studio.listTeamProjectMessages({ workspaceId: item.workspaceId, expectedMemberId: item.memberId, projectId: item.projectId }),
              window.studio.teamConnections()])
              .then(([messages, connections]) => {
                if (currentTeamProject.current !== item.projectId) return;
                if (!connections.some((connection) => connection.workspaceId === item.workspaceId &&
                  connection.memberId === item.memberId)) {
                  setTeamNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                  return;
                }
                if (!messages.some((message) => message.id === item.message.id &&
                  message.projectId === item.projectId && message.authorId === item.message.authorId &&
                  (message.topicCardId ?? null) === (item.message.topicCardId ?? null))) {
                  setTeamNotices((current) => current.filter((other) => teamNoticeFingerprint(other) !== id));
                  setTeamError('Diese Teamnachricht ist nicht mehr im aktuellen Verlauf.');
                  return;
                }
                setTeamSeen((current) => recordSeenTeamMessages(availableStorage(), current, [id]));
                setOpen(false); onOpenTeamDiscussion({ workspaceId: item.workspaceId,
                  projectId: item.projectId, topicCardId: item.message.topicCardId ?? null }); })
              .catch(() => { setTeamNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                setTeamError('Teamzugriff konnte nicht bestätigt werden.'); })
              .finally(() => setTeamOpening(''));
          }}>
          <span className="notification-item-meta"><span>{language === 'en' ? 'Team · current project' : 'Team · aktuelles Projekt'}</span><span className="notification-new">Neu</span></span>
          <strong>{language === 'en' ? 'New team message' : 'Neue Teamnachricht'}</strong>
          <span className="notification-item-detail">{language === 'en' ? 'Open the discussion' : 'Gespräch öffnen'}</span><ArrowRight size={14} aria-hidden="true" />
        </button>)}
        {unreadTeam.length > 5 || teamLimited ? <p className="notification-more">{teamLimited
          ? (language === 'en' ? 'Some team connections could not be checked.' : 'Einige Teamverbindungen konnten nicht geprüft werden.')
          : (language === 'en' ? 'More team messages are waiting in this project.' : 'Weitere Teamnachrichten warten in diesem Projekt.')}</p> : null}
      </> : null}
      {preferences.teamMessages && activeProjectId && onOpenTeamDiscussion &&
        (unreadRuns.length > 0 || runError || runLimited) ? <>
        <div className="notification-list-heading"><strong>{language === 'en' ? 'Team runs' : 'Teamläufe'}</strong>
          {unreadRuns.length > 0 ? <span>{unreadRuns.length} {language === 'en' ? 'new' : 'neu'}</span> : null}</div>
        {runError ? <p className="notification-error" role="status">{runError}</p> : null}
        {unreadRuns.slice(0, 5).map((item) => {
          const id = teamRunNoticeFingerprint(item);
          return <button key={id} type="button" className="notification-item" disabled={runOpening === id}
            onClick={() => {
              setRunOpening(id);
              void Promise.all([
                window.studio.teamConnections(),
                window.studio.teamWorkspace(item.workspaceId),
                window.studio.listTeamTopicMutes({ workspaceId: item.workspaceId, expectedMemberId: item.memberId, projectId: item.projectId }),
                window.studio.teamCardRunEvents({ workspaceId: item.workspaceId, expectedMemberId: item.memberId, projectId: item.projectId,
                  cardId: item.event.cardId, runId: item.event.runId,
                  beforeSequence: item.event.sequence + 1 }),
              ]).then(([connections, workspace, muted, page]) => {
                if (currentTeamProject.current !== item.projectId) return;
                if (!connections.some((connection) => connection.workspaceId === item.workspaceId &&
                    connection.memberId === item.memberId) || workspace.member.id !== item.memberId ||
                    !workspace.projects.some((project) => project.id === item.projectId)) {
                  setRunNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                  return;
                }
                if (muted.includes(item.event.cardId)) {
                  setRunSeen((current) => recordRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, current, [id], MAX_TEAM_SEEN));
                  setRunNotices((current) => current.filter((other) => teamRunNoticeFingerprint(other) !== id));
                  return;
                }
                if (!page.events.some((event) => event.sequence === item.event.sequence &&
                  event.kind === item.event.kind && event.runId === item.event.runId &&
                  event.cardId === item.event.cardId)) {
                  setRunNotices((current) => current.filter((other) => teamRunNoticeFingerprint(other) !== id));
                  setRunError(language === 'en' ? 'This run update is no longer in the current source.' :
                    'Diese Laufmeldung ist nicht mehr in der aktuellen Quelle.');
                  return;
                }
                setRunSeen((current) => recordRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, current, [id], MAX_TEAM_SEEN));
                setOpen(false);
                onOpenTeamDiscussion({ workspaceId: item.workspaceId, projectId: item.projectId,
                  topicCardId: item.event.cardId, runId: item.event.runId });
              }).catch(() => {
                setRunNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                setRunError(language === 'en' ? 'Team access could not be confirmed.' :
                  'Teamzugriff konnte nicht bestätigt werden.');
              }).finally(() => setRunOpening(''));
            }}>
            <span className="notification-item-meta"><span>{language === 'en' ? 'Coordinator · current project' :
              'Koordinator · aktuelles Projekt'}</span><span className="notification-new">{language === 'en' ? 'New' : 'Neu'}</span></span>
            <strong>{runKindLabel[item.event.kind][language]}</strong>
            <span className="notification-item-detail">{item.event.cardTitle} · {runNoticeTime(item.event.occurredAt, language)} ·
              {' '}{language === 'en' ? 'Open run source' : 'Laufquelle öffnen'}</span><ArrowRight size={14} aria-hidden="true" />
          </button>;
        })}
        {unreadRuns.length > 5 || runLimited || (runTruncated && unreadRuns.length > 0) ?
          <p className="notification-more">{runLimited
            ? (language === 'en' ? 'Some team connections could not be checked.' :
              'Einige Teamverbindungen konnten nicht geprüft werden.')
            : runTruncated ? (language === 'en' ? 'Older run events are outside the checked window.' :
              'Ältere Laufereignisse liegen außerhalb des geprüften Ausschnitts.')
              : (language === 'en' ? 'More run updates are waiting in this project.' :
                'Weitere Laufmeldungen warten in diesem Projekt.')}</p> : null}
      </> : null}
      <div className="notification-list-heading"><strong>{language === 'en' ? 'Open work' : 'Offene Arbeit'}</strong>{unseen > 0 && shownPage ? <button type="button" onClick={() => markSeen(shownPage.items)}>{language === 'en' ? 'Mark recent as read' : 'Letzte als gelesen markieren'}</button> : null}</div>
      {error ? <p className="notification-error" role="alert">{error}</p> : null}
      {!page && !error ? <p className="notification-empty">{language === 'en' ? 'Loading…' : 'Lade Hinweise…'}</p> : null}
      {shownPage && shownPage.items.length === 0 ? <p className="notification-empty">{language === 'en' ? 'No visible open work.' : 'Keine angezeigten offenen Vorgänge.'}</p> : null}
      {shownPage?.items.slice(0, 5).map((item) => {
        const fresh = !seen.includes(notificationFingerprint(item));
        return <button key={item.id} type="button" className="notification-item" onClick={() => { markSeen([item]); setOpen(false); onOpenItem(item); }}>
          <span className="notification-item-meta"><span>{kindLabel[item.kind]} · {item.projectName}</span>{fresh ? <span className="notification-new">Neu</span> : null}</span>
          <strong>{item.title}</strong><span className="notification-item-detail">{item.detail}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>;
      })}
      {shownPage?.hasMore && (preferences.agentRuns || preferences.workflows || preferences.reviews) ? <p className="notification-more">{language === 'en' ? 'The badge covers the latest 100 open items; more are in Decisions.' : 'Die Zahl bezieht sich auf die letzten 100 offenen Einträge. Weitere stehen unter Entscheidungen.'}</p> : null}
      {page?.items.length ? <button type="button" className="notification-all" onClick={() => { setOpen(false); onOpenInbox(); }}>{language === 'en' ? 'All decisions' : 'Alle Entscheidungen'} <ArrowRight size={14} aria-hidden="true" /></button> : null}
    </section> : null}
    {preferences.updates && showUpdateDock && update && update.phase !== 'unsupported' && update.phase !== 'current' ? <ReleaseUpdateNotice state={update} onState={setUpdate} floating /> : null}
  </div>;
}
