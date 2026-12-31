import { useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Bot, Bug, FileText, GitBranch, ListVideo, LockKeyhole, MessageSquareText, PencilRuler, RotateCcw, ShieldAlert, Users } from 'lucide-react';
import { approvalTarget, moveApproval } from '../../shared/phase-rules';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { DecisionItem } from '../decision-inbox';
import { languageLocale, type LanguagePreference } from '../language';
import { openRefusal } from '../review-refusal';
import { goOnAfterRefusal } from './ReviewRefusal';
import { decisionCopy } from './decision-language';
import { cardPanelCopy } from './card-panel-language';
import { decisionRowText } from './decision-row-language';
import { archiveTarget } from './LocalCardMenu';
import { phaseRulesCopy } from './phase-rules-language';
import { startsThere } from './PhaseRules';
import type { Mutate } from './shared';
import { LimitWaitActions } from './UsageLimit';
import { workflowPauseAction } from './workflow-pause';
import { reviewedStep } from './WorkflowManualReview';

const icons = { workflow: GitBranch, queue: ListVideo, session: RotateCcw, card: LockKeyhole, managerCard: Bot, proposal: FileText, manager: Bot,
  plan: FileText, diff: MessageSquareText, guest: MessageSquareText, qa: Bug, design: PencilRuler, creation: PencilRuler, disclosure: ShieldAlert, team: Users, teamResult: Users, agentRequest: Users };
export type DecisionRowKind = keyof typeof icons;

