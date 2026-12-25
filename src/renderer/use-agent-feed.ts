import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSnapshot } from '../shared/types';
import type { AgentQuestion } from '../shared/agent-questions';
import type { SessionRunEvidence } from '../shared/session-evidence';
import type { LanguagePreference } from './language';
import type { AgentFeedItem } from './agent-feed-types';
import { agentRunReports } from './agent-run-reports';
import { useTeamAgentFeed } from './use-team-agent-feed';
import type { TeamReadScope } from './components/useTeamProjectRead';
import { eventEvidence, useManagerPulseLevel } from './manager-pulse';

type ReadState = { at: string; seen: string[] };
type Receipts = { id: string; evidence: SessionRunEvidence[]; questions: AgentQuestion[]; partial: boolean };
const empty: ReadState = { at: '', seen: [] };

export function eventKey(item: AgentFeedItem) {
  // An active team's timestamp can be the latest heartbeat. Its scoped ID
  // already encodes the run and transition, including the stale-run state.
  return JSON.stringify([item.id, item.state, item.source === 'team' ? null : item.at, item.questionId, eventEvidence(item), ...(item.stuck ? [item.stuck.since] : [])]);
}

function readState(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null') as ReadState | null;
    if (saved && Number.isFinite(Date.parse(saved.at)) && Array.isArray(saved.seen)) return saved;
  } catch { /* Local storage may be disabled. */ }
  return empty;
}

function useReadState(key: string, items: AgentFeedItem[], viewing: boolean, chatOpen: boolean) {
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
  const [last, setLast] = useState(() => ({ key, value: readState(key) }));
  const [visit, setVisit] = useState<{ key: string; value: ReadState }>();
  useLayoutEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    setLast(current => current.key === key ? current : { key, value: readState(key) });
    return () => document.removeEventListener('visibilitychange', update);
  }, [key]);
  const previous = last.key === key ? last.value : empty;
  const baseline = viewing && visible && visit?.key === key ? visit.value : previous;
  const lastPage = useRef('');
  // Freeze the comparison during this visit, even across a private follow-up.
  // A mounted chat may be hidden, loading or filtered to a different set of runs.
  useLayoutEffect(() => {
    if (!viewing || !visible) {
      lastPage.current = '';
      if (!chatOpen || !visible || visit?.key !== key) setVisit(undefined);
      return;
    }
    if (key && last.key === key && visit?.key !== key) setVisit({ key, value: last.value });
  }, [key, last.key, viewing, visible, chatOpen]);

  function markRead(page: AgentFeedItem[]) {
    if (!viewing || !visible || document.hidden || !key || last.key !== key || !page.length) return;
    // The enriched row also covers its base event, which can load before the
    // associated checks or review move on restart. Store only IDs and states.
    const signatures = page.flatMap(item => eventEvidence(item)
      ? [eventKey(item), eventKey({ ...item, qaReportId: undefined, qaReportIds: undefined, reviewMovedAt: undefined })]
      : [eventKey(item)]);
    const version = JSON.stringify([key, signatures]);
    if (lastPage.current === version) return;
    lastPage.current = version;
    const seen = [...new Set([...signatures, ...last.value.seen])].slice(0, 800);
    const value = { seen, at: new Date().toISOString() };
    setLast({ key, value });
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Retain this session's marker. */ }
  }

  const isNew = (item: AgentFeedItem, known: Set<string>) => !known.has(eventKey(item)) &&
    // Older visit markers included the team timestamp.
    !(item.source === 'team' && !item.reviewMovedAt && known.has(JSON.stringify([item.id, item.state, item.at, null, null])));
  const known = new Set(baseline.seen);
  const acknowledged = baseline === previous ? known : new Set(previous.seen);
  const fresh = new Set(items.filter(item => isNew(item, known)).map(item => item.id));
  const unread = items.filter(item => !item.superseded && (item.state !== 'running' || item.questionId || item.stuck) &&
    isNew(item, acknowledged)).length;
  return { fresh, unread, since: baseline.at, markRead };
}

