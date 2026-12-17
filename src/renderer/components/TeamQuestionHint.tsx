import type { LanguagePreference } from '../language';
import { boardLabels, boardCount } from '../board-language';
import { MessagesSquare } from 'lucide-react';
import type { TeamCoordinationLink } from '../../shared/team-coordination';
import './team-question-hint.css';

/** One question is visible on each participating card. Only another card's run may answer it. */
export function TeamQuestionHint({ cardId, link, english = false, language = english ? 'en' : 'de' }: {
  cardId: string; link?: TeamCoordinationLink; english?: boolean; language?: LanguagePreference;
}) {
  if (!link?.openQuestions) return null;
  const t = boardLabels(language);
  const count = boardCount(language, 'questions', link.openQuestions);
  let role = t('memory');
  if (link.askedHere !== undefined) {
    const peers = link.openQuestions - link.askedHere;
    if (!peers) role = t('awaitReply');
    else if (!link.askedHere) role = t('canReply');
    else role = t('replyCount', link.askedHere, peers);
  }
  return <span className="team-question-hint" id={`team-question-${cardId}`}>
    <MessagesSquare size={14} aria-hidden="true" />
    <span>{count} · {role}</span>
  </span>;
}
