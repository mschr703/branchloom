import { useLayoutEffect, useState } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import type { Idea, IdeaCategory, IdeaReply, IdeaSelectionPreview, IdeaSynthesisPreview } from '../../shared/ideas';
import type { DraftTurn } from '../../shared/task-draft';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { ideaSelectionCount, ideaSelectionText } from './idea-selection-language';
import { coreMessage, ideaToolProblem } from './idea-tools-problem';
import { agentLabels } from './agent-language';
import { ideasCopy } from './ideas-language';


interface Props {
  projectId: string;
  ideaIds: string[];
  dirtySelected: boolean;
  agentReady: boolean;
  onMessagePendingChange?: (pending: boolean) => void;
  onClear: () => void;
  onSynthesisSaved: (idea: Idea) => void;
}

export function IdeaSelectionDiscussion({ projectId, ideaIds, dirtySelected, agentReady, onMessagePendingChange, onClear, onSynthesisSaved }: Props) {
  const language = useUiLanguage();
  const t = ideaSelectionText(language);
  const common = ideasCopy[language];
  const [preview, setPreview] = useState<IdeaSelectionPreview | null>(null);
  const [turns, setTurns] = useState<DraftTurn[]>([]);
  const [reply, setReply] = useState<IdeaReply | null>(null);
  const [synthesis, setSynthesis] = useState<{ title: string; body: string; category: IdeaCategory } | null>(null);
  const [synthesisPreview, setSynthesisPreview] = useState<IdeaSynthesisPreview | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { onMessagePendingChange?.(Boolean(message.trim()));
    return () => onMessagePendingChange?.(false); }, [message, onMessagePendingChange]);

  async function review() {
    if (busy || dirtySelected) return;
    setBusy(true); setError(''); setPreview(null); setTurns([]); setReply(null); setSynthesis(null); setSynthesisPreview(null);
    try { setPreview(await window.studio.previewIdeaSelection({ projectId, ideaIds })); }
    catch (reason) { setError(ideaToolProblem(reason, language)); }
    finally { setBusy(false); }
  }

  async function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || dirtySelected || !agentReady || !preview || !message.trim()) return;
    const next: DraftTurn[] = [...turns.slice(-10), { role: 'user', text: message.trim() }];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.shift();
    setBusy(true); setError('');
    try {
      const answer = await window.studio.discussIdeaSelection({ projectId, ideaIds,
        previewToken: preview.previewToken, turns: next });
      setTurns([...next, { role: 'assistant', text: answer.reply }]);
      setReply(answer); setMessage(''); setSynthesisPreview(null);
      if (answer.suggestedTitle || answer.suggestedBody)
        setSynthesis({ title: answer.suggestedTitle, body: answer.suggestedBody,
          category: answer.suggestedCategory ?? 'idea' });
      else setSynthesis(null);
    } catch (reason) {
      const detail = coreMessage(reason);
      if (detail.includes('seit der Vorschau') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setError(ideaToolProblem(reason, language));
    } finally { setBusy(false); }
  }

  async function reviewSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis?.title.trim()) return;
    setBusy(true); setError(''); setSynthesisPreview(null);
    try { setSynthesisPreview(await window.studio.previewIdeaSynthesis({ projectId, ideaIds,
      selectionPreviewToken: preview.previewToken, ...synthesis })); }
    catch (reason) {
      const detail = coreMessage(reason);
      if (detail.includes('seit dem Gespräch') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setError(ideaToolProblem(reason, language));
    }
    finally { setBusy(false); }
  }

  async function saveSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis || !synthesisPreview) return;
    if (message.trim() && !window.confirm(t('discard'))) return;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.saveIdeaSynthesis({ projectId, ideaIds,
        selectionPreviewToken: preview.previewToken, ...synthesis, previewToken: synthesisPreview.previewToken });
      onSynthesisSaved(saved);
    } catch (reason) {
      const detail = coreMessage(reason);
      if (detail.includes('seit dem Gespräch') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setSynthesisPreview(null); setError(ideaToolProblem(reason, language));
    }
    finally { setBusy(false); }
  }

  return <div className="ideas-selection-discussion">
    <p className="ideas-conversation-subject">{ideaSelectionCount(language, ideaIds.length)} {t('explicit')}</p>
    {!preview ? <button className="secondary-button" type="button" disabled={busy || dirtySelected}
      onClick={() => void review()}>{t('review')} <ArrowRight size={16} aria-hidden="true" /></button> : null}
    {dirtySelected ? <p className="ideas-muted">{t('saveFirst')}</p> : null}
    {preview ? <section className="ideas-selection-preview" aria-label={t('preview')}>
      <h4>{t('goesOut')}</h4>
      <ol>{preview.ideas.map((item) => <li key={item.id}><details><summary>{item.title}</summary>
        <p>{item.body || t('noNotes')}</p><small>{common[item.category]} · ID {item.id} · {new Date(item.updatedAt).toLocaleString(languageLocale(language))}</small>
      </details></li>)}</ol>
      <p>{t('alsoSent')}</p>
    </section> : null}
    {turns.length ? <div className="ideas-turns" aria-label={t('conversation')}>{turns.map((turn, index) => <div className={`ideas-turn ${turn.role}`} key={`${index}-${turn.role}`}><strong>{turn.role === 'user' ? common.you : agentLabels(language)('agent')}</strong><p>{turn.text}</p></div>)}</div> : null}
    {reply && synthesis ? <section className="ideas-selection-suggestion" aria-label={t('suggestion')}><strong>{t('notSaved')}</strong>
      <label>{common.title}<input maxLength={160} value={synthesis.title} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, title: event.target.value }); setSynthesisPreview(null); }} /></label>
      <label>{t('notes')}<textarea rows={4} maxLength={8_000} value={synthesis.body} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, body: event.target.value }); setSynthesisPreview(null); }} /></label>
      <label>{common.area}<select value={synthesis.category} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, category: event.target.value as IdeaCategory }); setSynthesisPreview(null); }}><option value="idea">{common.idea}</option><option value="backlog">{common.backlog}</option><option value="roadmap">{common.roadmap}</option></select></label>
      <button className="secondary-button" type="button" disabled={busy || dirtySelected || !synthesis.title.trim()} onClick={() => void reviewSynthesis()}>{t('checkDraft')}</button>
      {synthesisPreview ? <div className="ideas-synthesis-preview" aria-label={t('draft')}><h4>{t('newNote')}</h4><p><strong>{synthesisPreview.title}</strong></p><p>{synthesisPreview.body || t('noNotes')}</p><small>{common[synthesisPreview.category]} · {t('sources', { n: synthesisPreview.sourceIdeas.length, titles: synthesisPreview.sourceIdeas.map((source) => source.title).join(', ') })}</small><small>{t('originals')}</small><button className="primary-button" type="button" disabled={busy} onClick={() => void saveSynthesis()}>{t('save')}</button></div> : null}
    </section> : null}
    {preview ? <form className="ideas-ask" onSubmit={(event) => void ask(event)}><label>{t(turns.length ? 'followUp' : 'question')}<textarea rows={3} maxLength={4_000} value={message} disabled={busy || dirtySelected} onChange={(event) => setMessage(event.target.value)} placeholder={t('placeholder')} /></label><button className="secondary-button" type="submit" disabled={busy || dirtySelected || !agentReady || !message.trim()}><Send size={16} aria-hidden="true" />{busy ? common.wait : t('discuss')}</button></form> : null}
    {error ? <p role="alert" className="ideas-feedback error">{error}</p> : null}
    <button className="text-button" type="button" disabled={busy} onClick={onClear}>{common.clear}</button>
  </div>;
}
