import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BoardReview, BoardReviewer, BoardReviewRequest, BoardReviewState, ReviewDiscipline } from '../../shared/board-reviews';
import type { RoleScope } from '../../shared/custom-roles';
import type { DesignReviewMark, ReviewKind } from '../../shared/design-review';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { noOpinion, reviewCopy } from './board-review-language';
import { agentKindName } from './AgentIdentity';

export type ReviewCard = {
  id: string; title: string; columnId: string; description?: string;
  completedAt?: string | null; archivedAt?: string | null;
  updatedAt?: string; revision?: number;
  /** What a member handed over last. It needs an approval of its own. */
  lastResult?: { transferId: string } | null;
};

type WithoutScope<T> = T extends RoleScope ? Omit<T, keyof RoleScope> : never;
type Action = WithoutScope<BoardReviewRequest>;

export function reviewProfile(agent: BoardReviewState['agents'][number], language: LanguagePreference) {
  const provider = agentKindName(agent.kind as Parameters<typeof agentKindName>[0], language);
  return [agent.name, agent.name !== provider && provider].filter(Boolean).join(' · ');
}

const markKey = (cardId: string, kind: ReviewKind) => `${kind} ${cardId}`;
/** What the reviewers said about finished local cards. A mark is an extra: when it cannot be read, the card itself says why. */
function useDesignMarks(projectId: string | null, stamp: string) {
  const [found, setFound] = useState<{ projectId: string; marks: DesignReviewMark[] }>();
  const current = useRef<string | null>(null);
  const read = useCallback(async () => {
    if (!projectId || typeof window.studio?.designCheck !== 'function') return;
    const marks = await window.studio.designCheck({ action: 'reviews', projectId }).catch(() => undefined);
    if (marks && current.current === projectId) setFound({ projectId, marks });
  }, [projectId]);
  useEffect(() => { current.current = projectId; return () => { current.current = null; }; }, [projectId]);
  useEffect(() => { void read(); }, [read, stamp]);
  const marks = found?.projectId === projectId ? found?.marks : undefined;
  const running = marks?.some(mark => mark.state === 'running');
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void read(); }, running ? 3_000 : 12_000);
    return () => clearInterval(timer);
  }, [read, running]);
  return { marks, reloadMarks: read };
}

export type ReviewData = ReturnType<typeof useBoardReviewData>;

