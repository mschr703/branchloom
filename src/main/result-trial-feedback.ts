import { randomUUID } from 'node:crypto';
import { answerLanguage } from '../shared/answer-language';
import { FEEDBACK_TEXT, MAX_FEEDBACK_PICTURES } from '../shared/feedback-round';
import type { ResultTrial, ResultTrialView, TrialFeedbackInput, TrialFeedbackReceipt } from '../shared/result-batch';
import type { TrialFeedbackRound } from '../shared/result-batch';
import type { WorkflowRoundResults } from '../shared/workflow-round-results';
import { roundFeedbackTarget } from './workflow-round-trial';
import { attachTrialPicture, cardPictures } from './card-feedback';
import { requireTrialTarget } from './result-batch';
import { lastResultTrial } from './result-trial';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { confirmTaskRevision, taskRevisionHistory } from './task-revisions';

const changed = 'TRIAL_FEEDBACK_CHANGED';
const labels = {
  de: 'Rückmeldung zum Test', en: 'Trial feedback', fr: 'Retour sur le test', 'zh-CN': '测试反馈', ru: 'Отзыв о проверке',
};
const earlier = {
  de: 'Rückmeldung zur früheren Etappenprobe', en: 'Feedback on an earlier round test', fr: 'Retour sur un test d’étape antérieur',
  'zh-CN': '对先前轮次测试的反馈', ru: 'Отзыв о предыдущей проверке этапа',
};

/** Only the last local preview may supply an image. No renderer-provided bytes or file paths. */
export class TrialFeedback {
  private latest?: { feedbackId: string; viewedAt: string; view: ResultTrialView };
  private report?: { projectId: string; grant?: { id: string; feedbackId: string } };
  private round?: { projectId: string; grant?: { id: string; feedbackId: string; round: TrialFeedbackRound } };

  constructor(private store: StudioStore, private png: (source: Buffer) => Buffer) {}

  /** Navigation cancels any offer from the previous round, even in the same project.
   * Keep this separate from report and image grants. A report remains readable if
   * the project no longer has a suitable target. */
  requestRound(projectId: string) {
    if (this.report?.projectId !== projectId) this.report = undefined;
    const pending: NonNullable<TrialFeedback['round']> = { projectId };
    this.round = pending;
    return (report: WorkflowRoundResults | null): WorkflowRoundResults | null => {
      if (!report?.trial?.id || report.projectId !== projectId || this.round !== pending) return report;
      const { trial, runId, id: activationId } = report;
      const unavailable = { ...report, trial: { ...trial, feedback: 'unavailable' as const } };
      try {
        const current = lastResultTrial(this.store, projectId);
        if (!current) return unavailable;
        const target = roundFeedbackTarget(this.store, { projectId, runId, activationId }, report.trial.id, current);
        if (typeof target === 'string') return { ...report, trial: { ...trial, feedback: target } };
        const reportFeedbackId = randomUUID();
        pending.grant = { id: current.id, feedbackId: reportFeedbackId, round: { ...target.round } };
        return { ...report, trial: { ...trial, feedback: { ...target, reportFeedbackId } } };
      } catch { return unavailable; }
    };
  }

  /** Capture the requested project before awaiting the worker. A late reply for
   * another project must not replace the current grant or the last viewed image. */
  requestReport(projectId: string) {
    if (this.round?.projectId !== projectId) this.round = undefined;
    if (!this.report || this.report.projectId !== projectId) this.report = { projectId };
    const pending = this.report;
    return (): ResultTrial | null => {
      const trial = lastResultTrial(this.store, projectId);
      if (pending !== this.report) return trial;
      if (!trial?.feedbackSources) {
        delete pending.grant;
        return trial;
      }
      if (!pending.grant || pending.grant.id !== trial.id) pending.grant = { id: trial.id, feedbackId: randomUUID() };
      return { ...trial, reportFeedbackId: pending.grant.feedbackId };
    };
  }

  opened(view: ResultTrialView): ResultTrialView {
    this.latest = undefined;
    const trial = lastResultTrial(this.store, view.projectId);
    if (!trial || trial.id !== view.id || !trial.pages.includes(view.page)) throw Error(changed);
    if (view.frame.kind !== 'image' || !trial.feedbackSources) return view;
    const feedbackId = randomUUID();
    this.latest = { feedbackId, viewedAt: new Date().toISOString(), view };
    return { ...view, feedbackId };
  }

