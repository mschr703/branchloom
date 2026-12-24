import { useEffect, useId, useState, type ReactNode } from 'react';
import { Bot, LockKeyhole, MessagesSquare, Send } from 'lucide-react';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { managerPostsNewestFirst } from '../team-mentions';
import { useUiLanguage } from '../ui-language';
import { levelName, type AgentSetupValues } from './AgentSetup';
import { AgentProviderMark, withProgram } from './AgentIdentity';
import { managerExamples, privateChatText } from './cloud-private-chat-language';
import { managerCardText } from './team-manager-card-language';
import { reportedTime } from './TeamPeopleActivity';
import './team-manager-card.css';

/** Opens the private conversation. With `send` the question goes out right away. False: the person kept another text. */
export type AskManager = (question: string, cardId: string | null, send?: boolean) => boolean | void;

const maxQuestion = 1200;

/** The shortest way to an answer: write, press Enter, read it in the private chat. */
export function ManagerAsk({ onAsk, disabled, hint }: { onAsk: AskManager; disabled?: boolean; hint: string }) {
  const phrase = privateChatText.useText(), t = managerCardText.useText();
  const [question, setQuestion] = useState('');
  const note = useId();
  const ask = (text: string) => { if (!disabled && text && onAsk(text, null, true) !== false) setQuestion(''); };
  return <div className="manager-ask">
    <form onSubmit={event => { event.preventDefault(); ask(question.trim()); }}>
      <input value={question} maxLength={maxQuestion} disabled={disabled} aria-label={t('Frag den Manager zu diesem Projekt')} aria-describedby={note}
        placeholder={t('Frag den Manager zu diesem Projekt')} autoComplete="off" onChange={event => setQuestion(event.currentTarget.value)} />
      <button type="submit" className="primary-button" disabled={disabled || !question.trim()}><Send size={15} aria-hidden />{phrase('Fragen')}</button>
    </form>
    <div role="group" aria-label={phrase('Beispielfragen')}>{managerExamples.map(example =>
      <button key={example} type="button" className="secondary-button" disabled={disabled} onClick={() => ask(phrase(example))}>{phrase(example)}</button>)}</div>
    <small id={note}><LockKeyhole size={13} aria-hidden />{hint}</small>
  </div>;
}

/** Name, program, model and level of the agent. Without a chosen model the program takes its own standard. */
export function ManagerIdentity({ name, kind, model, effort }: AgentSetupValues) {
  const language = useUiLanguage();
  return <span className="manager-identity"><AgentProviderMark kind={kind} />
    <strong><bdi>{kind ? withProgram(name, kind, language) : name}</bdi></strong>
    <span>{[model ?? managerCardText.text(language, 'Standardmodell'), effort && levelName(effort, language)].filter(Boolean).join(' · ')}</span></span>;
}

/** Who answers for the team and where that runs. Only what this device knows or a sent answer proves. */
export function ManagerCardHead({ identity, place, children }: { identity?: ReactNode; place: ReactNode; children?: ReactNode }) {
  return <header className="manager-card-head">
    <span className="manager-card-mark" aria-hidden="true"><Bot size={20} /></span>
    <div><h3>{managerCardText.text(useUiLanguage(), 'Team-Manager')}</h3>
      <p>{identity}{place && <span className="manager-card-place">{place}</span>}</p></div>
    {children && <div className="manager-card-actions">{children}</div>}
  </header>;
}

/** For members whose team manager runs on the device of the owner. The service names neither agent nor model yet. */
export function MemberManagerCard({ scope, host, hosts = [], onAsk, onAskInTeam, children }: {
  scope: DeviceManagerScope; /** Name of the owner. */ host?: string; /** Who may let the team manager answer. */ hosts?: string[];
  onAsk?: AskManager; onAskInTeam?: () => void; children?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = managerCardText.useText();
  const [posts, setPosts] = useState<ReturnType<typeof managerPostsNewestFirst>>([]);
  // Anybody can type such a line. Only one of these people can have used the team manager.
  const last = posts.find(post => hosts.includes(post.authorId));
  const { workspaceId, projectId, memberId } = scope;
  useEffect(() => {
    let current = true;
    setPosts([]);
    if (typeof window.studio.teamDiscussionPage !== 'function') return;
    // The chat already shows these lines to everybody in the project.
    void window.studio.teamDiscussionPage({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null })
      .then(page => { if (current) setPosts(managerPostsNewestFirst(page.messages)); }).catch(() => undefined);
    return () => { current = false; };
  }, [workspaceId, projectId, memberId]);
  return <section className="team-manager-card" aria-label={t('Team-Manager')}>
    <ManagerCardHead identity={last && <strong><bdi>{last.agent}</bdi></strong>}
      place={<>{host ? t('läuft bei {0}', host) : t('läuft auf dem Gerät des Owners')}
        {last && <> · {t.rich('zuletzt geantwortet {0}', reportedTime(last.at, language))}</>}</>}>{children}</ManagerCardHead>
    {!last && <p className="manager-card-note">{t('Welcher Agent antwortet, steht an jeder Antwort.')}</p>}
    {onAsk && <ManagerAsk onAsk={onAsk} hint={t('Nur du siehst Frage und Antwort. Dein eigener Agent auf diesem Gerät antwortet.')} />}
    {onAskInTeam && <div className="manager-card-team">
      <p>{onAsk && <><strong>{t('Soll das Team mitlesen?')}</strong> </>}{host ? t('Dort liest {0} die Antwort, bevor sie ans Team geht.', host)
        : t('Dort liest der Owner die Antwort, bevor sie ans Team geht.')}</p>
      <button type="button" className="secondary-button" onClick={onAskInTeam}><MessagesSquare size={15} aria-hidden />{t('Im Teamchat fragen')}</button>
    </div>}
  </section>;
}
