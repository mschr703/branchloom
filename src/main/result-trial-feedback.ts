import { randomUUID } from 'node:crypto';
import { answerLanguage } from '../shared/answer-language';
import { FEEDBACK_TEXT, MAX_FEEDBACK_PICTURES } from '../shared/feedback-round';
import type { ResultTrialView, TrialFeedbackInput, TrialFeedbackReceipt } from '../shared/result-batch';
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

/** Only the last local preview may supply an image. No renderer-provided bytes or file paths. */
export class TrialFeedback {
  private latest?: { feedbackId: string; viewedAt: string; view: ResultTrialView };

  constructor(private store: StudioStore, private png: (source: Buffer) => Buffer) {}

  opened(view: ResultTrialView): ResultTrialView {
    this.latest = undefined;
    const trial = lastResultTrial(this.store, view.projectId);
    if (!trial || trial.id !== view.id || !trial.pages.includes(view.page)) throw Error(changed);
    if (view.frame.kind !== 'image' || !trial.feedbackSources) return view;
    const feedbackId = randomUUID();
    this.latest = { feedbackId, viewedAt: new Date().toISOString(), view };
    return { ...view, feedbackId };
  }

  save(input: TrialFeedbackInput): TrialFeedbackReceipt {
    const current = this.latest;
    if (!current || input?.confirm !== true || input.feedbackId !== current.feedbackId ||
      typeof input.text !== 'string' || typeof input.withPicture !== 'boolean' || typeof input.cardId !== 'string')
      throw Error(changed);
    const { view, viewedAt } = current;
    const { projectId, id, page, viewport, frame } = view;
    if (input.projectId !== projectId || input.id !== id || input.page !== page || input.viewport !== viewport ||
      frame.kind !== 'image') throw Error(changed);
    const { cardId, withPicture } = input, text = input.text.trim();
    if ((!text && !withPicture) || text.length > FEEDBACK_TEXT || text.includes('\0')) throw Error('TRIAL_FEEDBACK_TEXT');
    try { assertSafeModelContext([{ field: 'Trial feedback', text }]); }
    catch { throw Error('TRIAL_FEEDBACK_TEXT'); }
    let undo: (() => void) | undefined;
    try {
      const result = this.store.db.transaction(() => {
        const trial = lastResultTrial(this.store, projectId);
        if (!trial || trial.id !== id) throw Error(changed);
        requireTrialTarget(this.store, trial, cardId);
        const { resultHead, testedAt } = trial;
        const sourceHead = trial.cards.find(card => card.cardId === cardId)!.sourceHead;
        const card = this.store.card(cardId);
        const reason = [labels[answerLanguage(input.language)], resultHead.slice(0, 12), testedAt].join(' · ');
        const description = [card.description, [reason, text].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
        if (description.length > 6000) throw Error('TRIAL_FEEDBACK_TEXT');
        const { contentRevision } = taskRevisionHistory(this.store, { projectId, cardId });
        const saved = confirmTaskRevision(this.store, { projectId, cardId, title: card.title, description, reason,
          expectedContentRevision: contentRevision }).revisions[0]!;
        const receipt: TrialFeedbackReceipt = { projectId, cardId, id, page, viewport, testedAt, viewedAt,
          resultHead, sourceHead, revision: saved.number, withPicture };
        this.store.db.prepare('INSERT INTO task_revision_trials(revision_id, receipt) VALUES (?, ?)')
          .run(saved.id, JSON.stringify(receipt));
        if (withPicture) {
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
      this.latest = undefined;
      return result;
    } catch (reason) {
      undo?.();
      if (reason instanceof Error && ['TRIAL_FEEDBACK_IMAGE', 'TRIAL_FEEDBACK_TEXT'].includes(reason.message)) throw reason;
      throw Error(changed);
    }
  }
}
