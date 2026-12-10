import { useLayoutEffect, useState } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import type { Idea, IdeaCategory, IdeaReply, IdeaSelectionPreview, IdeaSynthesisPreview } from '../../shared/ideas';
import type { DraftTurn } from '../../shared/task-draft';

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const categoryLabels: Record<IdeaCategory, string> = { idea: 'Idee', backlog: 'Backlog', roadmap: 'Roadmap' };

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
    catch (reason) { setError(messageOf(reason)); }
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
      const detail = messageOf(reason);
      if (detail.includes('seit der Vorschau') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setError(detail.startsWith('Error invoking remote method') && detail.includes('Error: ')
        ? detail.slice(detail.lastIndexOf('Error: ') + 7) : detail);
    } finally { setBusy(false); }
  }

  async function reviewSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis?.title.trim()) return;
    setBusy(true); setError(''); setSynthesisPreview(null);
    try { setSynthesisPreview(await window.studio.previewIdeaSynthesis({ projectId, ideaIds,
      selectionPreviewToken: preview.previewToken, ...synthesis })); }
    catch (reason) {
      const detail = messageOf(reason);
      if (detail.includes('seit dem Gespräch') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setError(detail);
    }
    finally { setBusy(false); }
  }

  async function saveSynthesis() {
    if (busy || dirtySelected || !preview || !synthesis || !synthesisPreview) return;
    if (message.trim() && !window.confirm('Ungesendete Nachricht verwerfen und neue Notiz speichern?')) return;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.saveIdeaSynthesis({ projectId, ideaIds,
        selectionPreviewToken: preview.previewToken, ...synthesis, previewToken: synthesisPreview.previewToken });
      onSynthesisSaved(saved);
    } catch (reason) {
      const detail = messageOf(reason);
      if (detail.includes('seit dem Gespräch') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setSynthesisPreview(null); setError(detail);
    }
    finally { setBusy(false); }
  }

  return <div className="ideas-selection-discussion">
    <p className="ideas-conversation-subject">{ideaIds.length} gespeicherte Ideen ausgewählt. Erst ein gesonderter Klick startet Codex.</p>
    {!preview ? <button className="secondary-button" type="button" disabled={busy || dirtySelected}
      onClick={() => void review()}>Auswahl prüfen <ArrowRight size={16} aria-hidden="true" /></button> : null}
    {dirtySelected ? <p className="ideas-muted">Speichere die Änderungen an der ausgewählten Notiz zuerst.</p> : null}
    {preview ? <section className="ideas-selection-preview" aria-label="Gesprächsvorschau">
      <h4>Diese gespeicherten Quellen gehen an Codex</h4>
      <ol>{preview.ideas.map((item) => <li key={item.id}><details><summary>{item.title}</summary>
        <p>{item.body || 'Keine weiteren Notizen.'}</p><small>{categoryLabels[item.category]} · ID {item.id} · {new Date(item.updatedAt).toLocaleString('de-DE')}</small>
      </details></li>)}</ol>
      <p>Zusätzlich gehen deine Nachricht, der Gesprächsverlauf, Projektname und Projekt-README (maximal 12 KB) an die lesende Codex CLI. Nichts wird automatisch gespeichert, verbunden oder zur Aufgabe.</p>
    </section> : null}
    {turns.length ? <div className="ideas-turns" aria-label="Gemeinsames Gespräch">{turns.map((turn, index) => <div className={`ideas-turn ${turn.role}`} key={`${index}-${turn.role}`}><strong>{turn.role === 'user' ? 'Du' : 'Codex'}</strong><p>{turn.text}</p></div>)}</div> : null}
    {reply && synthesis ? <section className="ideas-selection-suggestion" aria-label="Unverbindlicher Vorschlag"><strong>Vorschlag · nicht gespeichert</strong>
      <label>Titel<input maxLength={160} value={synthesis.title} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, title: event.target.value }); setSynthesisPreview(null); }} /></label>
      <label>Notizen<textarea rows={4} maxLength={8_000} value={synthesis.body} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, body: event.target.value }); setSynthesisPreview(null); }} /></label>
      <label>Bereich<select value={synthesis.category} disabled={busy} onChange={(event) => { setSynthesis({ ...synthesis, category: event.target.value as IdeaCategory }); setSynthesisPreview(null); }}><option value="idea">Idee</option><option value="backlog">Backlog</option><option value="roadmap">Roadmap</option></select></label>
      <button className="secondary-button" type="button" disabled={busy || dirtySelected || !synthesis.title.trim()} onClick={() => void reviewSynthesis()}>Entwurf prüfen</button>
      {synthesisPreview ? <div className="ideas-synthesis-preview" aria-label="Entwurfsvorschau"><h4>Neue offene Notiz</h4><p><strong>{synthesisPreview.title}</strong></p><p>{synthesisPreview.body || 'Keine weiteren Notizen.'}</p><small>{categoryLabels[synthesisPreview.category]} · aus {synthesisPreview.sourceIdeas.length} gespeicherten Quellen: {synthesisPreview.sourceIdeas.map((source) => source.title).join(', ')}</small><small>Die Ursprünge bleiben offen. Es entsteht keine Karte, Planfreigabe oder Agentensitzung.</small><button className="primary-button" type="button" disabled={busy} onClick={() => void saveSynthesis()}>Als neue Notiz speichern</button></div> : null}
    </section> : null}
    {preview ? <form className="ideas-ask" onSubmit={(event) => void ask(event)}><label>{turns.length ? 'Nachfrage' : 'Frage zu dieser Auswahl'}<textarea rows={3} maxLength={4_000} value={message} disabled={busy || dirtySelected} onChange={(event) => setMessage(event.target.value)} placeholder="Was sollen wir gemeinsam klären?" /></label><button className="secondary-button" type="submit" disabled={busy || dirtySelected || !agentReady || !message.trim()}><Send size={16} aria-hidden="true" />{busy ? 'Bitte warten…' : 'Gemeinsam besprechen'}</button></form> : null}
    {error ? <p role="alert" className="ideas-feedback error">{error}</p> : null}
    <button className="text-button" type="button" disabled={busy} onClick={onClear}>Auswahl leeren</button>
  </div>;
}
