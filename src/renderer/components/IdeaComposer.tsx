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
  onAsk(): unknown;
  onOpenAgents?: () => void;
}

/** One field, the agent that answers, and the button to send. The first question also stores an agent that was only offered. */
export function IdeaComposer({ agents, scope, value, limit, placeholder, label, send, busy, blocked, field, onChange, onAsk, onOpenAgents }: Props) {
  const language = useUiLanguage();
  const t = ideasCopy[language];
  const own = useRef<HTMLTextAreaElement>(null), input = field ?? own;
  const [ready, setReady] = useState(false);
  const [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const asked = useRef(false);
  const waiting = busy || choosing;
  useEffect(() => {
    if (waiting || !asked.current) return;
    asked.current = false;
    // The field was locked while the agent answered. Nobody gets the focus back who went elsewhere.
    if (document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [waiting]);
  const open = !waiting && !blocked && Boolean(value.trim()) && (ready || Boolean(offer));

  async function ask() {
    if (!open) return;
    asked.current = true; setFailed(false);
    if (!ready) {
      setChoosing(true);
      try { await offer!.take(); }
      catch { setFailed(true); return; }
      finally { setChoosing(false); }
    }
    await onAsk();
  }
  const setup = { agents, popup: true, disabled: waiting, onReadyChange: setReady, onOffer: setOffer, onOpenAgents };
  return <form className="ideas-ask" onSubmit={event => { event.preventDefault(); void ask(); }}>
    <textarea ref={input} rows={1} aria-label={label} maxLength={limit} value={value} disabled={waiting} placeholder={placeholder}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (!sendsMessage(event)) return;
        event.preventDefault();
        if (!event.repeat) event.currentTarget.form?.requestSubmit();
      }} />
    <div className="ideas-ask-tools">
      {scope ? <ConversationAgentSetup {...setup} scope={scope} /> : <IdeaAgentSetup {...setup} />}
      {waiting && <small role="status">{t.wait}</small>}
      <button type="submit" className="ideas-ask-send" title={send} aria-label={send} aria-keyshortcuts={ariaShortcut('send')} disabled={!open}>
        <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" /></button>
    </div>
    {failed && <p role="alert">{agentLabels(language)('choiceFailed')}</p>}
  </form>;
}

/** What was said so far about saved notes. The names are only read aloud, the side of the text shows who spoke. */
export function IdeaTurns({ turns, label }: { turns: DraftTurn[]; label: string }) {
  const language = useUiLanguage();
  const log = useRef<HTMLDivElement>(null);
  // The answer begins where the person is reading, and a long conversation keeps to its own area.
  useLayoutEffect(() => {
    const last = log.current?.lastElementChild;
    if (last instanceof HTMLElement) log.current!.scrollTop = last.offsetTop;
  }, [turns]);
  return <div className="idea-turns" ref={log} role="log" tabIndex={0} aria-label={label}>{turns.map((turn, index) =>
    <p key={`${index}-${turn.role}`} className={turn.role === 'user' ? 'idea-question' : undefined}>
      <strong className="sr-only">{turn.role === 'user' ? ideasCopy[language].you : agentLabels(language)('agent')}: </strong>{turn.text}</p>)}</div>;
}
