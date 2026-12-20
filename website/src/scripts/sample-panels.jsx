import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { sampleStudio as studio } from './sample-studio.js';
import { boardLabels } from './sample-language.js';

// Desktop panels that require a repository or a signed-in team have no browser entry point.
export const TrelloImportPanel = () => null;
export const TaskDraftAssistant = () => null;
export const QaCoveragePanel = () => null;
export const ColumnSettingsSheet = () => null;
export const BoardDependencyTrace = () => null;
export const BoardSessionDock = () => null;
export const publishBoardCardLocation = () => {};
export const boardPreferenceStorage = () => studio.state;
export const readBoardLayout = state => state.boardView;
export const readBoardGrouping = state => state.grouping || 'stage';
export const readBoardTableSort = state => state.sort || 'board';
export const saveBoardGrouping = (state, _, value) => { state.grouping = value; };
export const saveBoardTableSort = (state, _, value) => { state.sort = value; };
export const saveBoardLayout = (state, _, value) => {
  if (state.boardView === value) return;
  state.boardView = value;
  state.checklist.viewSwitched = true;
  studio.onLayout();
};

export function CardPanel({ card, onClose, language }) {
  const dialog = useRef(null);
  const item = studio.find(card.id);
  const t = studio.ui.board;
  const label = boardLabels(language);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    node.querySelector('input').focus();
    return () => node.close();
  }, []);
  function save(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.title = data.title.trim();
    if (!data.title) return;
    studio.updateCard({ id: card.id, ...data });
    onClose();
  }
  const select = (name, choices) => <label>{t[name + 'Label']}
    <select name={name} defaultValue={item[name]}>
      {Object.entries(choices).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
  return <dialog className="sample-card" ref={dialog} onCancel={onClose} aria-labelledby="sample-title">
    <form onSubmit={save}>
      <header><strong id="sample-title">{t.editBtn} · #{card.id}</strong>
        <button type="button" onClick={onClose} aria-label={t.cancelBtn}><X size={18}/></button>
      </header>
      <label>{t.titleLabel}<input name="title" required pattern=".*\S.*" maxLength={160} defaultValue={item.title}/></label>
      <label>{t.nextStepLabel}<textarea name="nextStep" maxLength={500} defaultValue={item.nextStep}/></label>
      {select('stage', t.stages)}
      {select('priority', Object.fromEntries(['none','low','medium','high','urgent'].map(p => [p[0].toUpperCase() + p.slice(1), label(p)])))}
      {select('owner', { Alex: 'Alex', Mira: 'Mira', Unassigned: studio.runtime.unassigned })}
      {select('agent', { 'Codex CLI': 'Codex CLI', 'Claude Code': 'Claude Code', 'Gemini CLI': 'Gemini CLI', 'Antigravity CLI': 'Antigravity CLI', 'No AI (manual)': studio.runtime.noAiManual })}
      {item.worktree && <code>{item.worktree}</code>}
      {item.feedback && <p>{t.feedbackPrefix} {item.feedback}</p>}
      <footer>
        <button type="button" className="btn btn--secondary" onClick={onClose}>{t.cancelBtn}</button>
        <button className="btn btn--primary" type="submit">{t.saveBtn}</button>
      </footer>
    </form>
  </dialog>;
}
