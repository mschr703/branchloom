import { MessageCircle } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { useTeamNews } from '../team-news';
import { shortCount } from './ProjectChatLauncher';
import { projectChatText } from './project-chat-language';

export const cardNewsId = (cardId: string) => 'team-card-news-' + cardId;

/** Says on a card that others wrote about it. It goes away as soon as the messages were read. */
export function CardTalkNews({ cardId, language }: { cardId: string; language: LanguagePreference }) {
  const count = useTeamNews()[cardId];
  if (!count) return null;
  const label = projectChatText[language].newTeamMessages + ' · ' + count;
  return <span className="chat-unread card-talk-news" id={cardNewsId(cardId)} role="img" aria-label={label} title={label}>
    <MessageCircle size={12} aria-hidden="true" />{shortCount(count)}</span>;
}
