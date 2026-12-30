import { legacyProgramFailure } from '../../shared/agent-program-message';
import type { Workflow } from '../../shared/types';
import { stepCardAdoption } from '../../shared/workflow-evidence';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { limitDescription } from './UsageLimit';
import { usageLimitCopy } from './usage-limit-language';
import { workflowLabels } from './workflow-language';

export function workflowPauseCopy(reason: Workflow['pauseReason'], language: LanguagePreference = 'de'): { description: string; action: string } {
  const t = workflowLabels(language);
  if (reason === 'haltpoint') return { description: t('haltpoint'), action: t('resumeAfter') };
  if (reason === 'approval') return { description: t('approvalRequired'), action: t('approve') };
  if (reason === 'manual') return { description: t('manualPending'), action: t('complete') };
  if (reason === 'review') return { description: t('reviewPending'), action: t('restart') };
  if (reason === 'wireframe') return { description: t('wireframe'), action: t('resumeDesign') };
  return { description: t('pausedHint'), action: t('resume') };
}

/** What the button of a paused workflow does. */
export function workflowPauseAction(workflow: Workflow, language: LanguagePreference = 'de'): string {
  return workflow.limitWait ? usageLimitCopy(language).now : workflowPauseCopy(workflow.pauseReason, language).action;
}

/** Older builds combined unrelated waits and truncated the result after 500
 * characters. Keep the full diagnostic available separately from the next step.
 * This only changes display, never start permission or the card to open. */
export function firstCardWait(message: string): string {
  if (!message.startsWith('Karte „')) return message;
  const next = message.search(/[.!?] Karte „/);
  return next < 0 ? message : message.slice(0, next + 1);
}

/** An earlier wait still belongs in the history. Resuming remains an explicit
 * action and will check the actual project and all its prerequisites again. */
export function changedSinceCardWait(workflow: Workflow) {
  const wait = workflow.startError;
  return !!wait && wait.message.startsWith('Karte „') &&
    !!workflow.stepCards?.some(row => (stepCardAdoption(row) ?? '') > wait.at);
}

export function onlyWaitingForSlot(flow: Workflow) {
  return !!flow.slotWait && !flow.stepCards?.some(row => row.state === 'running');
}

export function workflowPauseDescription(workflow: Workflow, language: LanguagePreference = 'de'): string {
  const t = workflowLabels(language);
  if (workflow.waitingForExit) return t('stepProcessLive');
  if (workflow.limitWait) return limitDescription(language, workflow.limitWait);
  if (workflow.stepCards && workflow.startError?.message.startsWith('Karte „')) {
    if (changedSinceCardWait(workflow)) return t('stepCheckAgain');
    const message = firstCardWait(workflow.startError.message);
    return shownFailure(language, message);
  }
  const reason = workflow.startError?.message;
  if (legacyProgramFailure(reason)) return t('missingProgram');
  if (reason && (reason.startsWith('Das Programm für „') || reason.startsWith('Das Profil „')) && reason.includes('unter „Agenten“'))
    return shownFailure(language, reason);
  if (workflow.startError && /Team-(?:Absprache|Memory)/i.test(workflow.startError.message))
    return shownFailure(language, workflow.startError.message) + t('checkMemory');
  if (workflow.startError && (workflow.pauseReason === 'review' || workflow.pauseReason === 'manual'))
    return shownFailure(language, workflow.startError.message);
  return workflow.startError
    ? t('startError', shownFailure(language, workflow.startError.message).trimEnd().replace(/[.。]$/, ''))
    : workflowPauseCopy(workflow.pauseReason, language).description;
}
