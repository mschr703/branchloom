import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ModelAnswerText } from './ModelAnswerText';
import { BRAINSTORM_HISTORY, BRAINSTORM_LIMIT, FEATURE_BODY, FEATURE_TITLE,
  type BrainstormInput, type BrainstormReply, type FeatureRequest } from '../../shared/brainstorm';
import type { DraftTurn } from '../../shared/task-draft';
import './brainstorm.css';

interface FeatureDraft extends FeatureRequest { id: string; savedId?: string }
interface Exchange { question: string; reply: string; features: FeatureDraft[] }
type Scope = Pick<BrainstormInput, 'projectId' | 'team' | 'note'>;
type Save = (feature: FeatureDraft) => Promise<string>;
type State = { rounds: Exchange[]; includeProject: boolean };
const blank = (): State => ({ rounds: [], includeProject: false });
// Per-window drafts only. Changing members, sources or context cannot carry a previous chat into a prompt.
const drafts = new Map<string, State>();
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method .*?Error: /, '');

function transcript(rounds: Exchange[], question: string): DraftTurn[] {
  const turns: DraftTurn[] = [{ role: 'user', text: question }];
  for (const round of rounds.slice(-BRAINSTORM_HISTORY).reverse()) {
    const text = [round.reply, ...round.features.map((feature, i) => (i + 1) + '. ' + feature.title + '\n' + feature.body)].join('\n');
    if (round.question.length + text.length + turns.reduce((size, turn) => size + turn.text.length, 0) > BRAINSTORM_LIMIT) break;
    turns.unshift({ role: 'user', text: round.question }, { role: 'assistant', text });
  }
  return turns;
}

export function useBrainstorm(scope: Scope, setBusy: (busy: boolean) => void, save: Save) {
  const key = JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, scope.note?.id, scope.note?.updatedAt]);
  const [, repaint] = useState(0);
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const current = drafts.get(key) ?? blank();
  // An old response must not repopulate a reset history, restore context consent or clear another draft.
  const generation = useRef(0);
  const pending = useRef(false);
  useLayoutEffect(() => {
    if (pending.current) { pending.current = false; setBusy(false); }
    return () => { generation.current++; };
  }, [key]);
  function invalidate() {
    generation.current++;
    if (pending.current) { pending.current = false; setBusy(false); }
  }
  function update(state: State) {
    drafts.delete(key);
    if (drafts.size >= 24) drafts.delete(drafts.keys().next().value!);
    drafts.set(key, state);
    repaint(value => value + 1);
  }
  function changeFeature(item: FeatureDraft) {
    update({ ...current, rounds: current.rounds.map(round => ({ ...round, features: round.features.map(existing => existing.id === item.id ? item : existing) })) });
  }
  async function ask(question: string) {
    const request = ++generation.current;
    pending.current = true;
    setBusy(true); setFailure(undefined);
    try {
      const result: BrainstormReply = await window.studio.brainstormIdeas({ ...scope, includeProject: current.includeProject,
        turns: transcript(current.rounds, question.trim()) });
      if (request !== generation.current) return false;
      const round = { question: question.trim(), reply: result.reply,
        features: result.features.map(item => ({ ...item, id: crypto.randomUUID() })) };
      update({ ...current, rounds: [...current.rounds, round].slice(-6) });
      return true;
    } catch (reason) { if (request === generation.current) setFailure({ key, message: messageOf(reason) }); return false; }
    finally { if (request === generation.current) { pending.current = false; setBusy(false); } }
  }
  async function accept(item: FeatureDraft) {
    if (item.savedId || !item.title.trim() || !item.body.trim()) return;
    const request = ++generation.current;
    pending.current = true;
    setBusy(true); setFailure(undefined);
    try {
      const savedId = await save(item);
      if (request === generation.current) changeFeature({ ...item, savedId });
    } catch (reason) { if (request === generation.current) setFailure({ key, message: messageOf(reason) }); }
    finally { if (request === generation.current) { pending.current = false; setBusy(false); } }
  }
  return { ...current, ask, accept, changeFeature, team: Boolean(scope.team),
    error: failure?.key === key ? failure.message : '',
    reset: () => { if (window.confirm('Privates Gespräch und ungespeicherte Vorschläge verwerfen?')) { invalidate(); update(blank()); setFailure(undefined); } },
    include: (includeProject: boolean) => {
      if (!includeProject && current.rounds.length &&
        !window.confirm('Damit Projektdaten im Verlauf nicht erneut mitgesendet werden, beginnt ein neues Gespräch. Bisherige Vorschläge verwerfen?')) return;
      invalidate();
      update({ includeProject, rounds: includeProject ? current.rounds : [] });
    } };
}

