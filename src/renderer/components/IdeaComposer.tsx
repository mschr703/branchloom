import { ChatStamp } from './ChatStamp';
import type { IdeaQuestion } from '../idea-questions';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUp } from 'lucide-react';
import type { ConversationScope } from '../../shared/conversation-agent';
import type { DraftTurn } from '../../shared/task-draft';
import type { AgentPreset } from '../../shared/types';
import { ariaShortcut, sendsMessage } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { IdeaAgentSetup, type AgentOffer } from './IdeaAgentSetup';
import { ideasCopy } from './ideas-language';
import { projectChatText } from './project-chat-language';
import { QuestionStatus } from './QuestionStatus';
import { shownFailure } from '../phrase-book';
import './idea-composer.css';

interface Props {
  agents: AgentPreset[];
  /** Whose choice of an agent counts. Without it the agent of the workflow answers. */
  scope?: ConversationScope;
  value: string; limit: number; placeholder: string; label: string; send: string;
  busy: boolean;
  /** The question may be written, but not sent yet. */
  blocked?: boolean;
  field?: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  /** Previous exchanges are included with the next question. */
  continues?: boolean;
  onOpenAgents?: () => void;
}

/** Selection discussions already track the question with the reviewed selection. */
type Delivery = { onAsk(): unknown; onSend?: never; question?: never }
  | { onAsk?: never; onSend(text: string, current: () => boolean): Promise<string | void>; question: IdeaQuestion };