/** One open thing: what it is, where it stands, one text, and at the end of the line what to do about it. */
export function DecisionRow({ language, icon, sign, heading: Heading = 'h3', title, kind, context, at, children, actions, ...rest }: {
  language: LanguagePreference; icon: string; /** What it looks like, in place of the icon. */ sign?: ReactNode; heading?: 'h3' | 'h4'; title: string; kind?: ReactNode; context?: ReactNode; at?: string | null;
  children?: ReactNode; actions?: ReactNode; className?: string; [data: `data-${string}`]: string | undefined;
}) {
  const Icon = icons[icon as DecisionRowKind] ?? FileText, time = at && Number.isFinite(Date.parse(at)) ? new Date(at) : null, locale = languageLocale(language);
  return <article data-glide {...rest} className={'decision-item' + (rest.className ? ' ' + rest.className : '')}>
    {sign ?? <Icon className="decision-icon" size={17} aria-hidden="true" />}
    <div className="decision-item-body">
      <Heading>{title}</Heading>
      <p className="decision-context">{kind && <span className="decision-kind">{kind}</span>}{context && <span>{context}</span>}{time && <time dateTime={at!} title={`${decisionCopy[language].updated} ${time.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' })}`}>
          {time.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time>}</p>
      {children}
    </div>
    {actions && <div className="decision-actions">{actions}</div>}
  </article>;
}

/** The way to the source of an entry. Beside a decision it steps back. */
export const DecisionSource = ({ children, quiet, onClick }: { children: ReactNode; quiet?: boolean; onClick: () => void }) =>
  <button type="button" className={quiet ? 'decision-subaction' : 'secondary-button'} onClick={onClick}>{children} <ArrowRight size={15} aria-hidden="true" /></button>;

export interface DirectDecision { label: string; /** What the person has to know before. */ text?: string | null; blocked?: boolean; careful?: boolean; ask?: string; run: () => Promise<unknown> }

/** A workflow can go on from here when its page would offer the same without a further check. */
function goesOn(snapshot: ProjectSnapshot, flow: Workflow | undefined): flow is Workflow {
  return flow?.state === 'paused' && !flow.plan && !flow.queueSkip && !flow.queueReturned && (snapshot.runPause?.state ?? 'active') === 'active'
    && !snapshot.cards.some(card => card.archivedAt && flow.cardIds.includes(card.id));
}

/** What a person can decide about an entry without opening its source. Everything the source would check first stays there. */
export function directDecision(snapshot: ProjectSnapshot, item: DecisionItem, language: LanguagePreference): DirectDecision | undefined {
  const projectId = snapshot.project.id, card = snapshot.cards.find(entry => entry.id === item.cardId);
  if (item.kind === 'workflow' && !item.retry) {
    const flow = snapshot.workflows.find(entry => entry.id === item.workflowId);
    const refusal = goesOn(snapshot, flow) ? openRefusal(flow, snapshot.columns, language) : undefined, way = refusal?.ways[0];
    if (flow && refusal && way) return { label: way.label, text: refusal.note, run: () => goOnAfterRefusal(snapshot, flow, way) };
    return goesOn(snapshot, flow) ? { label: workflowPauseAction(flow, language), careful: flow.pauseReason === 'review',
      text: flow.pauseReason === 'manual' ? decisionRowText.text(language, 'Hier arbeitet kein Agent. Schließ den Schritt ab, wenn du fertig bist.')
        : flow.pauseReason === 'approval' ? decisionRowText.text(language, flow.steps[flow.currentStep]?.agentId ? 'Nach deiner Freigabe startet der Agent.' : 'Der nächste Schritt wartet auf deine Freigabe.') : null,
      run: () => window.studio.setWorkflowState({ id: flow.id, state: 'running', expected: reviewedStep(flow) }) } : undefined;
  }
  if (item.kind === 'managerCard' && item.category === 'approval' && card && !snapshot.team) return { label: decisionRowText.text(language, 'Karte archivieren'), careful: true,
    ask: cardPanelCopy[language].archiveQuestion.replace('{title}', () => card.title), blocked: snapshot.queue.state === 'running' || snapshot.sessions.some(session => session.cardId === card.id && session.state === 'running'),
    run: () => window.studio.setCardArchived({ id: card.id, archived: true, expected: archiveTarget(card, snapshot) }) };
  if (item.kind !== 'card' || item.sessionId || !card) return undefined;
  const t = phaseRulesCopy(language, Boolean(snapshot.team)), wait = snapshot.phaseWaits?.[card.id];
  if (wait?.kind === 'start') return { label: t('approve'), text: t('waits', { agent: snapshot.agents.find(agent => agent.id === wait.agentId)?.name ?? t('anyAgent') }),
    blocked: snapshot.sessions.some(session => session.cardId === card.id && session.state === 'running'),
    run: () => window.studio.approvePhaseStart({ projectId, cardId: card.id, entry: wait.entry }) };
  const next = wait && approvalTarget(snapshot.phaseRules, snapshot.columns, card.columnId);
  return next && { label: t('approveTo', { column: next.name }), text: [t('leaveWaits'), startsThere(t, snapshot, card, next.id)].filter(Boolean).join(' '),
    run: () => window.studio.moveCard({ id: card.id, columnId: next.id, approval: moveApproval(snapshot, card, next.id) }) };
}

/** Sends one decision. While it is on its way the button waits, so nothing is decided twice. */
export function DecideButton({ decision, title, mutate }: { decision: DirectDecision; title: string; mutate: Mutate }) {
  const [busy, setBusy] = useState(false), sent = useRef(false);
  return <button type="button" className={decision.careful ? 'secondary-button' : 'primary-button'} disabled={busy || decision.blocked} aria-label={`${decision.label}: ${title}`} onClick={async () => {
    if (sent.current || decision.ask && !window.confirm(decision.ask)) return;
    sent.current = true; setBusy(true);
    try { await mutate(decision.run); } finally { sent.current = false; setBusy(false); }
  }}>{decision.label}</button>;
}

/** A run that stopped at its usage limit and needs an answer. */
export function LimitDecision({ snapshot, item, language, mutate }: { snapshot: ProjectSnapshot; item: DecisionItem; language: LanguagePreference; mutate: Mutate }) {
  const session = item.kind === 'card' && item.sessionId ? snapshot.sessions.find(entry => entry.id === item.sessionId) : undefined;
  return session?.limitWait ? <LimitWaitActions language={language} wait={session.limitWait} projectId={snapshot.project.id} sessionId={session.id} title={item.title}
    onDone={() => mutate(async () => null)} /> : null;
}
