import { ArrowLeftRight } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { agentQuestionLabel } from './agent-question-language';
import './agent-exchange.css';

/** Render inside the original authorised view only. Never copy a private answer into board state. */
export function SpecialistExchange({ requester, assignment, reply }: {
  requester: string; assignment?: string; reply: { observation: string; question: string };
}) {
  const label = agentQuestionLabel(useUiLanguage());
  return <details className="specialist-exchange" open>
    <summary><ArrowLeftRight size={15} aria-hidden />{requester} · {label('received')}</summary>
    {assignment && <p lang="de" dir="auto">{assignment}</p>}
    <p lang="de" dir="auto">{reply.observation}</p>
    <strong lang="de" dir="auto">{reply.question}</strong>
    <small>{label('noProof')}</small>
  </details>;
}
