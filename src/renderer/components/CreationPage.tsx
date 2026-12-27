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
  const { workspaceId, projectId } = access;
  const { value, error, refresh } = useTeamConversationAccess(access, async () => {
    const { member, projects } = await window.studio.teamWorkspace(workspaceId);
    if (!projects.some(project => project.id === projectId)) throw Error('Project unavailable');
    return { memberId: member.id };
  });
  if (!value) return error ? <button className="text-button" type="button" onClick={refresh}>{guideLabels(language)('access')}</button>
    : <div aria-busy="true" />;
  return <CreationStudio scope={{ projectId, team: { workspaceId, expectedMemberId: value.memberId } }}
    onOpenCard={onOpenCard} onOpenAgents={onOpenAgents} />;
}
