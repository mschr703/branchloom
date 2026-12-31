import type { Card } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { viewName } from '../project-views';
import { CreationStudio } from './CreationStudio';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import { guideLabels } from './design-guide-language';

type Source = { local: { projectId: string; host?: string; cards: readonly Card[] } } | { team: ConversationAccessProps };
interface Props { source: Source; language: LanguagePreference; onOpenCard: (id: string) => void; onOpenAgents: () => void }

/** One surface for every distribution. Only the identity and the source of card choices differ. */
export function CreationPage({ source, language, ...actions }: Props) {
  return <section className="standard-page">
    <div className="view-header"><h2>{viewName('create', language)}</h2></div>
    {'local' in source ? <CreationStudio scope={{ projectId: source.local.projectId }} host={source.local.host}
      cards={source.local.cards} {...actions} /> : <MemberStudio {...source.team} {...actions} language={language} />}
  </section>;
}

function MemberStudio({ onOpenCard, onOpenAgents, language, ...access }: ConversationAccessProps & Omit<Props, 'source'>) {
  const { workspaceId, projectId, expectedMemberId } = access;
  const { value, kept, error, interrupted, refresh } = useTeamConversationAccess(access, async () => {
    const { member, projects } = await window.studio.teamWorkspace(workspaceId);
    if (!projects.some(project => project.id === projectId)) throw Error('Project unavailable');
    return { memberId: member.id };
  });
  // A silent team server refused nothing. What somebody is writing stays, and so does the way to files of their own.
  const memberId = (value ?? kept)?.memberId ?? (interrupted ? expectedMemberId : undefined);
  return <>
    {!value && (error ? <button className="text-button" type="button" onClick={refresh}>{guideLabels(language)('access')}</button>
      : <div aria-busy="true" />)}
    {memberId && <CreationStudio scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} offline={!value}
      onOpenCard={onOpenCard} onOpenAgents={onOpenAgents} />}
  </>;
}