export function useBoardReviewData(scope: RoleScope | null, cards: ReviewCard[], language: LanguagePreference, paused: boolean, editable = true, startsAgents = false,
  /** The same as `lastResult` for the cards of this device. */
  results?: ProjectSnapshot['teamResults']) {
  const [snapshot, setSnapshot] = useState<{ scope: RoleScope; state: BoardReviewState }>();
  const [failed, setFailed] = useState<{ action: Action['action']; reason: unknown }>();
  const [pending, setPending] = useState<Action>();
  const [filter, setFilter] = useState<BoardReview['status'] | 'blank' | ''>('');
  const generation = useRef(0);
  const lock = useRef<Action | undefined>(undefined);
  const { projectId, team } = scope ?? {};
  const identity = useMemo(() => projectId && typeof window !== 'undefined' && typeof window.studio?.boardReviews === 'function'
    ? { projectId, ...(team && { team }) } : null, [projectId, team?.workspaceId, team?.expectedMemberId]);
  const stored = snapshot?.scope === identity ? snapshot.state : undefined;
  const data = stored?.canEdit && !editable ? { ...stored, canEdit: false } : stored;
  const marker = JSON.stringify(cards.map(c => [c.id, c.completedAt, c.archivedAt, c.updatedAt, c.revision, (c.lastResult ?? results?.[c.id])?.transferId]));

  // Ignore a slow read after a write, and scope every response to the authenticated board.
  const request = useCallback(async (action: Action) => {
    if (!identity || (lock.current && !(action.action === 'stop' && lock.current.action === 'consult' && lock.current.id === action.id))) return;
    const token = ++generation.current;
    if (action.action !== 'list') { lock.current = action; setPending(action); }
    try {
      const result = await window.studio.boardReviews({ ...identity, ...action });
      if (token !== generation.current) return;
      setFailed(undefined);
      setSnapshot({ scope: identity, state: result });
      return result;
    } catch (reason) {
      if (token === generation.current) {
        setFailed({ action: action.action, reason });
        if (action.action === 'list') setSnapshot(undefined);
      }
    } finally {
      if (token === generation.current && action.action !== 'list') {
        lock.current = undefined;
        setPending(undefined);
      }
    }
  }, [identity]);

  useEffect(() => {
    setSnapshot(undefined); setFailed(undefined); setFilter(''); setPending(undefined);
    return () => {
      generation.current++;
      if (identity && lock.current?.action === 'consult') {
        void window.studio.boardReviews({ ...identity, action: 'stop', id: lock.current.id }).catch(() => undefined);
      }
      lock.current = undefined;
    };
  }, [identity]);

  useEffect(() => {
    if (!identity) return;
    void request({ action: 'list' });
  }, [identity, marker, request]);

  useEffect(() => {
    if ((paused || !editable) && pending?.action === 'consult') void request({action:'stop',id:pending.id});
  },[paused,editable,pending,request]);

  /** Never while somebody types here. */
  const refresh = useCallback(() => {
    if (!document.hidden && !document.querySelector('.review-record[data-dirty], .review-send')) void request({ action: 'list' });
  }, [request]);
  useEffect(() => {
    if (!identity || failed) return;
    const timer = setInterval(refresh, 12_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [identity, failed, refresh]);

  const localProjectId = identity && !team ? identity.projectId : null;
  const { marks, reloadMarks } = useDesignMarks(localProjectId, marker + (data?.revision ?? ''));
  // An older team server knows no marks, and then nothing about reviewers of members either.
  const teamScope = identity?.team && data?.marks ? { projectId: identity.projectId, team: identity.team } : null;
  /** Whoever starts agents in a team decides on this device who looks at their work. Plans stay with the admins. */
  const ownWork = startsAgents ? teamScope : null;
  const chooses = (role: BoardReviewer) => Boolean(data?.canEdit) || (ownWork !== null && (role.kind === 'design' || role.kind === 'qa'));
  const byKey = new Map((localProjectId ? marks : data?.marks)?.map(mark => [markKey(mark.cardId, mark.kind), mark]));
  /** The design stands at the reviewer for the design, the tests at the one for the function. */
  const markOf = (cardId: string, role: ReviewDiscipline | undefined) => role === 'design' ? byKey.get(markKey(cardId, 'design')) : role === 'qa' ? byKey.get(markKey(cardId, 'test')) : undefined;

  const t = reviewCopy(language);
  const byCard = new Map<string, BoardReview[]>();
  const roles = new Map(data?.reviewers.map(role => [role.id, role]));
  const agents = new Map(data?.agents.map(agent => [agent.id, agent]));
  const names = new Map(data?.reviewers.map(role => [role.id, role.kind === 'custom' ? role.name : t(role.kind)]));
  for (const review of data?.reviews ?? []) {
    const group = byCard.get(review.cardId) ?? [];
    group.push(review);
    byCard.set(review.cardId, group);
  }
  const matches = (id: string) => !data || !filter || (filter === 'blank' ? !byCard.has(id)
    : byCard.get(id)?.some(r => r.status === filter));
  const matchesQuery = (id: string, query: string) => byCard.get(id)?.some(check => {
    const role = roles.get(check.role);
    const agent = role?.agentId && agents.get(role.agentId);
    return [names.get(check.role), agent && reviewProfile(agent, language)].filter(Boolean).join(' ')
      .toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  });
  const error = failed && (failed.action === 'consult' ? noOpinion(language, failed.reason) : t('error'));
  return { data, paused, error, localProjectId, teamScope, ownWork, chooses, markOf, reloadMarks, pending, request, refresh, ready: Boolean(identity), language, t, byCard, roles, agents, names,
    filter: data ? filter : '' as const, setFilter,
    active: { field: t('checks'), name: data && filter ? t(filter) : '', clear: () => setFilter('') }, matches, matchesQuery };
}
