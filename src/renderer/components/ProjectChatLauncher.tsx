import { MessageCircle } from 'lucide-react';
import { languageText, type LanguagePreference } from '../language';
import { feedCopy } from './agent-feed-copy';
import { projectChatText } from './project-chat-language';
import { teamMentionText } from './team-mentions-language';

export const shortCount = (count: number) => count > 99 ? '99+' : String(count);
/** Like the number on a team chat. The sign says that one of the messages is meant for this person. */
export const chatCount = (count: number, mentions = 0) => mentions > 1 ? '@' + shortCount(mentions) : mentions ? '@' : shortCount(count);

/** One number at a time. A message from a person comes before the reports of agents. */
export function ProjectChatLauncher({ language, team, mentions = 0, reports, expanded, disabled, onClick }: {
  language: LanguagePreference; /** New messages of other members. */ team: number; /** How many of them are meant for this person. */ mentions?: number; /** New agent reports. */ reports: number;
  expanded: boolean; disabled: boolean; onClick: () => void;
}) {
  const name = languageText(language, 'projectConversation');
  const news = [mentions > 0 && teamMentionText.text(language, 'Du wurdest erwähnt'), team > 0 && projectChatText[language].newTeamMessages + ' · ' + team, reports > 0 && feedCopy(language)('new') + ' · ' + reports];
  return <button className="icon-button project-chat-launcher" type="button" aria-haspopup="dialog" title={name} aria-label={name}
    aria-description={news.filter(Boolean).join(', ') || undefined} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
    <MessageCircle size={17} aria-hidden="true" />
    {team > 0 ? <span key={team} className="chat-unread" aria-hidden="true">{chatCount(team, mentions)}</span>
      : reports > 0 && <span className="agent-unread" aria-hidden="true">{shortCount(reports)}</span>}</button>;
}
