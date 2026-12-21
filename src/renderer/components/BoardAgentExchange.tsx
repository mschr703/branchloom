import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, X } from 'lucide-react';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import type { ProjectSnapshot } from '../../shared/types';
import { currentAgreements, exchangeThreads, type ExchangeCard, type ExchangeRun } from '../board-agent-exchange';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { useTeamActivityGroups } from '../use-team-activity-groups';
import { agentQuestionLabel } from './agent-question-language';
import { BoardExchangePulse } from './BoardExchangePulse';
import './agent-exchange.css';

type Props = {
  workspaceId: string; projectId: string; expectedMemberId: string; observedAt: string;
  cards: ExchangeCard[]; events?: TeamMemberRunEvent[]; runs?: ExchangeRun[];
  language: LanguagePreference; animate: boolean; onOpenCard: (id: string) => void;
};

/** Project only public card links and run states. Local logs and private messages never enter the feed. */
export function HostedAgentExchange({ snapshot, activity, ...props }: Pick<Props, 'language' | 'animate' | 'onOpenCard'> & {
  snapshot: ProjectSnapshot; activity: HostedTeamMemberActivity;
}) {
  if (!snapshot.team || !activity.coordinationByCard) return null;
  const active = new Map(activity.runs.map(run => [run.cardId, run.updatedAt]));
  const runs: ExchangeRun[] = activity.recent.map(({ cardId, runId, state }) => ({ cardId, runId, state }));
  for (const { id, projectId, state, cardId, startedAt } of snapshot.sessions) {
    if (projectId !== snapshot.project.id) continue;
    if (state === 'running') active.set(cardId, startedAt);
    else runs.push({ cardId, runId: id, state });
  }
  for (const run of activity.runs) if (run.stopRequestedAt) runs.push({ cardId: run.cardId, runId: run.runId, state: 'stop_requested' });
  const { workspaceId, revisions } = snapshot.team;
  const cards = snapshot.cards.filter(card => !card.archivedAt && card.projectId === snapshot.project.id)
    .map(({ id }) => ({ id, revision: revisions[id], coordination: activity.coordinationByCard?.[id], runningSince: active.get(id) }));
  return <BoardAgentExchange {...props} workspaceId={workspaceId} projectId={snapshot.project.id}
    expectedMemberId={activity.ownerMemberId} cards={cards} observedAt={activity.observedAt} runs={runs} />;
}

export function BoardAgentExchange(props: Props) {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const refresh = () => setVisible(!document.hidden && navigator.onLine !== false);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, []);
  if (!visible || !props.expectedMemberId || !props.cards.some(card => card.coordination)) return null;
  return <ExchangeFeed key={[props.workspaceId, props.projectId, props.expectedMemberId].join('/')} {...props} />;
}

function ExchangeFeed({ workspaceId, projectId, expectedMemberId, observedAt, cards, events = [], runs = [],
  language, animate, onOpenCard }: Props) {
  const [denied, setDenied] = useState(false);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const deny = useCallback(() => setDenied(true), []);
  const page = useTeamActivityGroups({ workspaceId, projectId, expectedMemberId }, denied ? null : 'board', cards, events, deny);
  const groups = currentAgreements(page.groups, cards);
  const partial = page.incomplete || groups.length !== page.groups.length;
  const states = [...runs];
  for (const { projectId: source, kind, cardId, runId } of events) {
    if (source !== projectId || kind === 'reserved' || kind === 'dispatching' || kind === 'running') continue;
    states.unshift({ cardId, runId, state: kind });
  }
  const rows = exchangeThreads(groups, states);
  const label = agentQuestionLabel(language);
  const t = boardLabels(language);
  const date = (stamp: string) => new Date(stamp).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'medium' });
  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet || !open || denied) return;
    sheet.showModal();
    return () => sheet.close();
  }, [open, denied]);

  if (denied) return null;
  return <>
    {(rows.length > 0 || partial || open) && <button type="button" className="text-button exchange-trigger"
      ref={anchor} aria-haspopup="dialog" aria-expanded={open} aria-label={label('heading') + ' · ' + rows.length}
      title={label('heading')} onClick={() => setOpen(true)}>
      <ArrowLeftRight size={17} aria-hidden />{rows.length || '–'}
    </button>}
    {animate && !open && !partial && <BoardExchangePulse anchor={anchor} groups={page.groups}
      observedAt={observedAt} incomplete={page.incomplete} />}
    {open && createPortal(<dialog className="exchange-sheet" ref={dialog} aria-label={label('heading')}
      onCancel={event => { event.preventDefault(); setOpen(false); }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
      <header>
        <h2>{label('heading')}</h2>
        <button type="button" className="icon-button" aria-label={label('close')} onClick={() => setOpen(false)}><X size={18} /></button>
      </header>
      <div className="exchange-body">
        {page.limited && <small>{label('subset')} · {page.limited.displayed}/{page.limited.total}</small>}
        {partial ? <p role="status">{label('partial')}</p> : !rows.length &&
          <p role="status">{label(page.incomplete === undefined ? 'loading' : 'empty')}</p>}
        {rows.some(row => row.answer) && <p>{label('noProof')}</p>}
        <ol>{rows.map(({ group, message, answer, status, run }) => {
          const stopped = run?.state === 'cancelled' || run?.state === 'stopped';
          const runState = stopped ? t('stoppedState') : run?.state === 'failed' ? t('failedState')
            : run?.state === 'stop_requested' && !message.askingRunEnded ? t('reportStopping') : null;
          return <li key={message.id}>
            <div className="exchange-peers">{group.cards.map(card => <button type="button" className="text-button"
              key={card.id} onClick={() => { setOpen(false); onOpenCard(card.id); }}><bdi>{card.title}</bdi></button>)}</div>
            <p dir="auto">{group.agreement}</p>
            {[message, answer].map(entry => entry && <div key={entry.id}>
              <strong>{label(entry.kind)} · <bdi>{group.cards.find(card => card.id === entry.cardId)?.title}</bdi></strong>
              <small>{label('activity')} #{entry.runId.slice(0, 8)} · <time dateTime={entry.createdAt}>{date(entry.createdAt)}</time>
                {entry === message && runState && ' · ' + runState}</small>
              <p dir="auto">{entry.text}</p>
            </div>)}
            {status !== 'note' && <p className="exchange-status">{label(status)}
              {answer?.fetchedAt && <time dateTime={answer.fetchedAt}> · {date(answer.fetchedAt)}</time>}</p>}
          </li>;
        })}</ol>
      </div>
    </dialog>, document.body)}
  </>;
}
