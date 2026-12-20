import { useContext, useEffect, useRef, useState } from 'react';
import { ReviewFollowups } from './ReviewFollowups';
import { reviewText } from './review-followup-language';
import { X } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerScope, DeviceManagerSettings, ManagerFocus } from '../../shared/device-manager';
import type { TeamManagerCoordinationOverview } from '../../shared/team-manager-coordination';
import { languageLocale } from '../language';
import { managerMoments, type MomentEvidence, type ManagerMoment } from '../manager-moments';
import { useUiLanguage } from '../ui-language';
import { momentCopy } from './manager-moment-language';
import { jointLabels } from '../manager-joint-checks';
import { TeamJointReview } from './TeamJointResults';

interface Props {
  board: CollaborativeTeamBoard;
  scope: DeviceManagerScope;
  settings: DeviceManagerSettings;
  report: TeamManagerCoordinationOverview;
  topicId?: string | null;
  onAsk?: (focus: ManagerFocus, question: string) => void;
  onOpenCard?: (id: string) => void;
}

function hiddenKeys(key: string) {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string').slice(-60) : [];
  } catch { return []; }
}

/** Reuse the coordination panel's authenticated refresh. No separate polling or model invocation. */
export function ManagerMoments({ scope, settings, report, board, topicId, onAsk, onOpenCard }: Props) {
  const { workspaceId, projectId, memberId } = scope;
  const language = useUiLanguage();
  const { label, question } = momentCopy(language);
  const review = reviewText(language);
  const feed = useContext(ReviewFollowups);
  const withCalendar = (data: MomentEvidence) => feed ? { ...data, calendar: { memberId, reviews: feed.reviews } } : data;
  const storeKey = JSON.stringify(['manager-moments', workspaceId, projectId, memberId, settings.deputy?.id,
    ...(settings.deputy ? [settings.assignmentRevision] : [])]);
  const [dismissed, setDismissed] = useState<string[]>(() => hiddenKeys(storeKey));
  const [read, setRead] = useState<{ report: Props['report']; data: MomentEvidence }>();
  const [joint, setJoint] = useState<string>();
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const active = board.cards.some(card => card.memberRun?.state === 'running');
  const valid = report.canManage && report.workspaceId === workspaceId && report.projectId === projectId &&
    typeof window.studio.listTeamTopicMutes === 'function' && typeof window.studio.teamManagerSettings === 'function'
    && typeof window.studio.teamProjectMembers === 'function';

  async function load(): Promise<MomentEvidence> {
    const target = { workspaceId, projectId, expectedMemberId: memberId };
    const [manager, muted, roster, worked, deputy] = await Promise.all([
      window.studio.teamManagerSettings(workspaceId, memberId),
      window.studio.listTeamTopicMutes(target),
      window.studio.teamProjectMembers(target),
      active && window.studio.teamActiveMemberRuns ? window.studio.teamActiveMemberRuns(target) : undefined,
      settings.deputy ? window.studio.teamManagerDeputy(scope) : undefined,
    ]);
    const actor = roster.find(row => row.id === memberId);
    if (!actor || actor.role !== (settings.deputy ? 'admin' : 'owner') || actor.projectAccess !== 'edit'
      || !actor.canManageTask || !actor.canStartAgent || manager.workspaceId !== workspaceId || manager.repliesSupported !== false
      || !['quiet', 'balanced', 'attentive'].includes(manager.initiative)
      || (settings.deputy && (!deputy?.acceptedHere || !deputy.assignment?.active || deputy.assignment.id !== settings.deputy.id
        || deputy.revision !== settings.assignmentRevision
        || deputy.memberId !== memberId || deputy.workspaceId !== workspaceId || deputy.projectId !== projectId
        || deputy.assignment.deputyId !== memberId || deputy.assignment.expiresAt <= Date.now()))) throw Error();
    return { initiative: manager.initiative, muted, roster, active: worked };
  }

  useEffect(() => {
    const token = ++generation.current;
    if (!valid || document.hidden) { setRead(undefined); return; }
    setChecking(false);
    void load().then(data => {
      if (token === generation.current) setRead({ report, data });
    }).catch(() => { if (token === generation.current) { setRead(undefined); setJoint(undefined); } });
    const expire = () => { generation.current++; setRead(undefined); setJoint(undefined); };
    const hide = () => { if (document.hidden) expire(); };
    const timer = window.setTimeout(expire, 45_000);
    document.addEventListener('visibilitychange', hide);
    return () => { generation.current++; window.clearTimeout(timer); document.removeEventListener('visibilitychange', hide); };
  }, [scope, valid, active, report, settings.deputy?.id, settings.assignmentRevision]);

  function dismiss(item: ManagerMoment) {
    if (item.review) { feed?.dismiss(item.review); return; }
    const ids = [...dismissed, item.key].slice(-60);
    setDismissed(ids);
    try { sessionStorage.setItem(storeKey, JSON.stringify(ids)); } catch { /* The current view still remembers the dismissal. */ }
  }

  async function open(moment: ManagerMoment, destination: 'question' | 'results' | 'card' | 'calendar' | 'discussion') {
    if (checking) return;
    const token = generation.current;
    setChecking(true);
    try {
      const [data, current] = await Promise.all([load(), moment.kind === 'joint'
        ? window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId }) : report]);
      if (generation.current !== token || document.hidden) return;
      if (current.workspaceId !== workspaceId || current.projectId !== projectId) throw Error();
      setRead({ report, data });
      if (!managerMoments(board, current, withCalendar(data), dismissed, topicId).some(item => item.key === moment.key)) {
        if (moment.kind === 'joint' || moment.review) setRead(undefined);
        return;
      }
      if (moment.kind === 'review') {
        if (moment.review && (destination === 'calendar' || destination === 'discussion'))
          await feed?.open(moment.review, destination, () => generation.current === token);
        return;
      }
      if (destination === 'card') onOpenCard?.(moment.card.id);
      if (destination === 'results' && moment.groupId) setJoint(moment.groupId);
      if (destination === 'question' && moment.kind !== 'joint')
        onAsk?.({ cardId: moment.card.id, revision: moment.card.revision }, question(moment.kind));
    } catch { if (generation.current === token) setRead(undefined); }
    finally { if (generation.current === token) setChecking(false); }
  }

  if (!valid || !read || (read.report !== report && !joint)) return null;
  const items = managerMoments(board, report, withCalendar(read.data), dismissed, topicId, new Date(), language);
  if (!items.length) return null;
  return <section className="manager-moments" aria-label={label('heading')}>
    <strong>{label('heading')}</strong>
    {(board.truncated || report.truncated) && <small>{label('partial')}</small>}
    {items.map(item => {
      const { card, kind } = item;
      const source = kind === 'prerequisite' ? board.cards.find(c => c.id === item.source)?.title : item.review?.eventTitle ?? item.source;
      const hide = item.review ? review('dismiss') : label('dismiss');
      return <div key={item.key}>
        <div>
          <strong>{kind === 'joint' ? jointLabels(language).title : kind === 'review' ? review('ended') : label(kind)} · </strong>{onOpenCard && !item.review
            ? <button className="text-button manager-moment-source" type="button" disabled={checking}
              onClick={() => void open(item, 'card')}><bdi>{card.title}</bdi></button>
            : <bdi>{card.title}</bdi>}
          {source && <> · <bdi>{source}</bdi></>}
          {item.at && <> · <time dateTime={item.at}>{new Date(item.at).toLocaleString(languageLocale(language),
            { dateStyle: 'short', timeStyle: 'short' })}</time></>}
          {item.assignee ? <> · {label('assigned')} <bdi>{item.assignee}</bdi></> : !card.assigneeMemberId && <> · {label('none')}</>}
          <p>{kind === 'joint' ? item.explanation : kind === 'review' ? review('next') : question(kind)}</p>
        </div>
        <div className="device-manager-actions">
          {item.groupId && typeof window.studio.teamJointOverview === 'function' &&
            <button type="button" className="text-button" disabled={checking} onClick={() => void open(item, 'results')}>
              {kind === 'joint' ? jointLabels(language).open : label('results')}</button>}
          {item.review && <>
            <button type="button" className="text-button" disabled={checking} onClick={() => void open(item, 'calendar')}>{review('calendar')}</button>
            <button type="button" className="text-button" disabled={checking} onClick={() => void open(item, 'discussion')}>{review('discussion')}</button>
          </>}
          {onAsk && kind !== 'joint' && kind !== 'review' && <button type="button" className="text-button" disabled={checking} onClick={() => void open(item, 'question')}>{label('ask')}</button>}
          <button type="button" className="icon-button" disabled={checking} title={hide}
            aria-label={hide + ' · ' + card.title} onClick={() => dismiss(item)}><X size={15} aria-hidden /></button>
        </div>
      </div>;
    })}
    {joint && items.some(item => item.groupId === joint) && <TeamJointReview {...scope} board={board}
      members={read.data.roster} groupId={joint} close={() => setJoint(undefined)} onCard={onOpenCard} />}
  </section>;
}
