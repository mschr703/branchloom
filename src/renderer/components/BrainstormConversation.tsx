import { ChatStamp, useOwnChatPortrait } from './ChatStamp';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { ideasCopy } from './ideas-language';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Trash2, X } from 'lucide-react';
import { ModelAnswerText } from './ModelAnswerText';
import { IdeaTaskPlan, taskPlanningAvailable } from './IdeaTaskPlan';
import { ConversationPlanButton } from './ConversationPlan';
import { taskText } from './idea-task-language';
import { BRAINSTORM_HISTORY, BRAINSTORM_LIMIT, FEATURE_BODY, FEATURE_TITLE,
  type BrainstormInput, type BrainstormReply, type FeatureRequest } from '../../shared/brainstorm';
import type { DraftTurn } from '../../shared/task-draft';
import './brainstorm.css';

interface FeatureDraft extends FeatureRequest { id: string; savedId?: string }
interface Exchange { question: string; reply: string; askedAt: string; repliedAt: string; features: FeatureDraft[] }
type Scope = Pick<BrainstormInput, 'projectId' | 'team' | 'note'>;
type Save = (feature: FeatureDraft) => Promise<string>;
type State = { rounds: Exchange[]; includeProject: boolean };
const blank = (): State => ({ rounds: [], includeProject: false });
// Per-window drafts only. Changing members, sources or context cannot carry a previous chat into a prompt.
const drafts = new Map<string, State>();
const keyOf = (scope: Scope) => JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, scope.note?.id, scope.note?.updatedAt]);
export const hasNoteTalk = (projectId: string, note: NonNullable<Scope['note']>) => Boolean(drafts.get(keyOf({ projectId, note }))?.rounds.length);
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
  const language = useUiLanguage(), t = ideasCopy[language];
  const key = keyOf(scope);
  const [, repaint] = useState(0);
  const [approved, include] = useState<string>();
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
    if (pending.current) return;
    const request = ++generation.current;
    pending.current = true;
    setBusy(true); setFailure(undefined);
    try {
      const askedAt = new Date().toISOString();
      const result: BrainstormReply = await window.studio.brainstormIdeas({ ...scope, includeProject: current.includeProject,
        turns: transcript(current.rounds, question.trim()) });
      if (request !== generation.current) return;
      const round = { question: question.trim(), reply: result.reply, askedAt, repliedAt: new Date().toISOString(),
        features: result.features.map(item => ({ ...item, id: crypto.randomUUID() })) };
      update({ ...current, rounds: [...current.rounds, round].slice(-6) });
    } catch (reason) { if (request === generation.current) return shownFailure(language, messageOf(reason)); }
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
  const discussion = current.rounds.flatMap(round => [round.question, round.reply,
    ...round.features.map(feature => feature.title + '\n' + feature.body)]).join('\n\n');
  return { ...current, ask, accept, changeFeature, handoff: { approved, include, discussion }, team: Boolean(scope.team), room: key, conversation: key + ':' + current.includeProject,
    scope: { projectId: scope.projectId, team: scope.team }, noteId: scope.note?.id,
    error: failure?.key === key ? failure.message : '',
    reset: () => { if (window.confirm(t.discardChat)) { invalidate(); update(blank()); setFailure(undefined); } },
    include: (includeProject: boolean) => {
      if (!includeProject && current.rounds.length &&
        !window.confirm(t.reset)) return;
      invalidate();
      update({ includeProject, rounds: includeProject ? current.rounds : [] });
    } };
}

