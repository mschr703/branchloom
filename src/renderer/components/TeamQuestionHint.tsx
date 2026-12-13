import { MessagesSquare } from 'lucide-react';
import type { TeamCoordinationLink } from '../../shared/team-coordination';
import './team-question-hint.css';

/** One question is visible on each participating card. Only another card's run may answer it. */
export function TeamQuestionHint({ cardId, link, english = false }: {
  cardId: string; link?: TeamCoordinationLink; english?: boolean;
}) {
  if (!link?.openQuestions) return null;
  const count = english ? `${link.openQuestions} open ${link.openQuestions === 1 ? 'question' : 'questions'}`
    : `${link.openQuestions} ${link.openQuestions === 1 ? 'offene Frage' : 'offene Fragen'}`;
  const role = link.askedHere === undefined ? 'Team-Memory' : link.askedHere === link.openQuestions
    ? (english ? 'Awaiting reply' : 'Antwort ausstehend')
    : (english ? 'Can reply' : 'Antwort möglich');
  return <span className="team-question-hint" id={`team-question-${cardId}`}>
    <MessagesSquare size={14} aria-hidden="true" />
    <span>{count} · {role}</span>
  </span>;
}