  private origin(input: TrialFeedbackInput) {
    if (input.source === 'report') {
      if (input.withPicture !== false || 'page' in input || 'viewport' in input || 'viewedAt' in input ||
          'recordedAt' in input || 'frame' in input) throw Error(changed);
      if ('round' in input) {
        const grant = this.round?.grant, from = input.round;
        if (!grant || input.projectId !== this.round?.projectId || input.id !== grant.id || input.feedbackId !== grant.feedbackId ||
            !from || from.id !== grant.round.id || from.activationId !== grant.round.activationId || from.runId !== grant.round.runId ||
            from.resultHead !== grant.round.resultHead || from.testedAt !== grant.round.testedAt || from.kind !== grant.round.kind)
          throw Error(changed);
        return { kind: 'report', round: grant.round } as const;
      }
      const grant = this.report?.grant;
      if (!grant || input.projectId !== this.report?.projectId || input.id !== grant.id || input.feedbackId !== grant.feedbackId)
        throw Error(changed);
      return { kind: 'report', round: undefined } as const;
    }
    const current = this.latest;
    if ('round' in input || input.source !== undefined || !current || input.feedbackId !== current.feedbackId) throw Error(changed);
    const { projectId, id, page, viewport, frame } = current.view;
    if (input.projectId !== projectId || input.id !== id || input.page !== page || input.viewport !== viewport ||
      frame.kind !== 'image') throw Error(changed);
    return { kind: 'image', page, viewport, frame, viewedAt: current.viewedAt } as const;
  }

  save(input: TrialFeedbackInput): TrialFeedbackReceipt {
    if (input?.confirm !== true || typeof input.text !== 'string' || typeof input.withPicture !== 'boolean' || typeof input.cardId !== 'string')
      throw Error(changed);
    const source = this.origin(input);
    const { projectId, id, cardId, withPicture } = input, text = input.text.trim();
    if ((!text && !withPicture) || text.length > FEEDBACK_TEXT || text.includes('\0')) throw Error('TRIAL_FEEDBACK_TEXT');
    try { assertSafeModelContext([{ field: 'Trial feedback', text }]); }
    catch { throw Error('TRIAL_FEEDBACK_TEXT'); }
    let undo: (() => void) | undefined;
    try {
      const result = this.store.db.transaction(() => {
        const trial = lastResultTrial(this.store, projectId);
        if (!trial || trial.id !== id) throw Error(changed);
        let round: (TrialFeedbackRound & { sourceHead: string }) | undefined;
        if (source.kind === 'report' && source.round) {
          const { runId, activationId } = source.round;
          const target = roundFeedbackTarget(this.store, { projectId, runId, activationId }, source.round.id, trial);
          if (typeof target === 'string' || target.round.kind !== source.round.kind) throw Error(changed);
          const card = target.cards.find(row => row.cardId === cardId);
          if (!card) throw Error(changed);
          round = { ...target.round, sourceHead: card.roundHead };
        }
        requireTrialTarget(this.store, trial, cardId);
        const { resultHead, testedAt } = trial;
        const sourceHead = trial.cards.find(card => card.cardId === cardId)!.sourceHead;
        const card = this.store.card(cardId);
        const language = answerLanguage(input.language);
        const reason = round?.kind === 'historical'
          ? [earlier[language], round.resultHead.slice(0, 12), round.testedAt, '#' + round.id.slice(0, 10)].join(' · ')
          : [labels[language], resultHead.slice(0, 12), testedAt].join(' · ');
        const description = [card.description, [reason, text].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
        if (description.length > 6000) throw Error('TRIAL_FEEDBACK_TEXT');
        const { contentRevision } = taskRevisionHistory(this.store, { projectId, cardId });
        const saved = confirmTaskRevision(this.store, { projectId, cardId, title: card.title, description, reason,
          expectedContentRevision: contentRevision }).revisions[0]!;
        const base = { projectId, cardId, id, testedAt, resultHead, sourceHead, revision: saved.number };
        const receipt: TrialFeedbackReceipt = source.kind === 'report'
          ? { ...base, source: 'report', recordedAt: saved.createdAt, withPicture: false, ...(round && { round }) }
          : { ...base, page: source.page, viewport: source.viewport, viewedAt: source.viewedAt, withPicture };
        this.store.db.prepare('INSERT INTO task_revision_trials(revision_id, receipt) VALUES (?, ?)')
          .run(saved.id, JSON.stringify(receipt));
        if (source.kind === 'image' && withPicture) {
          const { frame, viewedAt } = source;
          const prefix = 'data:image/png;base64,';
          if (!frame.image.startsWith(prefix) || cardPictures(this.store, { cardId }).length >= MAX_FEEDBACK_PICTURES)
            throw Error('TRIAL_FEEDBACK_IMAGE');
          try {
            const bytes = this.png(Buffer.from(frame.image.slice(prefix.length), 'base64'));
            const sessions = this.store.db.prepare('SELECT session_id FROM result_trial_sources WHERE project_id=?')
              .pluck().all(projectId) as string[];
            undo = attachTrialPicture(this.store, cardId, saved.id, bytes, [reason, text].filter(Boolean).join('\n'), viewedAt, sessions);
          } catch { throw Error('TRIAL_FEEDBACK_IMAGE'); }
        }
        return receipt;
      }).immediate();
      if (source.kind === 'report' && source.round) delete this.round?.grant;
      else if (source.kind === 'report') delete this.report?.grant;
      else this.latest = undefined;
      return result;
    } catch (reason) {
      undo?.();
      if (reason instanceof Error && ['TRIAL_FEEDBACK_IMAGE', 'TRIAL_FEEDBACK_TEXT'].includes(reason.message)) throw reason;
      throw Error(changed);
    }
  }
}