export function BrainstormConversation({ chat, busy, noteTitle, onOpen, canSave = true }: {
  chat: ReturnType<typeof useBrainstorm>; busy: boolean; noteTitle?: string; onOpen?: (id: string) => void; canSave?: boolean;
}) {
  const log = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string>();
  useEffect(() => {
    const node = log.current;
    if (node) node.scrollTop = node.lastElementChild instanceof HTMLElement ? node.lastElementChild.offsetTop : node.scrollHeight;
  }, [chat.rounds.length, chat.rounds.at(-1)?.question]);
  return <div className="brainstorm">
    {noteTitle && <p className="brainstorm-note">Mit Notiz „{noteTitle}“ · bis 2.000 Zeichen</p>}
    {chat.rounds.length === 0
      ? <p>{chat.team ? 'Besprich deine Ideen privat mit deinem lokalen Agenten.' : 'Frag direkt nach neuen Funktionen. Du kannst auch eine Notiz auswählen oder hierher ziehen.'}</p>
      : <>
        <div ref={log} className="brainstorm-log" role="log" tabIndex={0} aria-label="Privates Ideengespräch">
          {chat.rounds.map((round, index) => <article key={index}>
            <strong>Du</strong><p>{round.question}</p>
            <strong>Codex</strong><p><ModelAnswerText text={round.reply} /></p>
            {round.features.map((feature, number) => <div key={feature.id} className="brainstorm-feature">
              {editing === feature.id && !feature.savedId ? <>
                <label>Titel<input maxLength={FEATURE_TITLE} value={feature.title} disabled={busy}
                  onChange={event => chat.changeFeature({ ...feature, title: event.currentTarget.value })} /></label>
                <label>Wunsch und Abnahme<textarea rows={4} maxLength={FEATURE_BODY} value={feature.body} disabled={busy}
                  onChange={event => chat.changeFeature({ ...feature, body: event.currentTarget.value })} /></label>
                <div><button type="button" className="secondary-button" disabled={busy || !feature.title.trim() || !feature.body.trim()}
                  onClick={() => void chat.accept(feature)}>{chat.team ? 'Im Team-Whiteboard teilen' : 'Als Backlog-Notiz speichern'}</button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(undefined)}>Zurück</button></div>
                <small>{chat.team ? 'Nur Titel und Text werden als gemeinsamer Entwurf sichtbar.' : 'Die Notiz bleibt offen. Eine Karte legst du separat an.'}</small>
              </> : <>
                <h4>{number + 1}. {feature.title}</h4>
                <p>{feature.body}</p>
                {feature.savedId ? <button type="button" className="text-button" disabled={busy || !onOpen}
                  onClick={() => onOpen?.(feature.savedId!)}>{chat.team ? 'Entwurf im Whiteboard öffnen' : 'Gespeicherte Notiz öffnen'}</button>
                  : canSave && <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(feature.id)}>Vorschlag prüfen</button>}
              </>}
            </div>)}
          </article>)}
        </div>
        <button type="button" className="text-button" disabled={busy} onClick={chat.reset}>Gespräch löschen</button>
      </>}
    <label className="brainstorm-context"><input type="checkbox" checked={chat.includeProject} disabled={busy}
      onChange={event => chat.include(event.currentTarget.checked)} />
      {chat.team ? 'Teamprojektname und bis zu 20 Kartentitel mitsenden' : 'Projektname, README-Auszug und bis zu 20 Kartentitel mitsenden'}</label>
    {chat.error && <p role="alert" className="inline-error">{chat.error}</p>}
  </div>;
}

export function BrainstormDisclosure({ team = false }: { team?: boolean }) {
  return <details className="ideas-disclosure">
    <summary>Welche Daten gehen an Codex?</summary>
    <p>Deine Frage, bis zu drei vorherige Runden mit Vorschlägen{team ? '' : ' und die ausdrücklich ausgewählte Notiz'}.
      Mit aktiviertem Projektkontext kommen der Name{team ? '' : ', bis zu 3.000 Zeichen der README'} und bis zu 20 Kartentitel mit jeweils maximal 100 Zeichen hinzu.
      Die letzten sechs Runden bleiben in diesem Fenster. Nur bestätigte Vorschläge werden übernommen.</p>
  </details>;
}