function useReceipts(snapshot: ProjectSnapshot | null, enabled: boolean, limit: number) {
  const id = snapshot?.project.id;
  const [data, setData] = useState<Receipts>();
  const [revision, setRevision] = useState(0);
  const sessions = snapshot?.sessions.filter(s => s.projectId === id) ?? [];
  const active = sessions.some(s => s.state === 'running');
  const ids = sessions.filter((s, i) => (enabled && i < limit) || s.state === 'running').map(s => s.id);
  const signature = JSON.stringify(sessions.map(s => [s.id, s.state, s.endedAt]));
  useEffect(() => {
    if (!id || !enabled || !window.studio?.onSessionEvent) return;
    return window.studio.onSessionEvent(e => {
      if (e.type === 'evidence') setRevision(n => n + 1);
    });
  }, [id, enabled]);
  useEffect(() => {
    if (!id || !ids.length || (!enabled && !active)) return;
    let cancelled = false, busy = false;
    const completed = new Map<string, SessionRunEvidence>();
    const running = new Set(sessions.filter(s => s.state === 'running').map(s => s.id));
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const evidence: SessionRunEvidence[] = [];
      let partial = false;
      const questions = await Promise.resolve().then(() => window.studio.agentQuestions(id)).catch(() => {
        partial = true; return [];
      });
      for (let i = 0; i < ids.length && !cancelled; i += 6) {
        const rows = await Promise.all(ids.slice(i, i + 6).map(async sessionId => {
          try {
            if (completed.has(sessionId)) return completed.get(sessionId);
            const row = await window.studio.sessionRunEvidence({ projectId: id, sessionId });
            if (row.projectId === id && row.sessionId === sessionId) {
              if (!running.has(sessionId)) completed.set(sessionId, row);
              return row;
            }
          } catch { /* Missing evidence does not make the session successful. */ }
          partial = true;
        }));
        for (const row of rows) if (row) evidence.push(row);
      }
      if (!cancelled) setData({ id, evidence, questions: questions ?? [], partial });
      busy = false;
    };
    void load();
    const timer = active ? window.setInterval(load, 5000) : undefined;
    document.addEventListener('visibilitychange', load);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [id, enabled, signature, revision, limit]);
  const known = data?.id === id ? data : undefined;
  return { ...known, settled: !ids.length || !!known && (known.partial || known.evidence.length >= ids.length) };
}

export function useAgentFeed(snapshot: ProjectSnapshot | null, target: TeamReadScope | null, language: LanguagePreference,
  viewing: boolean, resultsOpen: boolean, chatOpen = viewing) {
  const team = useTeamAgentFeed(target, language);
  const preference = useManagerPulseLevel();
  const [limit, setLimit] = useState(40);
  useEffect(() => { setLimit(40); }, [snapshot?.project.id]);
  const receipts = useReceipts(snapshot, viewing || resultsOpen, limit);
  const items = useMemo(() => {
    const local = snapshot ? agentRunReports(snapshot, language, receipts.evidence, receipts.questions) : [];
    return [...local, ...team.items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  }, [snapshot, language, receipts.evidence, receipts.questions, team.items]);
  const key = snapshot || target ? 'branchloom:run-visit:v1:' + JSON.stringify([
    snapshot?.project.id, ...(!snapshot && target ? [target.workspaceId, target.projectId, target.expectedMemberId] : [])]) : '';
  const status = useReadState(key, items, viewing, chatOpen);
  const pulse = { ...preference, key: JSON.stringify([key, target?.workspaceId, target?.projectId, target?.expectedMemberId]),
    team: team.scope };
  return { ...status, items, pulse, loadMore: () => setLimit(n => n + 24), evidence: receipts.evidence ?? [], settled: receipts.settled, loading: team.loading,
    partial: !!receipts.partial, unavailable: team.unavailable };
}

type LiveFeed = ReturnType<typeof useAgentFeed>;
export type AgentFeed = Omit<LiveFeed, 'loadMore' | 'pulse' | 'markRead'> & Partial<Pick<LiveFeed, 'loadMore' | 'pulse' | 'markRead'>>;