/** One field, the agent that answers, and the button to send. The first question also stores an agent that was only offered. */
export function IdeaComposer({ agents, scope, value, limit, placeholder, label, send, busy, blocked, field, onChange, onAsk, onSend, question, continues, onOpenAgents }: Props & Delivery) {
  const language = useUiLanguage();
  const t = ideasCopy[language];
  const own = useRef<HTMLTextAreaElement>(null), input = field ?? own;
  const [ready, setReady] = useState(false);
  const [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [profile, setProfile] = useState('');
  const [bound, bindDraft] = useState('');
  const [localHistory, bindHistory] = useState('');
  // A saved answer can outlive the in-memory recipient. Never infer that the
  // current profile was the one that received a previous conversation.
  const historyProfile = question ? question.historyProfile : localHistory;
  useLayoutEffect(() => {
    if (!continues) bindHistory('');
    else if (profile) bindHistory(previous => previous || profile);
    if (profile && value.trim()) bindDraft(previous => previous || profile);
  }, [continues, profile, !!value.trim()]);
  const outgoing = question?.outgoing;
  const answering = !!outgoing && !outgoing.error;
  const changed = !!profile && ((!!value.trim() && !!bound && bound !== profile) ||
    (!!outgoing?.error && outgoing.profile !== profile) ||
    (continues && (!!question || !!historyProfile) && historyProfile !== profile));
  const chat = projectChatText[language];
  const live = useRef(true), inFlight = useRef(false), edited = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const asked = useRef(false);
  const waiting = busy || choosing || answering;
  useEffect(() => {
    if (waiting || !asked.current) return;
    asked.current = false;
    // Nobody gets the focus back who went elsewhere.
    if (document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [waiting]);
  const canSend = !waiting && !blocked && !changed && (!question || !continues || !!profile) && (ready || Boolean(offer));
  const open = canSend && Boolean(value.trim());

  async function ask(retry = false) {
    const text = retry ? outgoing?.text ?? '' : value.trim();
    if (!text || !canSend || (!onSend && inFlight.current) || (retry && outgoing?.profile !== profile)) return;
    const request = question?.begin(text, profile, !ready);
    if (question && !request) return;
    inFlight.current = true;
    asked.current = true; setFailed(false);
    if (onSend) {
      edited.current = retry && (edited.current || value.trim() !== text);
      if (!edited.current) { onChange(''); bindDraft(''); }
      input.current?.focus({ preventScroll: true });
    }
    function fail(error: string) {
      if (request && !request.current()) return;
      request?.finish(error);
      if (!live.current) return;
      if (!onSend) { setFailed(true); return; }
      if (!edited.current) { onChange(text); bindDraft(profile); }
    }
    try {
      if (!ready) {
        setChoosing(true);
        try { await offer!.take(); }
        catch { fail(agentLabels(language)('choiceFailed')); return; }
        finally { setChoosing(false); }
      }
      if (!live.current) { fail(agentLabels(language)('choiceFailed')); return; }
      if (!onSend) { await onAsk(); return; }
      if (!request?.current()) return;
      request.ready();
      const error = await onSend(text, request.current);
      if (error) fail(error);
      else request.finish();
    } catch (reason) { fail(shownFailure(language, reason)); }
    finally { inFlight.current = false; }
  }
  const setup = { agents, popup: true, disabled: waiting, onReadyChange: setReady, onOffer: setOffer, onOpenAgents, onProfile: setProfile };
  return <>
    {outgoing && <div className="idea-turns idea-outgoing" role="log" tabIndex={0} aria-label={label}>
      <div className="idea-question"><ChatStamp role="user" name={t.you} pending /><p dir="auto">{outgoing.text}</p></div>
      <QuestionStatus error={outgoing.error} disabled={!canSend || outgoing.profile !== profile} onRetry={() => void ask(true)} />
    </div>}
    {changed && <div role="alert">{chat.checkRecipient}{' '}
      <button type="button" className="text-button" disabled={waiting} onClick={() => { bindDraft(profile); bindHistory(profile); question?.confirmRecipient(profile); input.current?.focus(); }}>{chat.confirmRecipient}</button>
    </div>}
    <form className="ideas-ask" onSubmit={event => { event.preventDefault(); void ask(); }}>
    <textarea ref={input} rows={1} aria-label={label} maxLength={limit} value={value} disabled={waiting && !answering} placeholder={placeholder}
      onChange={event => {
        edited.current = true;
        if (!event.target.value.trim()) bindDraft('');
        else if (!value.trim()) bindDraft(profile);
        onChange(event.target.value);
      }} onKeyDown={event => {
        if (!sendsMessage(event)) return;
        event.preventDefault();
        if (!event.repeat) event.currentTarget.form?.requestSubmit();
      }} />
    <div className="ideas-ask-tools">
      {scope ? <ConversationAgentSetup {...setup} scope={scope} /> : <IdeaAgentSetup {...setup} />}
      {waiting && !answering && <small role="status">{t.wait}</small>}
      <button type="submit" className="ideas-ask-send" title={send} aria-label={send} aria-keyshortcuts={ariaShortcut('send')} disabled={!open}>
        <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" /></button>
    </div>
    {failed && <p role="alert">{agentLabels(language)('choiceFailed')}</p>}
  </form></>;
}

/** Saved notes record the role, not the name of the profile used for an earlier reply. */
export function IdeaTurns({ turns, label }: { turns: DraftTurn[]; label: string }) {
  const language = useUiLanguage();
  const log = useRef<HTMLDivElement>(null);
  // The answer begins where the person is reading, and a long conversation keeps to its own area.
  useLayoutEffect(() => {
    const last = log.current?.lastElementChild;
    if (last instanceof HTMLElement) log.current!.scrollTop = last.offsetTop;
  }, [turns]);
  return <div className="idea-turns" ref={log} role="log" tabIndex={0} aria-label={label}>{turns.map((turn, index) =>
    <article key={`${index}-${turn.role}`} className={turn.role === 'user' ? 'idea-question' : undefined}>
      <ChatStamp role={turn.role === 'user' ? 'user' : 'agent'} at={turn.sentAt} before={turns[index - 1]?.sentAt}
        name={turn.role === 'user' ? ideasCopy[language].you : agentLabels(language)('agent')} />
      <p dir="auto">{turn.text}</p>
    </article>)}</div>;
}