export function BrainstormConversation({ chat, busy, chosen, planBlocked, saveForPlan, noteTitle, onOpen, canSave = true, canPlan = !chat.team, onOpenCard, onPlanApplied, onPropose, onForgetNote, hasQuestion, children }: {
  chat: ReturnType<typeof useBrainstorm>; busy: boolean; noteTitle?: string; onOpen?: (id: string) => void; canSave?: boolean;
  canPlan?: boolean; chosen?: string[]; planBlocked?: boolean; saveForPlan?: () => Promise<string | undefined>;
  onOpenCard?: (id: string) => unknown;
  onPlanApplied?: () => unknown;
  onPropose?: (draft: FeatureRequest & { savedId: string }) => void;
  onForgetNote?: () => void;
  hasQuestion?: boolean;
  /** The field for the next question. */
  children?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = ideasCopy[language];
  const role = taskText(language);
  const log = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string>();
  const goal = chat.handoff.discussion;
  const planning = canPlan && taskPlanningAvailable();
  const { team, projectId } = chat.scope;
  const portrait = useOwnChatPortrait(!!team && !!chat.rounds.length, team?.workspaceId ?? '', projectId, team?.expectedMemberId ?? '');
  useEffect(() => {
    const node = log.current;
    if (node) node.scrollTop = node.lastElementChild instanceof HTMLElement ? node.lastElementChild.offsetTop : node.scrollHeight;
  }, [chat.rounds.length, chat.rounds.at(-1)?.question]);
  return <div className="brainstorm">
    {noteTitle && <p className="brainstorm-note"><span>{t.withNote.replace('{title}', () => noteTitle)}</span>
      {onForgetNote && <button type="button" className="icon-button" disabled={busy} title={t.clear} aria-label={t.clear} onClick={onForgetNote}><X size={15} aria-hidden="true" /></button>}</p>}
    {planning && <IdeaTaskPlan scope={chat.scope} inRoom chosen={chosen ?? (chat.noteId ? [chat.noteId] : undefined)}
      saveForPlan={saveForPlan} hasQuestion={hasQuestion} disabled={busy || planBlocked || hasQuestion} handoff={chat.handoff} onOpenCard={onOpenCard} onApplied={onPlanApplied} />}
    {!planning && <h3 className="idea-agent-title">{t.explore} · {role('brainstorm')}</h3>}
    {chat.rounds.length > 0 && <>
        <div ref={log} className="idea-turns brainstorm-log" role="log" tabIndex={0} aria-label={t.private}>
          {chat.rounds.map((round, index) => <article key={index}>
            <div className="idea-question">
              <ChatStamp role="user" name={t.you} picture={portrait} at={round.askedAt} before={chat.rounds[index - 1]?.repliedAt} />
              <p>{round.question}</p></div>
            <div><ChatStamp role="agent" name={role('brainstorm')} at={round.repliedAt} before={round.askedAt} />
              <p><ModelAnswerText text={round.reply} /></p></div>
            {round.features.map((feature, number) => <div key={feature.id} className="brainstorm-feature">
              {editing === feature.id && !feature.savedId ? <>
                <label>{t.title}<input maxLength={FEATURE_TITLE} value={feature.title} disabled={busy}
                  onChange={event => chat.changeFeature({ ...feature, title: event.currentTarget.value })} /></label>
                <label>{t.criteria}<textarea rows={4} maxLength={FEATURE_BODY} value={feature.body} disabled={busy}
                  onChange={event => chat.changeFeature({ ...feature, body: event.currentTarget.value })} /></label>
                <div><button type="button" className="secondary-button" disabled={busy || !feature.title.trim() || !feature.body.trim()}
                  onClick={() => void chat.accept(feature)}>{chat.team ? t.share : t.saveBacklog}</button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(undefined)}>{t.back}</button></div>
                <small>{chat.team ? t.shareHint : t.saveHint}</small>
              </> : <>
                <h4>{number + 1}. {feature.title}</h4>
                <p>{feature.body}</p>
                {feature.savedId ? <button type="button" className="text-button" disabled={busy || !onOpen}
                  onClick={() => onOpen?.(feature.savedId!)}>{chat.team ? t.openDraft : t.openSaved}</button>
                  : canSave && <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(feature.id)}>{t.review}</button>}
                {feature.savedId && onPropose && <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => onPropose({ title: feature.title.trim(), body: feature.body.trim(), savedId: feature.savedId! })}>{t.requestReview}</button>}
              </>}
            </div>)}
          </article>)}
        </div>
        <div className="brainstorm-actions">
          {canPlan && <ConversationPlanButton scope={chat.scope} goal={goal} disabled={busy} templateLabel={role('workflow')} />}
          <button type="button" className="icon-button" title={t.deleteChat} aria-label={t.deleteChat} disabled={busy} onClick={chat.reset}><Trash2 size={16} aria-hidden="true" /></button>
        </div>
      </>}
    {chat.error && <p role="alert" className="inline-error">{shownFailure(language, chat.error)}</p>}
    <FreeTalk key={chat.room} optional={planning} hasQuestion={hasQuestion}>
      {!chat.rounds.length && !chat.team && !noteTitle && <p className="ideas-muted">{t.localHint}</p>}
      {children}
      <div className="brainstorm-foot">
        <label className="brainstorm-context"><input type="checkbox" checked={chat.includeProject} disabled={busy}
          onChange={event => chat.include(event.currentTarget.checked)} />{t.localContext}</label>
        <BrainstormDisclosure team={chat.team} />
      </div>
    </FreeTalk>
  </div>;
}

function FreeTalk({ optional, hasQuestion, children }: { optional: boolean; hasQuestion?: boolean; children: ReactNode }) {
  const id = useId(), t = taskText(useUiLanguage());
  // Mount on request, then retain the recipient binding, unsent input and retry state while folded.
  const [expanded, setExpanded] = useState<boolean | undefined>(hasQuestion ? true : undefined);
  const open = !optional || !!expanded;
  return <>
    {optional && <button className="text-button brainstorm-toggle" type="button" aria-expanded={open} aria-controls={id}
      onClick={() => setExpanded(!open)}>
      {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}{t('freeTalk')}
    </button>}
    <div id={id} className="brainstorm-compose" hidden={!open}>
      {(!optional || expanded !== undefined) && children}
    </div>
  </>;
}

export function BrainstormDisclosure({ team = false }: { team?: boolean }) {
  const t = ideasCopy[useUiLanguage()];
  return <details className="ideas-disclosure">
    <summary>{t.disclosure}</summary>
    <p>{t.questionData}{team ? '' : t.selectedData}{t.contextData}{team ? '' : t.readmeData}{t.retained}</p>
  </details>;
}
