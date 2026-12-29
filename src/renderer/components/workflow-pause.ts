import type { Workflow } from '../../shared/types';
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

export function workflowPauseDescription(workflow: Workflow, language: LanguagePreference = 'de'): string {
  const t = workflowLabels(language);
  if (workflow.limitWait) return limitDescription(language, workflow.limitWait);
  if (workflow.startError && /Team-(?:Absprache|Memory)/i.test(workflow.startError.message))
    return shownFailure(language, workflow.startError.message) + t('checkMemory');
  if (workflow.startError && (workflow.pauseReason === 'review' || workflow.pauseReason === 'manual'))
    return shownFailure(language, workflow.startError.message);
  return workflow.startError
    ? t('startError', shownFailure(language, workflow.startError.message).trimEnd().replace(/[.。]$/, ''))
    : workflowPauseCopy(workflow.pauseReason, language).description;
}
