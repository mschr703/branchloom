import { AgentIdentity } from './AgentIdentity';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { currentReview, sameReview } from '../team-review-followup';
import { PublishReviewFollowups, type ReviewFeed } from './ReviewFollowups';
import { reviewText } from './review-followup-language';
import { ArrowRight, Bell, SlidersHorizontal, X } from 'lucide-react';
import { eventNoticeText } from '../../shared/event-notice-text';
import type { EventNoticeTarget } from '../../shared/event-notices';
import type { GlobalInboxItem, GlobalInboxPage } from '../../shared/global-inbox';
import type { ReleaseUpdateState } from '../../shared/release-update';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import type { AgentPreset } from '../../shared/types';
import { languageLocale, russianCountForm, type LanguagePreference } from '../language';
import { inboxEntry } from './inbox-entry-language';
import { notificationCopy } from './notification-language';
import { teamMentionText } from './team-mentions-language';
import { eventNoticeCopy } from './event-notice-language';
import { planningText } from './project-planning-language';
import { EventNoticeSettings } from './EventNoticeSettings';
import { eventNoticeItem, useEventNotices } from '../event-notices';
import { INBOX_CHANGED_EVENT } from '../decision-navigation';
import { scheduleVisibleInboxRefresh } from '../inbox-refresh';
import { mentions } from '../team-mentions';
import { teamPeopleText } from './team-people-language';
import { useTeamMessageSignal } from '../team-message-signal';
import { loadTeamCalendarNotices, type TeamCalendarNotice } from '../team-calendar-notices';
import { loadTeamRunNotices, teamRunNoticeFingerprint, teamRunNoticeScopeKey,
  type TeamRunNotice } from '../team-run-notices';
import { dismissTeamCardDueNotice, dueAssignedTeamCards, loadTeamCardDueNotices,
  type TeamCardDueNotice } from '../team-card-due-notices';
import { clearTeamReminderState, dismissTeamReminder, dueTeamReminders, loadTeamReminderState,
  readTeamReminderPreferences, saveTeamReminderPreferences, snoozeTeamReminder,
  type TeamReminderAccount, type TeamReminderPreferences } from '../team-calendar-reminders';
import { OPEN_NOTIFICATION_SETTINGS, readNotificationPreferences, saveNotificationPreferences, setAgentMuted, showInboxNotification,
  type NotificationPreferences } from '../notification-preferences';
import { useBackgroundReminders, useClickedReminder } from '../background-reminders';
import { BackgroundReminderSettings } from './BackgroundReminderSettings';
import { ReleaseUpdateNotice } from './ReleaseUpdateNotice';
import { CommunityNotice } from './CommunityNotice';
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
  memberId: string; message: TeamProjectMessage;
  /** The message names this person, or it is an open question for the manager that this person runs. */
  about?: 'me' | 'manager';
  /** The title of the card that the message belongs to, as far as the server names it. */
  card?: string };
type TeamDiscussionScope = { workspaceId: string; projectId: string; memberId: string };
/** How many messages of other members are new, how many of them are meant for this person, and where the newest one was written.
 * A message for this person comes first. */
export type TeamUnread = TeamDiscussionScope & { count: number; mentions: number; topicCardId: string | null;
  /** The new messages of each conversation. The general one has an empty key. */ topics: Record<string, number> };

function teamScopeKey(item: TeamDiscussionScope): string {
  return `${item.workspaceId}:${item.memberId}:${item.projectId}`;
}

