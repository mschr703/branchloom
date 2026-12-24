import { MessageCircle } from 'lucide-react';
import { languageText, type LanguagePreference } from '../language';
import { feedCopy } from './agent-feed-copy';
import { projectChatText } from './project-chat-language';

export const shortCount = (count: number) => count > 99 ? '99+' : String(count);

/** One number at a time. A message from a person comes before the reports of agents. */
export function ProjectChatLauncher({ language, team, reports, expanded, disabled, onClick }: {
  language: LanguagePreference; /** New messages of other members. */ team: number; /** New agent reports. */ reports: number;
  expanded: boolean; disabled: boolean; onClick: () => void;
}) {
  const name = languageText(language, 'projectConversation');
  const news = [team > 0 && projectChatText[language].newTeamMessages + ' · ' + team, reports > 0 && feedCopy(language)('new') + ' · ' + reports];
  return <button className="icon-button project-chat-launcher" type="button" aria-haspopup="dialog" title={name} aria-label={name}
    aria-description={news.filter(Boolean).join(', ') || undefined} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
    <MessageCircle size={17} aria-hidden="true" />
    {team > 0 ? <span key={team} className="chat-unread" aria-hidden="true">{shortCount(team)}</span>
      : reports > 0 && <span className="agent-unread" aria-hidden="true">{shortCount(reports)}</span>}</button>;
}
