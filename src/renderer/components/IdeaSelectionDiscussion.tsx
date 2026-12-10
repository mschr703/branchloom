import { useState } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import type { IdeaCategory, IdeaReply, IdeaSelectionPreview } from '../../shared/ideas';
import type { DraftTurn } from '../../shared/task-draft';

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const categoryLabels: Record<IdeaCategory, string> = { idea: 'Idee', backlog: 'Backlog', roadmap: 'Roadmap' };

interface Props {
  projectId: string;
  ideaIds: string[];
  dirtySelected: boolean;
  onClear: () => void;
}

export function IdeaSelectionDiscussion({ projectId, ideaIds, dirtySelected, onClear }: Props) {
  const [preview, setPreview] = useState<IdeaSelectionPreview | null>(null);
  const [turns, setTurns] = useState<DraftTurn[]>([]);
  const [reply, setReply] = useState<IdeaReply | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function review() {
    if (busy || dirtySelected) return;
    setBusy(true); setError(''); setPreview(null); setTurns([]); setReply(null);
    try { setPreview(await window.studio.previewIdeaSelection({ projectId, ideaIds })); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || dirtySelected || !preview || !message.trim()) return;
    const next: DraftTurn[] = [...turns.slice(-10), { role: 'user', text: message.trim() }];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.shift();
    setBusy(true); setError(''); setReply(null);
    try {
      const answer = await window.studio.discussIdeaSelection({ projectId, ideaIds,
        previewToken: preview.previewToken, turns: next });
      setTurns([...next, { role: 'assistant', text: answer.reply }]);
      setReply(answer); setMessage('');
    } catch (reason) {
      const detail = messageOf(reason);
      if (detail.includes('seit der Vorschau') || detail.includes('fehlende oder bereits übernommene')) setPreview(null);
      setError(detail);
    } finally { setBusy(false); }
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
    {reply && (reply.suggestedTitle || reply.suggestedBody) ? <section className="ideas-selection-suggestion" aria-label="Unverbindlicher Vorschlag"><strong>Vorschlag · nicht gespeichert</strong>{reply.suggestedTitle ? <p>{reply.suggestedTitle}</p> : null}{reply.suggestedBody ? <p>{reply.suggestedBody}</p> : null}</section> : null}
    {preview ? <form className="ideas-ask" onSubmit={(event) => void ask(event)}><label>{turns.length ? 'Nachfrage' : 'Frage zu dieser Auswahl'}<textarea rows={3} maxLength={4_000} value={message} disabled={busy || dirtySelected} onChange={(event) => setMessage(event.target.value)} placeholder="Was sollen wir gemeinsam klären?" /></label><button className="secondary-button" type="submit" disabled={busy || dirtySelected || !message.trim()}><Send size={16} aria-hidden="true" />{busy ? 'Bitte warten…' : 'Gemeinsam besprechen'}</button></form> : null}
    {error ? <p role="alert" className="ideas-feedback error">{error}</p> : null}
    <button className="text-button" type="button" disabled={busy} onClick={onClear}>Auswahl leeren</button>
  </div>;
}
