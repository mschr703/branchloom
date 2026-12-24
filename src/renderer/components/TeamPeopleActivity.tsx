import { useUiLanguage } from '../ui-language';
import { teamPeopleText } from './team-people-language';
import { languageLocale, type LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, Bot, Eye, PencilLine } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { MEMBER_RUN_STALE_AFTER_MS, memberRunReportLabel } from '../member-run-freshness';
import { viewName } from './WorkspaceNavigation';

type Card = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'title'>;
type RunReport = { id: string; card: Card; label: string; updatedAt: string; uncertain?: boolean };
type PresenceState = 'loading' | 'live' | 'unavailable';
const presenceTtl = 15_000; // Same lease as TeamCoordinatorHttp. A stalled poll cannot keep a person online.

export interface PeopleSnapshot {
  cards?: CollaborativeTeamBoard['cards'];
  recentMemberRuns?: CollaborativeTeamBoard['recentMemberRuns'];
  observedAt?: string;
  readStartedAt?: number;
  boardUnavailable?: boolean;
  presence?: TeamPresenceMember[];
  presenceState?: PresenceState;
}

/** Match by authenticated IDs, never by display name, assignee, or a card's local runningSince. */
export function useTeamPeopleActivity({ cards = [], recentMemberRuns = [], observedAt, readStartedAt,
  boardUnavailable, presence = [], presenceState = 'loading' }: PeopleSnapshot) {
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const [tick, setTick] = useState(0);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const locations = new Map<string, TeamPresenceMember>();
  const runs = new Map<string, RunReport[]>();
  // Only compare timestamps within one clock. Count local elapsed time from request start,
  // including delays from the other parallel reads in this same snapshot.
  const observed = Date.parse(observedAt ?? '');
  const elapsed = readStartedAt === undefined ? 0 : Date.now() - readStartedAt;
  let nextExpiry = Infinity;
  function current(age: number, ttl: number) {
    const remaining = ttl - age - elapsed;
    if (!Number.isFinite(remaining) || remaining < 0 || elapsed < 0) return false;
    nextExpiry = Math.min(nextExpiry, remaining + 1);
    return true;
  }
  const status = presenceState === 'live' && !current(0, presenceTtl) ? 'unavailable' : presenceState;
  if (status === 'live') {
    for (const item of presence) {
      const seen = Date.parse(item.observedAt);
      // The board and location requests are concurrent. A newer presence is valid, too.
      const age = Number.isFinite(observed) ? Math.max(0, observed - seen) : 0;
      if (Number.isFinite(seen) && current(age, presenceTtl) && current(0, item.visibleForMs ?? presenceTtl)) {
        locations.set(item.memberId, item.editing && !current(0, item.editingForMs ?? 10_000) ? { ...item, editing: undefined } : item);
      }
    }
  }
  for (const card of cards) {
    const run = card.memberRun;
    if (!run) continue;
    const age = observed - Date.parse(run.updatedAt);
    const fresh = !boardUnavailable && age >= 0 && current(age, MEMBER_RUN_STALE_AFTER_MS);
    const label = fresh || run.stopRequestedAt
      ? memberRunReportLabel(run.state, run.updatedAt, observedAt ?? '', run.stopRequestedAt, language)
      : boardLabels(language)('reportUncertain');
    const reports = runs.get(run.actorId) ?? [];
    reports.push({ id: run.runId, card, label, updatedAt: run.updatedAt, uncertain: !fresh });
    runs.set(run.actorId, reports);
  }
  // The board carries only a small recent window. Never imply a complete history or verified work.
  for (const run of recentMemberRuns) {
    const card = byId.get(run.cardId);
    if (!card || runs.has(run.actorId) || !Number.isFinite(Date.parse(run.updatedAt))) continue;
    runs.set(run.actorId, [{ id: run.runId, card, updatedAt: run.updatedAt,
      label: run.state === 'succeeded' ? t.success : t.failed }]);
  }
  useEffect(() => {
    if (readStartedAt === undefined || !Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), nextExpiry);
    return () => window.clearTimeout(timer);
  }, [readStartedAt, nextExpiry, tick]);
  return { status, byId, locations, runs };
}

export function reportedTime(value: string, language: LanguagePreference) {
  const timestamp = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
  const when = new Date(value);
  return Number.isFinite(when.getTime())
    ? <time dateTime={value} title={when.toLocaleString(languageLocale(language))}>{timestamp.format(when)}</time> : null;
}

export function TeamPeopleActivity({ member, activity, onOpenCard, children }: {
  member: Pick<TeamProjectMember, 'id' | 'displayName' | 'lastCardChangeAt' | 'lastCardChangeCard'>;
  activity: ReturnType<typeof useTeamPeopleActivity>;
  onOpenCard?: (cardId: string) => void;
  children?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const location = activity.locations.get(member.id);
  const openId = location?.view === 'board' ? location.cardId : undefined;
  const opened = openId ? activity.byId.get(openId) : undefined;
  const editing = Boolean(openId && location?.editing === true);
  const lastChange = member.lastCardChangeAt && reportedTime(member.lastCardChangeAt, language);
  const changed = member.lastCardChangeCard;
  const reports = activity.runs.get(member.id) ?? [];
  const status = location ? `${t.online} · ${viewName(location.view, language)}` : t.unknown;

  function link(card: Card, label: string, last = false) {
    if (!onOpenCard) return <span>{card.title}</span>;
    return <button type="button" className={`text-button team-member-card-link${last ? ' team-member-last-change-link' : ''}`}
      title={label} aria-label={label} onClick={() => onOpenCard(card.id)}>
      <span>{card.title}</span><ArrowUpRight size={13} aria-hidden="true" />
    </button>;
  }
  function report(run: RunReport) {
    return <div key={run.id} className="team-people-report" data-uncertain={run.uncertain}>
      <span><Bot size={15} aria-hidden="true" />{t.agent} {run.label}</span>
      {reportedTime(run.updatedAt, language)}
      {link(run.card, t.runCard.replace(/\{(card|name)\}/g, (_, key) => key === 'card' ? run.card.title : member.displayName))}
    </div>;
  }
  return <div className="team-member-evidence">
    {activity.status === 'live' && <div className="team-people-location" data-live={Boolean(location)}>
      <span>{status}</span>
      {openId && <span className="team-people-view" data-editing={editing}>
        {editing ? <><PencilLine size={14} aria-hidden="true" />{t.editing}</> :
          <><Eye size={14} aria-hidden="true" />{t.opened}</>}
      </span>}
      {opened ? link(opened, t.openCard.replace('{card}', () => opened.title)) :
        openId && onOpenCard ? link({ id: openId, title: t.loadCard }, t.loadOpen) : null}
    </div>}
    {member.lastCardChangeAt === undefined ? <span>{t.unavailable}</span>
      : lastChange ? <div className="team-people-change" title={t.lastChange}>
        {changed && changed.id !== opened?.id ? <>{link(changed, t.openLast.replace('{card}', () => changed.title), true)}
          <span><span className="sr-only">{t.lastChange} </span>{lastChange}</span></> : <span>{t.lastChange} {lastChange}</span>}
      </div> : null}
    {reports[0] && report(reports[0])}
    {reports.length > 1 && <details className="team-people-more-runs">
      <summary>{reports.length === 2 ? t.oneMore : `${reports.length - 1} ${t.more}`}</summary>
      {reports.slice(1).map(report)}
    </details>}
    {children}
  </div>;
}
