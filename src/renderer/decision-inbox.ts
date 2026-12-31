import { agentCaption, type AgentCaption } from './agent-caption';
import { decisionCopy } from './components/decision-language';
import { changedSinceCardWait } from './workflow-step-progress';
import { managerWatchText } from './components/manager-watch-language';
import { limitReason } from './components/UsageLimit';
import { phaseRulesCopy } from './components/phase-rules-language';
import { usageLimitCopy } from './components/usage-limit-language';
import { workflowLabels } from './components/workflow-language';
import type { LanguagePreference } from './language';
import { shownFailure } from './phrase-book';
import { queueReason } from './queue-reason';
import { queueCardsText } from './components/queue-cards-language';
import { reviewRefusalText } from './components/review-refusal-language';
import { goesBackToQueue, openRefusal } from './review-refusal';
import { finishedCard, queueRetry, queueWorkflowIds, type QueueRetry } from '../shared/queue-cards';
import type { ProjectSnapshot, Workflow } from '../shared/types';
import { queueStoppedAtLimit } from '../shared/usage-limit';

export interface DecisionItem {
  id: string;
  /** `look`: the agents of the card are done and a person should look at it. `managerCard`: the manager created it or still misses something. */
  kind: 'workflow' | 'queue' | 'session' | 'card' | 'look' | 'managerCard';
  category: 'approval' | 'manual' | 'review' | 'paused';
  title: string;
  /** The title in two parts for the page: what kind of thing it is, and which one. Search and sorting use the whole title. */
  label?: string;
  subject?: string;
  reason: string;
  context: string | null;
  agentCaption?: AgentCaption;
  nextAction: string;
  updatedAt: string | null;
  workflowId: string | null;
  sessionId: string | null;
  cardId: string | null;
  /** A card of the queue whose step can start again from here. */
  retry?: QueueRetry;
}

export type DecisionFilter = 'all' | DecisionItem['category'];

export function filterDecisionItems(items: DecisionItem[], category: DecisionFilter, query: string): DecisionItem[] {
  const search = query.trim().toLocaleLowerCase('de');
  return items.filter((item) =>
    (category === 'all' || item.category === category)
    && (!search || [item.title, item.reason, item.context, item.nextAction].some((value) => value?.toLocaleLowerCase('de').includes(search))),
  );
}

/** The route of this queue card is done, but its test or check did not pass. */
const refused = (workflow: Workflow) => workflow.state === 'done' && workflow.queueHold !== undefined;

