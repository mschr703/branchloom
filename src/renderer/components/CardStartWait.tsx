import { useLayoutEffect, useRef } from 'react';
import { Hourglass } from 'lucide-react';
import type { CardAgent } from '../../shared/card-agent-choice';
import type { WaitingStart } from '../../shared/start-package';
import type { AgentPreset } from '../../shared/types';
import { AgentSetupLine } from './AgentSetup';
import './card-start-preview.css';

/** The person asked for the start, and every place is taken. Shows what will start, also when the card was closed meanwhile. */
export function CardStartWait({ start, agent, base, text, onEnd }: {
  start: WaitingStart; agent: AgentPreset | undefined; base: CardAgent | null;
  text: Record<'startWaits' | 'startWaitsHint' | 'endWait' | 'prompt', string>; onEnd: () => void;
}) {
  const end = useRef<HTMLButtonElement>(null), inherited = base?.agentId === agent?.id ? base : null;
  // The start button is hidden now, and later this one is gone. The keyboard stays in the card both times.
  useLayoutEffect(() => {
    const button = end.current!, card = button.closest<HTMLElement>('[role="dialog"]'), focused = document.activeElement;
    if (focused === document.body || focused?.closest('[hidden]')) button.focus({ preventScroll: true });
    return () => { if (document.activeElement === button) card?.focus({ preventScroll: true }); };
  }, []);
  return <div className="card-start-wait">
    <p role="status"><Hourglass size={16} aria-hidden="true" /> {text.startWaits}</p>
    <button ref={end} type="button" className="text-button" onClick={onEnd}>{text.endWait}</button>
    <p className="field-help">{text.startWaitsHint}</p>
    {agent && <AgentSetupLine name={agent.name} kind={agent.kind} role={agent.role}
      {...(agent.kind === 'custom' ? {} : { model: start.model || inherited?.model || agent.model || null, effort: start.effort || inherited?.effort || null })} />}
    {start.prompt && <section aria-label={text.prompt}>{start.prompt}</section>}
  </div>;
}
