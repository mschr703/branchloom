import type { LanguagePreference } from './language';
import { boardLabels } from './board-language';
import { answerPauseCopy } from './components/answer-pause-language';
import { limitReason, limitSummary } from './components/UsageLimit';
import { usageLimitCopy } from './components/usage-limit-language';
import type { Card, Session, Workflow } from '../shared/types';
import type { BoardWorkflowSignal } from './board-workflow-signals';
import type { WorkflowRunEvidence, WorkflowRunEvidenceRow } from '../shared/workflow-evidence';

export interface SessionAttention {
  kind: 'review' | 'manual' | 'failed' | 'stopped' | 'paused';
  title: string;
  detail: string;
  next: string;
}

/** A stored run or workflow state is required before the dock claims a blocker. */
export function sessionAttention(session: Session, signal: BoardWorkflowSignal | null, linkedToRun = false, language: LanguagePreference = 'de'): SessionAttention | null {
  const t = boardLabels(language);
  if (session.state === 'running') return null;
  if (session.limitWait) return { kind: 'paused', title: usageLimitCopy(language).reached, detail: limitSummary(language, session.limitWait), next: limitReason(language, session.limitWait) };
  if (session.state === 'failed') return {
    kind: 'failed', title: t('failed'),
    detail: session.exitCode === null ? t('exitUnknown') : t('exitCode', session.exitCode),
    next: t('checkOutput'),
  };
  if (session.answerPausedAt) {
    const pause = answerPauseCopy(language);
    return { kind: 'paused', title: pause.paused, detail: pause.openQuestion, next: pause.saved };
  }
  if (session.state === 'stopped') return {
    kind: 'stopped', title: t('stopped'), detail: t('stoppedInfo'),
    next: t('restart'),
  };
  if (linkedToRun && signal?.states.includes('needs_review')) return {
    kind: 'review', title: t('reviewNeeded'),
    detail: t('reviewInfo'),
    next: t('checkResult'),
  };
  if (linkedToRun && signal?.states.includes('manual_wait')) return {
    kind: 'manual', title: t('manualPending'),
    detail: t('manualInfo'),
    next: t('checkStep'),
  };
  return null;
}

/** Review and manual waits must belong to this exact saved run, even when another workflow is newer on the card. */
export function workflowAttentionForSession(session: Session, workflows: Workflow[],
  evidence: Record<string, WorkflowRunEvidence>, language: LanguagePreference = 'de'): SessionAttention | null {
  const t = boardLabels(language);
  if (session.state !== 'exited') return null;
  const matches: Array<{ workflow: Workflow; row: WorkflowRunEvidenceRow }> = [];
  for (const workflow of workflows) {
    if ((workflow.state !== 'running' && workflow.state !== 'paused') || workflow.projectId !== session.projectId
      || !workflow.cardIds.includes(session.cardId)) continue;
    const saved = evidence[workflow.id];
    if (!saved || saved.projectId !== session.projectId || saved.workflowId !== workflow.id) continue;
    for (const row of saved.rows) {
      if (row.cardId === session.cardId && row.session?.id === session.id && !row.missingSession
        && Number.isInteger(row.stepIndex) && row.stepIndex >= 0 && row.stepIndex < workflow.steps.length
        && (row.state === 'needs_review' || row.state === 'manual_wait')) matches.push({ workflow, row });
    }
  }
  matches.sort((a, b) => Number(b.row.state === 'needs_review') - Number(a.row.state === 'needs_review')
    || b.workflow.updatedAt.localeCompare(a.workflow.updatedAt) || a.row.stepIndex - b.row.stepIndex);
  const match = matches[0];
  if (!match) return null;
  const context = t('stepContext', match.workflow.name, match.row.stepIndex + 1);
  return match.row.state === 'needs_review'
    ? { kind: 'review', title: t('reviewNeeded'),
      detail: t('needsCheck', context),
      next: t('checkReview') }
    : { kind: 'manual', title: t('manualPending'),
      detail: t('needsManual', context),
      next: t('checkStep') };
}

/** One entry per card, ordered by the latest saved run for this agent. */
export function agentCardHistory(sessions: Session[], cards: Card[], agentId: string): Array<{ card: Card | null; session: Session }> {
  const seen = new Set<string>();
  return sessions.filter((session) => session.agentId === agentId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
    .filter((session) => {
      if (seen.has(session.cardId)) return false;
      seen.add(session.cardId);
      return true;
    })
    .slice(0, 8)
    .map((session) => ({ session, card: cards.find((card) => card.id === session.cardId) ?? null }));
}