/** Titles of the cards that were written about. They are read again with the next new message. */
const cardTitles = new Map<string, { version: string; asked: string; titles: Map<string, string> }>();
async function readCardTitles(scope: TeamDiscussionScope, topicCardId: string, asked: string): Promise<Map<string, string> | undefined> {
  if (typeof window.studio.teamDiscussionPage !== 'function') return undefined;
  const key = teamScopeKey(scope), known = cardTitles.get(key);
  if (known?.asked === asked) return known.titles;
  const { topicCatalog: catalog } = await window.studio.teamDiscussionPage({ workspaceId: scope.workspaceId, projectId: scope.projectId,
    expectedMemberId: scope.memberId, topicCardId, ...(known && { catalogVersion: known.version }) });
  if (catalog?.cards) cardTitles.set(key, { version: catalog.version, asked, titles: new Map(catalog.cards.map(card => [card.id, card.title])) });
  else if (catalog && known) known.asked = asked;
  else cardTitles.delete(key);
  return cardTitles.get(key)?.titles;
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

function noticeTime(occurredAt: string, language: LanguagePreference): string {
  const date = new Date(occurredAt);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(languageLocale(language), {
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
    const { id, displayName: name, role } = workspace.member;
    const people = [{ id, name }, ...messages.map((message) => ({ id: message.authorId, name: message.authorName }))];
    const about = ({ body, managerAnswerId }: TeamProjectMessage): TeamDiscussionNotice['about'] => mentions(body, people[0]!, people) ? 'me'
      : role === 'owner' && managerAnswerId === null ? 'manager' : undefined;
    const scope = { workspaceId: connection.workspaceId, projectId, memberId: connection.memberId };
    const others = messages.filter((message) => message.projectId === projectId && message.authorId !== connection.memberId &&
      !muted.includes(message.topicCardId ?? null));
    const topic = others.find((message) => message.topicCardId)?.topicCardId;
    // Without a title the line still names the person.
    const titles = topic ? await readCardTitles(scope, topic, others.map(message => message.id).join()).catch(() => undefined) : undefined;
    return { scope, items: others.map((message) => ({ ...scope, message, about: about(message),
      card: message.topicCardId ? titles?.get(message.topicCardId) : undefined })) };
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

export function recordSeenNotifications(storage: Pick<Storage, 'setItem'> | null, current: string[], items: Array<Pick<GlobalInboxItem, 'id' | 'recordedAt'>>): string[] {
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

const preferenceOptions = ['teamMessages', 'teamCardDue', 'agentRuns', 'workflows', 'reviews', 'updates'] as const satisfies readonly Exclude<keyof NotificationPreferences, 'mutedAgentIds'>[];

type NotificationError = '' | 'calendarError' | 'teamError' | 'runError' | 'eventStale' | 'teamStale' | 'runStale' | 'accessError';

export function NotificationCenter({ onOpenItem, onOpenInbox, onOpenTeamDiscussion, onOpenTeamCalendar, onOpenTeamCard, onTeamUnread,
  activeProjectId, reminderAccount, teamsReady = true, completedWork = false, language = 'de' }: {
  completedWork?: boolean;
  /** False while the shared projects of this device are still loading. */
  teamsReady?: boolean;
  reminderAccount?: TeamReminderAccount | null;
  onOpenItem: (item: GlobalInboxItem | EventNoticeTarget) => void;
  onOpenInbox: () => void;
  onOpenTeamDiscussion?: (target: { workspaceId: string; projectId: string; topicCardId: string | null;
    runId?: string }) => void;
  /** The chat button shows new team messages. The number on the bell leaves them out. */
  onTeamUnread?: (unread: TeamUnread | null) => void;
  onOpenTeamCalendar?: (target: { workspaceId: string; projectId: string; eventId: string; startsAt: string }) => void;
  onOpenTeamCard?: (target: { workspaceId: string; projectId: string; projectName: string; cardId: string }) => void;
  activeProjectId?: string | null;
  language?: LanguagePreference;
}) {
  const t = notificationCopy[language];
  const locale = languageLocale(language);
  function newCount(count: number) {
    const word = language === 'ru' ? russianCountForm(count, t.oneNew, t.newCount, t.newCount)
      : count === 1 ? t.oneNew : t.newCount;
    return `${count} ${word}`;
  }
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preferences, setPreferences] = useState(() => readNotificationPreferences(availableStorage()));
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentsError, setAgentsError] = useState(false);
  const [page, setPage] = useState<GlobalInboxPage | null>(null);
  const [error, setError] = useState(false);
  const [seen, setSeen] = useState(() => readSeenNotifications(availableStorage()));
  const [update, setUpdate] = useState<ReleaseUpdateState | null>(null);
  const [showUpdateDock, setShowUpdateDock] = useState(false);
  const [teamNotices, setTeamNotices] = useState<TeamDiscussionNotice[]>([]);
  // The last confirmed read. Unlike the list it stays during the next read, so the number on the chat button does not blink.
  const [chatNotices, setChatNotices] = useState<TeamDiscussionNotice[]>([]);
  const [teamLimited, setTeamLimited] = useState(false);
  const [teamSeen, setTeamSeen] = useState(() => readSeenTeamMessages(availableStorage()));
  const [teamBaselines, setTeamBaselines] = useState(() => readTeamBaselines(availableStorage()));
  const teamBaselinesRef = useRef(teamBaselines);
  teamBaselinesRef.current = teamBaselines;
  const [teamError, setTeamError] = useState<NotificationError>('');
  const [teamOpening, setTeamOpening] = useState('');
  const [runNotices, setRunNotices] = useState<TeamRunNotice[]>([]);
  const [runLimited, setRunLimited] = useState(false);
  const [runTruncated, setRunTruncated] = useState(false);
  const [runError, setRunError] = useState<NotificationError>('');
  const [runOpening, setRunOpening] = useState('');
  const [runSeen, setRunSeen] = useState(() => readRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, MAX_TEAM_SEEN));
  const [runBaselines, setRunBaselines] = useState(() => readRunIds(availableStorage(), TEAM_RUN_BASELINE_KEY, 500));
  const runBaselinesRef = useRef(runBaselines);
  runBaselinesRef.current = runBaselines;
  const [reminderPreferences, setReminderPreferences] = useState(() => readTeamReminderPreferences(availableStorage()));
  const background = useBackgroundReminders(availableStorage, reminderPreferences, language);
  const [clickedError, setClickedError] = useState<'' | 'eventStale' | 'accessError'>('');
  useClickedReminder(teamsReady, onOpenTeamCalendar, (reason) => { setClickedError(reason); setOpen(true); });
  const [calendarNotices, setCalendarNotices] = useState<TeamCalendarNotice[]>([]);
  const [calendarLimited, setCalendarLimited] = useState(false);
  const [calendarError, setCalendarError] = useState<NotificationError>('');
  const [calendarOpening, setCalendarOpening] = useState('');
  const [dueCards, setDueCards] = useState<TeamCardDueNotice[]>([]);
  const [dueCardsLimited, setDueCardsLimited] = useState(false);
  const [dueCardsError, setDueCardsError] = useState<'' | 'load' | 'stale' | 'access'>('');
  const [dueCardOpening, setDueCardOpening] = useState('');
  const eventText = eventNoticeCopy[language];
  const eventNotices = useEventNotices(language, preferences.mutedAgentIds, (target) => {
    if (!target) { setSettingsOpen(false); setOpen(true); return; }
    const known = eventNotices.status?.recent.find((item) => item.open.id === target.id);
    if (known) markSeen([eventNoticeItem(known)]);
    setOpen(false);
    onOpenItem(target);
  });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const teamRefresh = useRef<(() => void) | null>(null);
  const runRefresh = useRef<(() => void) | null>(null);
  const calendarRefresh = useRef<(() => void) | null>(null);
  const dueCardRefresh = useRef<(() => void) | null>(null);
  const currentTeamProject = useRef(activeProjectId);
  currentTeamProject.current = activeProjectId;
  // A project can remain selected while its saved account changes. Invalidate old reads
  // and pending navigation before a new account can see the previous member's reminders.
  const reminderEpoch = useRef(0);
  const reminderIdentity = JSON.stringify([activeProjectId, reminderAccount?.workspaceId,
    reminderAccount?.memberId, reminderAccount === null]);
  useLayoutEffect(() => {
    setCalendarNotices([]); setCalendarError(''); setCalendarLimited(false); setCalendarOpening('');
    setDueCards([]); setDueCardsError(''); setDueCardsLimited(false); setDueCardOpening('');
    return () => { reminderEpoch.current++; };
  }, [reminderIdentity]);

  useEffect(() => {
    if (reminderAccount === null || !activeProjectId || !onOpenTeamCard || !preferences.teamCardDue ||
      typeof window.studio?.teamConnections !== 'function') {
      setDueCards([]); setDueCardsLimited(false); setDueCardsError(''); dueCardRefresh.current = null; return;
    }
    const epoch = reminderEpoch.current;
    let active = true;
    let generation = 0;
    const refresh = () => {
      if (document.hidden || epoch !== reminderEpoch.current) return;
      const requestId = ++generation;
      setDueCards([]); setDueCardsLimited(false); setDueCardsError('');
      void loadTeamCardDueNotices(activeProjectId, true,
        { start: reminderPreferences.quietStart, end: reminderPreferences.quietEnd },
        availableStorage(), undefined, reminderAccount).then((page) => {
          if (active && epoch === reminderEpoch.current && requestId === generation) {
            setDueCards(page.items); setDueCardsLimited(page.limited);
          }
        }).catch(() => {
          if (active && epoch === reminderEpoch.current && requestId === generation) setDueCardsError('load');
        });
    };
    dueCardRefresh.current = refresh;
    refresh();
    const timer = setInterval(refresh, 30_000);
    const visible = () => { if (document.hidden) { generation++; setDueCards([]); } else refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; generation++; clearInterval(timer); dueCardRefresh.current = null;
      document.removeEventListener('visibilitychange', visible); };
  }, [reminderIdentity, Boolean(onOpenTeamCard), preferences.teamCardDue,
    reminderPreferences.quietStart, reminderPreferences.quietEnd]);

  useEffect(() => {
    if (reminderAccount === null || !activeProjectId || !onOpenTeamCalendar || typeof window.studio?.teamConnections !== 'function') {
      setCalendarNotices([]); setCalendarLimited(false); setCalendarError(''); calendarRefresh.current = null; return;
    }
    const epoch = reminderEpoch.current;
    let active = true;
    let generation = 0;
    const refresh = () => {
      if (document.hidden || epoch !== reminderEpoch.current) return;
      const requestId = ++generation;
      setCalendarNotices([]); setCalendarLimited(false); setCalendarError('');
      void loadTeamCalendarNotices(activeProjectId, reminderPreferences, availableStorage(), undefined, reminderAccount).then((page) => {
        if (active && epoch === reminderEpoch.current && requestId === generation) {
          const currentTime = Date.now();
          const storage = availableStorage();
          setCalendarNotices(page.items.flatMap((item) => {
            if (!dueTeamReminders([item.event], item.scope, reminderPreferences,
              loadTeamReminderState(storage, item.scope), new Date(currentTime)).length) return [];
            return [item.review && !currentReview(item.review, currentTime) ? { ...item, review: undefined } : item];
          }));
          setCalendarLimited(page.limited);
        }
      }).catch(() => {
        if (active && epoch === reminderEpoch.current && requestId === generation) setCalendarError('calendarError');
      });
    };
    calendarRefresh.current = refresh;
    refresh();
    window.addEventListener('branchloom:calendar-changed', refresh);
    const timer = setInterval(refresh, 30_000);
    const visible = () => {
      if (document.hidden) { generation++; setCalendarNotices([]); }
      else refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; generation++; clearInterval(timer); calendarRefresh.current = null;
      window.removeEventListener('branchloom:calendar-changed', refresh);
      document.removeEventListener('visibilitychange', visible); };
  }, [reminderIdentity, Boolean(onOpenTeamCalendar), reminderPreferences]);

  useEffect(() => {
    if (!activeProjectId || !onOpenTeamDiscussion || typeof window.studio?.teamConnections !== 'function') {
      setTeamNotices([]); setChatNotices([]); setTeamLimited(false); setTeamError(''); return;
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
          setTeamNotices(next.items); setChatNotices(next.items); setTeamLimited(next.limited);
        }
      }).catch(() => { if (alive && current === generation) { setChatNotices([]); setTeamError('teamError'); } })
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
  const reading = useRef(open);
  reading.current = open;
  // A new look empties the open list for a moment. Nobody loses the line they are reading.
  useTeamMessageSignal(onOpenTeamDiscussion && reminderAccount?.workspaceId, activeProjectId, () => { if (!reading.current) teamRefresh.current?.(); });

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
        setRunError('runError'); });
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
  }, [activeProjectId, Boolean(onOpenTeamDiscussion), preferences.teamMessages]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (typeof window.studio?.globalInboxItems !== 'function') return;
      const current = ++request.current;
      void window.studio.globalInboxItems({}).then((next) => {
        if (alive && current === request.current) { setPage(next); setError(false); }
      }).catch(() => { if (alive && current === request.current) setError(true); });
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
    if (!open) { setClickedError(''); return; }
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  useEffect(() => {
    const show = () => {
      flushSync(() => { setOpen(true); setSettingsOpen(true); });
      root.current?.querySelector<HTMLInputElement>('.notification-preferences input')?.focus();
    };
    window.addEventListener(OPEN_NOTIFICATION_SETTINGS, show);
    return () => window.removeEventListener(OPEN_NOTIFICATION_SETTINGS, show);
  }, []);

  function markSeen(items: Array<Pick<GlobalInboxItem, 'id' | 'recordedAt'>>) {
    setSeen((current) => recordSeenNotifications(availableStorage(), current, items));
  }

  const shownPage = page ? { ...page, items: page.items.filter((item) => showInboxNotification(item, preferences)) } : null;
  const unseen = unreadRecentCount(shownPage, seen);
  const updateCount = preferences.updates && hasActionableUpdate(update) ? 1 : 0;
  const isNewMessage = (item: TeamDiscussionNotice) => item.projectId === activeProjectId &&
    preferences.teamMessages &&
    teamBaselines.includes(teamScopeKey(item)) &&
    !teamSeen.includes(teamNoticeFingerprint(item));
  // A message for this person must not disappear behind five newer ones.
  const unreadTeam = teamNotices.filter(isNewMessage).sort((a, b) => Number(!!b.about) - Number(!!a.about));
  const unreadChat = chatNotices.filter(isNewMessage);
  const forMe = unreadChat.filter(item => item.about);
  const newest = forMe[0] ?? unreadChat[0];
  const topics: Record<string, number> = {};
  for (const { message } of unreadChat) topics[message.topicCardId ?? ''] = (topics[message.topicCardId ?? ''] ?? 0) + 1;
  useEffect(() => {
    onTeamUnread?.(newest ? { count: unreadChat.length, mentions: forMe.length, workspaceId: newest.workspaceId, projectId: newest.projectId,
      memberId: newest.memberId, topicCardId: newest.message.topicCardId ?? null, topics } : null);
  }, [newest && teamNoticeFingerprint(newest), JSON.stringify(topics), forMe.length]);
  const unreadRuns = runNotices.filter((item) => item.projectId === activeProjectId &&
    preferences.teamMessages && runBaselines.includes(teamRunNoticeScopeKey(item)) &&
    !runSeen.includes(teamRunNoticeFingerprint(item)));
  // The inbox below already lists some of the same work. One event appears once.
  const newEvents = (eventNotices.status?.recent ?? []).filter((item) => !shownPage?.items.some((other) => other.id === item.open.id) &&
    !seen.includes(notificationFingerprint(eventNoticeItem(item))));
  const badge = unseen + newEvents.length + unreadRuns.length + calendarNotices.length + dueCards.length + updateCount;
  const label = t.notifications;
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
    window.dispatchEvent(new Event('branchloom:calendar-reminders-changed'));
  }
  function clearReminder(item: TeamCalendarNotice, action: 'dismiss' | 'snooze') {
    const storage = availableStorage();
    const state = loadTeamReminderState(storage, item.scope);
    const until = Date.now() + 10 * 60_000;
    if (action === 'dismiss') dismissTeamReminder(storage, item.scope, state, item.key);
    else snoozeTeamReminder(storage, item.scope, state, item.key, new Date(until));
    window.dispatchEvent(new Event('branchloom:calendar-reminders-changed'));
    setCalendarNotices((current) => current.filter((entry) =>
      !(entry.scope.workspaceId === item.scope.workspaceId &&
        entry.scope.memberId === item.scope.memberId && entry.key === item.key)));
  }

  const reviews = reviewText(language);
  const publish = useContext(PublishReviewFollowups);
  const visibleNotices = useRef(calendarNotices);
  const checkingReview = useRef(false);
  const openReview: ReviewFeed['open'] = async (target, to, valid = () => true) => {
    const epoch = reminderEpoch.current;
    const visible = () => epoch === reminderEpoch.current && !document.hidden && valid() &&
      visibleNotices.current.some(item => item.review && sameReview(item.review, target));
    if (checkingReview.current || !visible() || (to === 'calendar' ? !onOpenTeamCalendar : !onOpenTeamDiscussion))
      return false;
    checkingReview.current = true;
    const { workspaceId, projectId, memberId } = target;
    const key = target.eventId + '@' + target.startsAt;
    setCalendarOpening(key);
    try {
      const storage = availableStorage();
      const page = await loadTeamCalendarNotices(projectId, reminderPreferences, storage, undefined, { workspaceId, memberId });
      if (!visible()) return false;
      const notice = page.items.find(item => item.review && sameReview(item.review, target));
      const now = new Date();
      if (!notice?.review || !currentReview(notice.review, now.getTime()) || !dueTeamReminders([notice.event],
        notice.scope, reminderPreferences, loadTeamReminderState(storage, notice.scope, now), now).length) {
        // A failed or empty scoped read invalidates every old title from that account.
        setCalendarNotices(items => items.filter(item => item.scope.workspaceId !== workspaceId ||
          item.scope.memberId !== memberId || (!page.limited && page.items.length > 0 && item.key !== key)));
        setCalendarError(page.limited ? 'accessError' : 'eventStale');
        return false;
      }
      setOpen(false);
      if (to === 'calendar') onOpenTeamCalendar?.({ workspaceId, projectId, eventId: target.eventId, startsAt: target.startsAt });
      else onOpenTeamDiscussion?.({ workspaceId, projectId, topicCardId: target.cardId });
      return true;
    } catch {
      if (visible()) { setCalendarNotices([]); setCalendarError('accessError'); }
      return false;
    } finally {
      checkingReview.current = false;
      if (epoch === reminderEpoch.current) setCalendarOpening('');
    }
  };
  useLayoutEffect(() => {
    visibleNotices.current = calendarNotices;
    const active = calendarNotices.flatMap(item => item.review ? [item.review] : []);
    if (!publish || !active.length || !onOpenTeamDiscussion || !onOpenTeamCalendar) return;
    publish({ reviews: active, open: openReview, dismiss: target => {
      const item = visibleNotices.current.find(entry => entry.review && sameReview(entry.review, target));
      if (item) clearReminder(item, 'dismiss');
    } });
    return () => publish(null);
  }, [calendarNotices, publish, Boolean(onOpenTeamDiscussion), Boolean(onOpenTeamCalendar)]);

  return <div className="notification-center" ref={root}>
    <button ref={trigger} className="icon-button notification-trigger" type="button" title={label}
      aria-label={`${label}${badge ? `: ${newCount(badge)}` : ''}`}
      aria-expanded={open} aria-haspopup="dialog" onClick={() => {
        if (!open) { teamRefresh.current?.(); runRefresh.current?.(); calendarRefresh.current?.(); dueCardRefresh.current?.(); void eventNotices.refresh(); }
        setOpen((value) => !value);
      }}>
      <Bell size={17} aria-hidden="true" />{badge ? <span className="notification-count" aria-hidden="true">{badge > 99 ? '99+' : badge}</span> : null}
    </button>
    {open ? <section className="notification-panel" role="dialog" aria-label={label}>
      <header className="notification-heading"><h2>{label}</h2><div className="notification-heading-actions"><button type="button" className="icon-button" aria-label={t.settings} aria-expanded={settingsOpen} onClick={() => setSettingsOpen((value) => !value)}><SlidersHorizontal size={16} /></button><button type="button" className="icon-button" aria-label={t.close} onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={16} /></button></div></header>
      {settingsOpen ? <fieldset className="notification-preferences"><legend>{t.showFor}</legend>{preferenceOptions.map((option) => <label key={option}><input type="checkbox" checked={preferences[option]} onChange={(event) => changePreference(option, event.target.checked)} /><span>{t[option]}</span></label>)}
        {agents.length || agentsError ? <div className="notification-agent-settings"><strong>{t.agentNotices}</strong>
          {agentsError ? <p role="status">{t.agentError}</p> : agents.map((agent) =>
            <label key={agent.id}><input type="checkbox" checked={!preferences.mutedAgentIds.includes(agent.id)} onChange={(event) => changeAgentPreference(agent.id, event.target.checked)} /><AgentIdentity agent={agent} /></label>)}
          <p>{t.agentHint}</p></div> : null}
        {eventNotices.status ? <EventNoticeSettings status={eventNotices.status} failed={eventNotices.failed} language={language}
          onSave={(change) => { void eventNotices.save(change); }} /> : null}
        <div className="notification-calendar-settings"><strong>{t.calendarReminders}</strong>
          <label><input type="checkbox" checked={reminderPreferences.enabled} onChange={(event) =>
            changeReminderPreferences({ enabled: event.currentTarget.checked })} />
            <span>{t.remindMe}</span></label>
          <label className="notification-reminder-field"><span>{t.lead}</span>
            <select value={reminderPreferences.leadMinutes} disabled={!reminderPreferences.enabled} onChange={(event) =>
              changeReminderPreferences({ leadMinutes: Number(event.currentTarget.value) as TeamReminderPreferences['leadMinutes'] })}>
              <option value={0}>{t.atStart}</option>
              {[5, 15, 30, 60, 1440].map(minutes => {
                const unit = minutes < 60 ? 'minute' : minutes === 60 ? 'hour' : 'day';
                return <option key={minutes} value={minutes}>{new Intl.NumberFormat(locale, { style: 'unit', unit })
                  .format(minutes < 60 ? minutes : 1)}</option>;
              })}</select></label>
          <div className="notification-reminder-quiet"><span>{t.quiet}</span>
            <label><span>{t.from}</span><input type="time" value={reminderPreferences.quietStart}
              disabled={!reminderPreferences.enabled && !preferences.teamCardDue} onChange={(event) =>
                changeReminderPreferences({ quietStart: event.currentTarget.value })} /></label>
            <label><span>{t.until}</span><input type="time" value={reminderPreferences.quietEnd}
              disabled={!reminderPreferences.enabled && !preferences.teamCardDue} onChange={(event) =>
                changeReminderPreferences({ quietEnd: event.currentTarget.value })} /></label></div>
          <p>{t.scopeHint}</p>
          <BackgroundReminderSettings status={background.status} paused={!reminderPreferences.enabled} language={language}
            onSave={background.save} onRefresh={background.refresh} />
        </div>
        <p>{t.deviceHint}</p></fieldset> : null}
      {clickedError ? <p className="notification-error" role="status">{t[clickedError]}</p> : null}
      {preferences.updates && update && update.phase !== 'unsupported' && update.phase !== 'current' && !showUpdateDock ? <ReleaseUpdateNotice state={update} onState={setUpdate} language={language} /> : null}
      {reminderPreferences.enabled && activeProjectId && onOpenTeamCalendar &&
        (calendarNotices.length > 0 || calendarError || calendarLimited) ? <>
        <div className="notification-list-heading"><strong>{t.calendar}</strong>
          {calendarNotices.length ? <span>{calendarNotices.length} {t.dueCount}</span> : null}</div>
        {calendarError ? <p className="notification-error" role="status">{t[calendarError]}</p> : null}
        {calendarNotices.slice(0, 5).map((item) => <div key={`${item.scope.workspaceId}:${item.key}`}
          className="notification-item notification-reminder">
          <button type="button" className="notification-reminder-open" disabled={calendarOpening === item.key}
            onClick={() => {
              if (item.review) { void openReview(item.review, 'calendar'); return; }
              const epoch = reminderEpoch.current;
              setCalendarOpening(item.key);
              void window.studio.teamWorkspace(item.scope.workspaceId).then(async workspace => {
                if (epoch !== reminderEpoch.current) return;
                const page = await window.studio.teamCalendarEvents({ workspaceId: item.scope.workspaceId,
                  projectId: item.scope.projectId, expectedMemberId: item.scope.memberId });
                if (epoch !== reminderEpoch.current) return;
                const current = page.events.find((event) => event.id === item.event.id &&
                  event.startsAt === item.event.startsAt && !event.cancelledAt &&
                  event.participantIds.includes(item.scope.memberId));
                if (currentTeamProject.current !== item.scope.projectId ||
                  workspace.member.id !== item.scope.memberId ||
                  !workspace.projects.some((project) => project.id === item.scope.projectId && !project.archived) || !current) {
                  if (workspace.member.id !== item.scope.memberId ||
                    !workspace.projects.some((project) => project.id === item.scope.projectId)) {
                    clearTeamReminderState(availableStorage(), item.scope);
                  }
                  setCalendarNotices((items) => items.filter((entry) =>
                    !(entry.scope.workspaceId === item.scope.workspaceId &&
                      entry.scope.memberId === item.scope.memberId && entry.key === item.key)));
                  setCalendarError('eventStale');
                  return;
                }
                setOpen(false);
                onOpenTeamCalendar({ workspaceId: item.scope.workspaceId, projectId: item.scope.projectId,
                  eventId: item.event.id, startsAt: item.event.startsAt });
              }).catch((reason: unknown) => {
                if (epoch !== reminderEpoch.current) return;
                if (/access was revoked|not permitted/i.test(reason instanceof Error ? reason.message : String(reason))) {
                  clearTeamReminderState(availableStorage(), item.scope);
                }
                setCalendarNotices([]);
                setCalendarError('accessError');
              }).finally(() => { if (epoch === reminderEpoch.current) setCalendarOpening(''); });
            }}>
            <span className="notification-item-meta"><span>{item.event.kind === 'review' ? t.review : t.meeting} · {noticeTime(item.event.startsAt, language)}</span>
              <span className="notification-new">{item.review ? reviews('ended') : item.late ? t.missed : t.due}</span></span>
            <strong>{item.event.title}</strong>
            <span className="notification-item-detail">{item.review ?
              <>{reviews('subject')} · <bdi>{item.review.cardTitle}</bdi></> : t.openEvent}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
          <div className="notification-reminder-actions">
            {item.review && onOpenTeamDiscussion && <button type="button" disabled={calendarOpening === item.key}
              onClick={() => void openReview(item.review!, 'discussion')}>{reviews('discussion')}</button>}
            <button type="button" onClick={() => clearReminder(item, 'snooze')}>{t.snooze}</button>
            <button type="button" onClick={() => clearReminder(item, 'dismiss')}>{t.dismissReminder}</button></div>
        </div>)}
        {calendarNotices.length > 5 || calendarLimited ? <p className="notification-more">{calendarLimited
          ? t.calendarLimited
          : t.moreReminders}</p> : null}
      </> : null}
      {preferences.teamCardDue && activeProjectId && onOpenTeamCard &&
        (dueCards.length > 0 || dueCardsError || dueCardsLimited) ? <>
        <div className="notification-list-heading"><strong>{t.teamCardDue}</strong>
          {dueCards.length ? <span>{dueCards.length} {t.dueCount}</span> : null}</div>
        {dueCardsError ? <p className="notification-error" role="status">{{
          load: t.tasksError,
          stale: t.taskStale,
          access: t.accessError,
        }[dueCardsError]}</p> : null}
        {dueCards.map((item) => <div key={`${item.scope.workspaceId}:${item.key}`}
          className="notification-item notification-reminder notification-due-card">
          <button type="button" className="notification-reminder-open" disabled={dueCardOpening === item.key}
            onClick={() => {
              const epoch = reminderEpoch.current;
              setDueCardOpening(item.key);
              void window.studio.teamWorkspace(item.scope.workspaceId).then(async workspace => {
                if (epoch !== reminderEpoch.current) return;
                const board = await window.studio.teamBoard({ workspaceId: item.scope.workspaceId, projectId: item.scope.projectId,
                  expectedMemberId: item.scope.memberId });
                if (epoch !== reminderEpoch.current) return;
                const current = dueAssignedTeamCards(board, item.scope, [], new Date())
                  .find((entry) => entry.key === item.key);
                const project = workspace.projects.find((entry) => entry.id === item.scope.projectId);
                if (currentTeamProject.current !== item.scope.projectId ||
                  workspace.member.id !== item.scope.memberId || !project || project.archived || !current) {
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
                if (epoch !== reminderEpoch.current) return;
                setDueCards([]); setDueCardsError('access');
              }).finally(() => { if (epoch === reminderEpoch.current) setDueCardOpening(''); });
            }}>
            <span className="notification-item-meta"><span>{item.overdue ? t.overdue : t.dueToday}
              {item.card.plannedDueDate && <> · <time dateTime={item.card.plannedDueDate}>
                {new Date(item.card.plannedDueDate).toLocaleDateString(locale, { timeZone: 'UTC' })}
              </time></>}</span><span className="notification-new">{t.task}</span></span>
            <strong>{item.card.title}</strong>
            <span className="notification-item-detail">{t.openTask}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
          <div className="notification-reminder-actions"><button type="button" onClick={() => {
            dismissTeamCardDueNotice(availableStorage(), item.scope, item.key);
            setDueCards((entries) => entries.filter((entry) =>
              !(entry.scope.workspaceId === item.scope.workspaceId && entry.key === item.key)));
          }}>{t.dismiss}</button></div>
        </div>)}
        {dueCardsLimited ? <p className="notification-more">{t.tasksLimited}</p> : null}
      </> : null}
      {preferences.teamMessages && activeProjectId && onOpenTeamDiscussion && (unreadTeam.length > 0 || teamError || teamLimited) ? <>
        <div className="notification-list-heading"><strong>{t.discussion}</strong>
          {unreadTeam.length > 0 ? <span>{newCount(unreadTeam.length)}</span> : null}</div>
        {teamError ? <p className="notification-error" role="status">{t[teamError]}</p> : null}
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
                  setTeamError('teamStale');
                  return;
                }
                setTeamSeen((current) => recordSeenTeamMessages(availableStorage(), current, [id]));
                setOpen(false); onOpenTeamDiscussion({ workspaceId: item.workspaceId,
                  projectId: item.projectId, topicCardId: item.message.topicCardId ?? null }); })
              .catch(() => { setTeamNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                setTeamError('accessError'); })
              .finally(() => setTeamOpening(''));
          }}>
          <span className="notification-item-meta"><span>{item.message.topicCardId ? <bdi>{item.card ?? t.cardConversation}</bdi> : teamPeopleText[language].general}</span><span className="notification-new">{t.fresh}</span></span>
          <strong>{item.about ? teamMentionText.text(language, item.about === 'me' ? '{0} hat dich erwähnt' : '{0} fragt den Manager', item.message.authorName) : <bdi>{item.message.authorName}</bdi>}</strong>
          <span className="notification-item-detail"><time dateTime={item.message.createdAt}>{noticeTime(item.message.createdAt, language)}</time></span><ArrowRight size={14} aria-hidden="true" />
        </button>)}
        {unreadTeam.length > 5 || teamLimited ? <p className="notification-more">{teamLimited
          ? t.teamsLimited
          : t.moreMessages}</p> : null}
      </> : null}
      {preferences.teamMessages && activeProjectId && onOpenTeamDiscussion &&
        (unreadRuns.length > 0 || runError || runLimited) ? <>
        <div className="notification-list-heading"><strong>{t.teamRuns}</strong>
          {unreadRuns.length > 0 ? <span>{newCount(unreadRuns.length)}</span> : null}</div>
        {runError ? <p className="notification-error" role="status">{t[runError]}</p> : null}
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
                  setRunError('runStale');
                  return;
                }
                setRunSeen((current) => recordRunIds(availableStorage(), TEAM_RUN_SEEN_KEY, current, [id], MAX_TEAM_SEEN));
                setOpen(false);
                onOpenTeamDiscussion({ workspaceId: item.workspaceId, projectId: item.projectId,
                  topicCardId: item.event.cardId, runId: item.event.runId });
              }).catch(() => {
                setRunNotices((current) => current.filter((other) => other.workspaceId !== item.workspaceId));
                setRunError('accessError');
              }).finally(() => setRunOpening(''));
            }}>
            <span className="notification-item-meta"><span>{t.currentCoordinator}</span><span className="notification-new">{t.fresh}</span></span>
            <strong>{t[item.event.kind]}</strong>
            <span className="notification-item-detail">{item.event.cardTitle} · {noticeTime(item.event.occurredAt, language)} ·
              {' '}{t.openRun}</span><ArrowRight size={14} aria-hidden="true" />
          </button>;
        })}
        {unreadRuns.length > 5 || runLimited || (runTruncated && unreadRuns.length > 0) ?
          <p className="notification-more">{runLimited
            ? t.teamsLimited
            : runTruncated ? t.olderEvents
              : t.moreRuns}</p> : null}
      </> : null}
      {newEvents.length ? <>
        <div className="notification-list-heading event-notice-heading"><strong>{eventText.list}</strong>
          <button type="button" onClick={() => markSeen(newEvents.map(eventNoticeItem))}>{eventText.markRead}</button></div>
        {newEvents.slice(0, 5).map((item) => <button key={item.key} type="button" className="notification-item event-notice-item"
          onClick={() => { markSeen([eventNoticeItem(item)]); setOpen(false); onOpenItem(item.open); }}>
          <span className="notification-item-meta"><span>{[eventNoticeText[language][item.kind], item.projectName].filter(Boolean).join(' · ')}</span><span className="notification-new">{t.fresh}</span></span>
          <strong>{item.open.kind === 'proposal' ? planningText(language, item.open.sourceId === 'ideas')('title') : item.title}</strong><span className="notification-item-detail">{noticeTime(item.at, language)}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>)}
        {newEvents.length > 5 ? <p className="notification-more">{eventText.more}</p> : null}
      </> : null}
      <div className="notification-list-heading"><strong>{t.openWork}</strong>{unseen > 0 && shownPage ? <button type="button" onClick={() => markSeen(shownPage.items)}>{t.markRead}</button> : null}</div>
      {error ? <p className="notification-error" role="alert">{t.inboxError}</p> : null}
      {!page && !error ? <p className="notification-empty">{t.loading}</p> : null}
      {shownPage && shownPage.items.length === 0 ? <p className="notification-empty">{t.empty}</p> : null}
      {shownPage?.items.slice(0, 5).map((item) => {
        const fresh = !seen.includes(notificationFingerprint(item));
        const text = inboxEntry(language, item);
        return <button key={item.id} type="button" className="notification-item" onClick={() => { markSeen([item]); setOpen(false); onOpenItem(item); }}>
          <span className="notification-item-meta"><span>{t[item.kind]} · {item.projectName}</span>{fresh ? <span className="notification-new">{t.fresh}</span> : null}</span>
          <strong>{text.title}</strong><span className="notification-item-detail">{text.detail}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>;
      })}
      {shownPage?.hasMore && (preferences.agentRuns || preferences.workflows || preferences.reviews) ? <p className="notification-more">{t.badgeLimit}</p> : null}
      {page?.items.length ? <button type="button" className="notification-all" onClick={() => { setOpen(false); onOpenInbox(); }}>{t.decisions} <ArrowRight size={14} aria-hidden="true" /></button> : null}
      {preferences.updates && (completedWork || unreadRuns.some(item => item.event.kind === 'succeeded')) &&
        <CommunityNotice language={language} storage={availableStorage()} onDismiss={() => trigger.current?.focus()} />}
    </section> : null}
    {preferences.updates && showUpdateDock && update && update.phase !== 'unsupported' && update.phase !== 'current' ? <ReleaseUpdateNotice state={update} onState={setUpdate} language={language} floating /> : null}
  </div>;
}
