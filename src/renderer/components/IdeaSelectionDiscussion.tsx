import { useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import { IDEA_TALK_LIMIT, type Idea, type IdeaCategory } from '../../shared/ideas';
import type { DraftTurn } from '../../shared/task-draft';
import type { AgentPreset } from '../../shared/types';
import { useSelectionTalk } from '../idea-selection-talks';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { ideaSelectionCount, ideaSelectionText } from './idea-selection-language';
import { coreMessage, ideaToolProblem } from './idea-tools-problem';
import { IdeaComposer, IdeaTurns } from './IdeaComposer';
import { ideasCopy } from './ideas-language';
import { ConversationPlanButton } from './ConversationPlan';
import { taskText } from './idea-task-language';
import { ProjectPlanningButton } from './ProjectPlanning';

export type ReviewedDiscussion = { projectId: string; selected: string[]; reviewed: string[]; discussion: string };
export type SelectionQuestion = 'editing' | 'waiting';

interface Props {
  projectId: string;
  ideaIds: string[];
  /** The notes as they are now, to notice what changed since the review. */
  ideas?: Idea[];
  dirtySelected: boolean;
  agents: AgentPreset[];
  onOpenAgents?: () => void;
  onQuestionState?: (state?: SelectionQuestion) => void;
  onReviewedDiscussion?: (review?: ReviewedDiscussion) => void;
  onClear: () => void;
  onSynthesisSaved: (idea: Idea) => void;
  onPlanApplied?: () => unknown;
  onOpenCard?: (id: string) => unknown;
}

export function IdeaSelectionDiscussion({ projectId, ideaIds, ideas, dirtySelected, agents, onOpenAgents, onQuestionState, onReviewedDiscussion, onClear, onSynthesisSaved, onPlanApplied, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = ideaSelectionText(language);
  const common = ideasCopy[language];
  const [talk, change] = useSelectionTalk(projectId, ideaIds);
  const { turns, synthesis, synthesisPreview, message, busy, error } = talk;
  const outdated = Boolean(talk.preview?.ideas.some((item) => ideas?.some((now) => now.id === item.id && now.updatedAt > item.updatedAt)));
  const preview = outdated ? null : talk.preview;
  // The preview is valid for the order the notes were reviewed in, not for the order they are checked in now.
  const reviewed = preview?.ideas.map((item) => item.id) ?? ideaIds;
  const pending = busy || !!message.trim();
  const tooMany = ideaIds.length > IDEA_TALK_LIMIT;
  useLayoutEffect(() => {
    onQuestionState?.(busy ? 'waiting' : pending ? 'editing' : undefined);
    return () => onQuestionState?.(undefined);
  }, [busy, pending, onQuestionState]);
  // Only a current review of these exact notes can offer its conversation for planning.
  const discussion = turns.map(turn => turn.text).join('\n\n');
  useLayoutEffect(() => {
    if (!onReviewedDiscussion || !preview || preview.projectId !== projectId) return;
    const ids = preview.ideas.map(item => item.id);
    if (ids.length !== ideaIds.length || !ideaIds.every(id => ids.includes(id))) return;
    onReviewedDiscussion({ projectId, selected: ideaIds, reviewed: ids, discussion });
    return () => onReviewedDiscussion(undefined);
  }, [projectId, ideaIds, preview, discussion, onReviewedDiscussion]);

  // It may have failed while the person was elsewhere, and a long talk stands above it.
  const problem = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) problem.current?.scrollIntoView?.({ block: 'nearest' }); }, [error]);

  async function review() {
    if (busy || dirtySelected) return;
    change({ busy: true, error: '', preview: null, turns: [], synthesis: null, synthesisPreview: null });
    try { change({ preview: await window.studio.previewIdeaSelection({ projectId, ideaIds }) }); }
    catch (reason) { change({ error: ideaToolProblem(reason, language) }); }
    finally { change({ busy: false }); }
  }

  async function ask() {
    if (busy || dirtySelected || !preview || !message.trim()) return;
    const question: DraftTurn = { role: 'user', text: message.trim(), sentAt: new Date().toISOString() }, next = [...turns.slice(-10), question];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.shift();
    change({ busy: true, error: '' });
    try {
      const answer = await window.studio.discussIdeaSelection({ projectId, ideaIds: reviewed,
        previewToken: preview.previewToken, turns: next.map(({ role, text }) => ({ role, text })) });
      change({ turns: [...turns, question, { role: 'assistant', text: answer.reply, sentAt: new Date().toISOString() }], message: '', synthesisPreview: null,
        synthesis: answer.suggestedTitle || answer.suggestedBody ? { title: answer.suggestedTitle, body: answer.suggestedBody,
          category: answer.suggestedCategory ?? 'idea' } : null });
    } catch (reason) {
      const detail = coreMessage(reason);
      change({ error: ideaToolProblem(reason, language),
        ...(detail.includes('seit der Vorschau') || detail.includes('fehlende oder bereits übernommene') ? { preview: null } : {}) });
    } finally { change({ busy: false }); }
  }

  const draftProblem = (reason: unknown) => {
    const detail = coreMessage(reason);
    change({ synthesisPreview: null, error: ideaToolProblem(reason, language),
      ...(detail.includes('seit dem Gespräch') || detail.includes('fehlende oder bereits übernommene') ? { preview: null } : {}) });
  };

  async function reviewSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis?.title.trim()) return;
    change({ busy: true, error: '', synthesisPreview: null });
    try { change({ synthesisPreview: await window.studio.previewIdeaSynthesis({ projectId, ideaIds: reviewed,
      selectionPreviewToken: preview.previewToken, ...synthesis }) }); }
    catch (reason) { draftProblem(reason); }
    finally { change({ busy: false }); }
  }

  async function saveSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis || !synthesisPreview) return;
    if (message.trim() && !window.confirm(t('discard'))) return;
    change({ busy: true, error: '' });
    try {
      const saved = await window.studio.saveIdeaSynthesis({ projectId, ideaIds: reviewed,
        selectionPreviewToken: preview.previewToken, ...synthesis, previewToken: synthesisPreview.previewToken });
      change({ message: '', synthesis: null, synthesisPreview: null });
      onSynthesisSaved(saved);
    } catch (reason) { draftProblem(reason); }
    finally { change({ busy: false }); }
  }

  function draft(patch: Partial<{ title: string; body: string; category: IdeaCategory }>) {
    if (synthesis) change({ synthesis: { ...synthesis, ...patch }, synthesisPreview: null });
  }

  function startOver() {
    if (window.confirm(common.discardChat)) change({ turns: [], synthesis: null, synthesisPreview: null, error: '' });
  }

  return <div className="ideas-selection-discussion">
    <p className="ideas-conversation-subject">{ideaSelectionCount(language, ideaIds.length)} {t('explicit')}</p>
    {!preview ? <button className="secondary-button" type="button" disabled={busy || dirtySelected || tooMany}
      onClick={() => void review()}>{t('review')} <ArrowRight size={16} aria-hidden="true" /></button> : null}
    {outdated ? <p className="ideas-muted">{ideaToolProblem(new Error('Eine ausgewählte Idee hat sich seit der Vorschau geändert. Bitte erneut prüfen.'), language)}</p> : null}
    {tooMany ? <p className="ideas-muted">{t('tooMany', { n: IDEA_TALK_LIMIT })}</p> : null}
    {dirtySelected ? <p className="ideas-muted">{t('saveFirst')}</p> : null}
    {preview ? <section className="ideas-selection-preview" aria-label={t('preview')}>
      <h4>{t('goesOut')}</h4>
      <ol>{preview.ideas.map((item) => <li key={item.id}><details><summary>{item.title}</summary>
        <p>{item.body || t('noNotes')}</p><small>{common[item.category]} · ID {item.id} · {new Date(item.updatedAt).toLocaleString(languageLocale(language))}</small>
      </details></li>)}</ol>
      <p>{t('alsoSent')}</p>
    </section> : null}
    {turns.length ? <IdeaTurns turns={turns} label={t('conversation')} /> : null}
    {preview && turns.length > 0 && onPlanApplied && <div>
      <ConversationPlanButton scope={{ projectId }} goal={discussion} templateLabel={taskText(language)('workflow')}
        disabled={dirtySelected || pending} />
      <p className="ideas-muted">{t('separate')}</p>
      <ProjectPlanningButton scope={{ projectId, source: 'ideas' }} ideaPicker language={language} chosen={reviewed}
        disabled={dirtySelected || pending} onApplied={onPlanApplied} className="secondary-button" />
    </div>}
    {synthesis ? <section className="ideas-selection-suggestion" aria-label={t('suggestion')}><strong>{t('notSaved')}</strong>
      <label>{common.title}<input maxLength={160} value={synthesis.title} disabled={busy} onChange={(event) => draft({ title: event.target.value })} /></label>
      <label>{t('notes')}<textarea rows={4} maxLength={8_000} value={synthesis.body} disabled={busy} onChange={(event) => draft({ body: event.target.value })} /></label>
      <label>{common.area}<select value={synthesis.category} disabled={busy} onChange={(event) => draft({ category: event.target.value as IdeaCategory })}><option value="idea">{common.idea}</option><option value="backlog">{common.backlog}</option><option value="roadmap">{common.roadmap}</option></select></label>
      <button className="secondary-button" type="button" disabled={busy || dirtySelected || !synthesis.title.trim()} onClick={() => void reviewSynthesis()}>{t('checkDraft')}</button>
      {synthesisPreview ? <div className="ideas-synthesis-preview" aria-label={t('draft')}><h4>{t('newNote')}</h4><p><strong>{synthesisPreview.title}</strong></p><p>{synthesisPreview.body || t('noNotes')}</p><small>{common[synthesisPreview.category]} · {t('sources', { n: synthesisPreview.sourceIdeas.length, titles: synthesisPreview.sourceIdeas.map((source) => source.title).join(', ') })}</small><small>{t('originals')}</small><button className="primary-button" type="button" disabled={busy} onClick={() => void saveSynthesis()}>{t('save')}</button></div> : null}
    </section> : null}
    {preview ? <IdeaComposer agents={agents} value={message} limit={4_000} label={t(turns.length ? 'followUp' : 'question')} placeholder={t('placeholder')}
      send={common.discuss} busy={busy} blocked={dirtySelected} onChange={(value) => change({ message: value })} onAsk={ask} onOpenAgents={onOpenAgents} /> : null}
    {error ? <p ref={problem} role="alert" className="ideas-feedback error">{error}</p> : null}
    <div className="brainstorm-actions">
      <button className="text-button" type="button" disabled={busy} onClick={onClear}>{common.clear}</button>
      {turns.length ? <button type="button" className="icon-button" title={common.deleteChat} aria-label={common.deleteChat} disabled={busy} onClick={startOver}><Trash2 size={16} aria-hidden="true" /></button> : null}
    </div>
  </div>;
}