/** Only persisted, actionable pause states enter the inbox. No model text is inferred. */
export function decisionItems(snapshot: ProjectSnapshot, language: LanguagePreference = 'de'): DecisionItem[] {
  const t = decisionCopy[language];
  const w = workflowLabels(language);
  const pauseLabels = {
    approval: { title: t.approvalStep, next: t.approvalHint },
    manual: { title: t.manual, next: t.manualHint },
    review: { title: t.reviewStep, next: t.reviewHint },
    haltpoint: { title: t.pausedFlow, next: w('haltpoint') },
    wireframe: { title: t.pausedFlow, next: w('wireframe') },
    user: { title: t.pausedFlow, next: t.pausedHint },
  };
  const columns = new Map(snapshot.columns.map((column) => [column.id, column]));
  const cards = new Map(snapshot.cards.map((card) => [card.id, card]));
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const open = snapshot.workflows
    // Its card already asks, or says when it goes on. A question of its agent stands with the questions.
    .filter((workflow) => !workflow.queueSkip && !workflow.limitWait && !workflow.queueReturned && !workflow.question && (workflow.state === 'paused' || refused(workflow)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const finished = open.filter(finishedCard).flatMap((workflow): DecisionItem[] => {
    const card = cards.get(workflow.cardIds[0]!);
    return card && !card.archivedAt ? [{ id: `look:${workflow.id}`, kind: 'look', category: 'review', title: card.title, reason: '',
      context: columns.get(card.columnId)?.name ?? null, nextAction: '', updatedAt: workflow.updatedAt, workflowId: workflow.id, sessionId: null, cardId: card.id }] : [];
  });
  const own = Object.entries(snapshot.finishedRuns ?? {}).sort(([, a], [, b]) => b.at.localeCompare(a.at)).flatMap(([cardId, { sessionId, at }]): DecisionItem[] => {
    const card = cards.get(cardId);
    return card ? [{ id: `look:${sessionId}`, kind: 'look', category: 'review', title: card.title, reason: '',
      context: columns.get(card.columnId)?.name ?? null, nextAction: '', updatedAt: at, workflowId: null, sessionId, cardId }] : [];
  });
  const workflows = open.filter((workflow) => !finishedCard(workflow))
    .map((workflow): DecisionItem => {
      const step = workflow.steps[workflow.currentStep];
      const column = step ? columns.get(step.columnId) : null;
      const cardNames = workflow.cardIds
        .map((id) => cards.get(id)?.title)
        .filter((name): name is string => Boolean(name));
      const agent = step?.agentId ? agents.get(step.agentId) : null;
      const stepLabel = [step ? t.workflowStep.replace('{step}', String(workflow.currentStep + 1)).replace('{total}', String(workflow.steps.length)) : null, column?.name].filter(Boolean).join(' · ');
      const additional = cardNames.length > 3 ? ' ' + t.moreCards.replace('{count}', String(cardNames.length - 3)) : '';
      const cardsLabel = cardNames.length ? `${w('cards')}: ${cardNames.slice(0, 3).join(', ')}${additional}` : null;
      const caption = agent ? agentCaption(agent, stepLabel + ' · ', cardsLabel ? ' · ' + cardsLabel : '') : undefined;
      const withoutAgent = step ? step.agentId ? t.agentMissing : w('noAgent') : null;
      const pause = refused(workflow) ? { title: t.reviewStep, next: queueCardsText.text(language, 'Erledigt, sobald du die Karte verschiebst, archivierst oder ihr Ergebnis übernimmst.') }
        : pauseLabels[workflow.pauseReason ?? 'user'];
      const checkAgain = changedSinceCardWait(workflow);
      const refusal = openRefusal(workflow, snapshot.columns, language);
      const card = cards.get(workflow.cardIds[0]!);
      // The queue has one card for each route, so its title says more than the name of the route.
      const queued = goesBackToQueue(snapshot, workflow) ? card : undefined;
      if (queued && !refusal) return {
        id: `workflow:${workflow.id}`, kind: 'workflow', category: 'review', title: queued.title, nextAction: '',
        reason: `${queueReason(workflow, snapshot.sessions, language)} ${queueCardsText.text(language, 'Ein neuer Versuch kann wiederholen, was der Agent schon getan hat.')}`,
        context: [column?.name, agent?.name].filter(Boolean).join(' · ') || null, updatedAt: workflow.updatedAt,
        workflowId: workflow.id, sessionId: null, cardId: queued.id, retry: queueRetry(workflow),
      };
      if (refusal) return {
        id: `workflow:${workflow.id}`, kind: 'workflow', category: 'review',
        title: `${reviewRefusalText.text(language, 'Nicht freigegeben')}: ${queued?.title ?? workflow.name}`, label: reviewRefusalText.text(language, 'Nicht freigegeben'), subject: queued?.title ?? workflow.name,
        reason: agent ? reviewRefusalText.text(language, '{0} hat diese Fassung nicht freigegeben.', agent.name) : reviewRefusalText.text(language, 'Die unabhängige Prüfung hat diese Fassung nicht freigegeben.'),
        agentCaption: caption, context: caption?.text ?? ([stepLabel, withoutAgent, cardsLabel].filter(Boolean).join(' · ') || null),
        nextAction: refusal.note, updatedAt: workflow.updatedAt, workflowId: workflow.id, sessionId: null, cardId: queued?.id ?? null,
      };
      return {
        id: `workflow:${workflow.id}`, kind: 'workflow', category: refused(workflow) ? 'review' : workflow.pauseReason === 'approval' || workflow.pauseReason === 'manual' || workflow.pauseReason === 'review' ? workflow.pauseReason : 'paused',
        title: `${pause.title}: ${workflow.name}`, label: pause.title, subject: workflow.name,
        reason: refused(workflow) ? shownFailure(language, workflow.queueHold!.reason) : checkAgain ? '' :
          [workflow.startError && shownFailure(language, workflow.startError.message),
            workflow.pauseReason === 'review' ? t.restartWarning : null].filter(Boolean).join(' '),
        agentCaption: caption,
        context: caption?.text ?? ([stepLabel, withoutAgent, cardsLabel].filter(Boolean).join(' · ') || null),
        nextAction: checkAgain ? w('stepCheckAgain') : pause.next, updatedAt: workflow.updatedAt,
        workflowId: workflow.id,
        sessionId: null, cardId: null,
      };
    });
  const interruptions: DecisionItem[] = (snapshot.interruptedSessions ?? []).map((item) => {
    const caption = agentCaption({ name: item.agentName, sessionId: item.sessionId }, '', item.worktreePath ? ' · ' + t.withWorktree : '');
    return {
      id: `session:${item.sessionId}`, kind: 'session', category: 'review',
      title: `${t.interruptedRun}: ${item.cardTitle}`, label: t.interruptedRun, subject: item.cardTitle,
      reason: t.interruptedHint,
      context: caption.text, agentCaption: caption,
      nextAction: t.interruptedAction,
      updatedAt: item.interruptedAt, workflowId: null, sessionId: item.sessionId, cardId: item.cardId,
    };
  });
  const waiting = Object.entries(snapshot.phaseWaits ?? {}).sort(([, a], [, b]) => b.since.localeCompare(a.since)).flatMap(([cardId, wait]): DecisionItem[] => {
    const card = cards.get(cardId), agent = wait.kind === 'start' ? agents.get(wait.agentId)?.name : null;
    return card ? [{ id: `card:${cardId}`, kind: 'card', category: 'approval', title: card.title, reason: '',
      context: [columns.get(wait.columnId)?.name, agent].filter(Boolean).join(' · ') || null,
      nextAction: phaseRulesCopy(language)(wait.kind === 'start' ? 'decisionStart' : 'decisionLeave'),
      updatedAt: wait.since, workflowId: null, sessionId: null, cardId }] : [];
  });
  const byManager = Object.entries(snapshot.managerCards ?? {}).filter(([, mark]) => mark.held).sort(([, a], [, b]) => b.at.localeCompare(a.at)).flatMap(([cardId, mark]): DecisionItem[] => {
    const card = cards.get(cardId);
    return card && !card.archivedAt && !card.completedAt ? [{ id: `manager:${cardId}`, kind: 'managerCard', category: 'approval', title: card.title, reason: '',
      context: mark.because ? managerWatchText.text(language, 'Vom Manager angelegt, aufgefallen bei „{0}“.', mark.because) : managerWatchText.text(language, 'Vom Manager angelegt.'),
      nextAction: managerWatchText.text(language, 'Starte einen Agenten oder archiviere die Karte.'), updatedAt: mark.at, workflowId: null, sessionId: null, cardId }] : [];
  });
  const gaps = Object.entries(snapshot.managerGaps ?? {}).sort(([, a], [, b]) => b.at.localeCompare(a.at)).flatMap(([cardId, { reason, at }]): DecisionItem[] => {
    const card = cards.get(cardId);
    return card ? [{ id: `manager:${cardId}:${at}`, kind: 'managerCard', category: 'review', title: card.title, reason: '',
      context: columns.get(card.columnId)?.name ?? null, nextAction: `${managerWatchText.text(language, 'Der Manager vermisst noch etwas.')} ${reason}`, updatedAt: at, workflowId: null, sessionId: null, cardId }] : [];
  });
  const limits = snapshot.sessions.flatMap((session): DecisionItem[] => {
    const card = cards.get(session.cardId), wait = session.limitWait;
    return card && wait?.ask ? [{ id: `card:${card.id}:${session.id}`, kind: 'card', category: 'approval', title: card.title, reason: '',
      context: [usageLimitCopy(language).reached, agents.get(session.agentId)?.name].filter(Boolean).join(' · '),
      nextAction: limitReason(language, wait), updatedAt: wait.reachedAt, workflowId: null, sessionId: session.id, cardId: card.id }] : [];
  });
  const others = [...interruptions, ...limits, ...waiting, ...byManager, ...gaps, ...workflows,
    ...[...finished.filter(item => !snapshot.managerGaps?.[item.cardId!]), ...own].sort((a, b) => b.updatedAt!.localeCompare(a.updatedAt!))];
  if (snapshot.queue.state !== 'paused') return others;
  const taken = queueWorkflowIds(snapshot.queue).flatMap((id) => snapshot.workflows.find((workflow) => workflow.id === id) ?? []);
  if (taken.some((workflow) => workflow.limitWait) && queueStoppedAtLimit(snapshot.queue.pauseReason)) return others;
  const halted = taken.find((workflow) => workflow.state === 'paused' && !workflow.queueSkip);
  const active = halted ?? taken[0];
  const takenCards = taken.map((workflow) => cards.get(workflow.cardIds[0]!)?.title ?? workflow.name);
  return [
    {
      id: 'queue', kind: 'queue', title: t.pausedQueue, label: '',
      category: 'paused',
      reason: snapshot.queue.pauseReason ? shownFailure(language, snapshot.queue.pauseReason.trim()) : '',
      context: taken.length > 1 ? `${w('cards')}: ${takenCards.join(', ')}` : active ? `${w('activeRoute')} ${active.name}` : null,
      nextAction: halted ? t.queueActiveHint : t.queueHint,
      updatedAt: snapshot.queue.updatedAt,
      workflowId: active?.id ?? null,
      sessionId: null, cardId: null,
    },
    ...others,
  ];
}
