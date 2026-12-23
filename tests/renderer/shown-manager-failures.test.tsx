// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { TeamManagerDecisionOverview } from '../../src/renderer/components/TeamManagerDecisionOverview';
import { TeamManagerReplyItem } from '../../src/renderer/components/TeamManagerReplyItem';
import { TeamManagerSettingsPanel } from '../../src/renderer/components/TeamManagerSettingsPanel';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import { clearShown, press, show } from './shown-language';

afterEach(clearShown);
const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const report = 'Coordinator response is too large.';
/** This is how a refusal of the main process arrives in the window. */
const refuses = () => vi.fn(async () => { throw new Error(`Error invoking remote method 'studio:call': Error: ${report}`); });
const reply = { id: 'reply', question: 'Beete?', body: 'Drei.', agentName: 'Codex', createdAt: '2026-12-23T08:00:00.000Z', topicCardId: null,
  citedMessageIds: ['older-message'], citedCards: [], restricted: false } as unknown as TeamManagerReply;

const views: [name: string, studio: () => object, view: () => ReactNode, press?: string][] = [
  ['the settings of the manager', () => ({ teamManagerSettings: refuses() }), () => <TeamManagerSettingsPanel workspaceId="team" expectedMemberId="mia" isOwner={false} />],
  ['the open decisions', () => ({ teamWorkspace: refuses(), pendingCardPlanningDecisions: refuses(), pendingTeamPlanRequests: refuses(), pendingTeamPlanBundles: refuses() }),
    () => <TeamManagerDecisionOverview workspaceId="team" projectId="project" onOpenNode={() => {}} onOpenCard={() => true} />],
  ['an older source', () => ({}), () => <TeamManagerReplyItem reply={reply} visibleMessageIds={new Set()} onOpenSource={() => {}} onLoadSource={refuses()} />,
    '.team-manager-reply button'],
  ['the team discussion', () => ({ teamProjectLink: async () => ({ workspaceId: 'team', projectId: 'project' }), hostedTeamProject: async () => null, teamWorkspace: refuses(), teamBoard: refuses() }),
    () => <TeamProjectChatPane projectId="project" remoteWorkspaceId="team" expectedMemberId="mia" active />],
];

describe.each(views)('%s', (_name, studio, view, selector) => {
  it.each(languages)('says in %s why it failed', async language => {
    const host = await show(language, studio(), view());
    if (selector) await press(host, selector);
    const alerts = [...host.querySelectorAll('[role=alert]')].map(element => element.textContent).join('\n');
    expect(alerts).toContain(shownFailure(language, report));
    expect(alerts).not.toContain('Coordinator');
    expect(alerts).not.toContain('Error invoking');
  });
});
