// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { TeamMemberColorControl, TeamMemberOverview, TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';
import { clearShown, press, show } from './shown-language';

afterEach(clearShown);
const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const report = 'Coordinator response is too large.';
/** This is how a refusal of the main process arrives in the window. */
const wrapped = `Error invoking remote method 'studio:call': Error: ${report}`;
const refuses = () => vi.fn(async () => { throw new Error(wrapped); });
const team = { workspaceId: 'team', projectId: 'project' };
const mia = { id: 'mia', displayName: 'Mia', colorKey: 'stone', colorRevision: 1 } as const;

const views: [name: string, studio: () => object, view: () => ReactNode, press?: string][] = [
  ['joining a team', () => ({ pendingTeamJoin: refuses(), ownedTeamWorkspaces: async () => [], hostedTeamProject: async () => null }),
    () => <TeamWorkspaceSettings projectId="project" projectName="Garden" />],
  ['inviting a member', () => ({ ownedTeamWorkspaces: refuses() }), () => <TeamWorkspaceSettings {...team} projectName="Garden" mode="invite" />],
  ['the team area', () => ({ teamWorkspace: refuses(), teamBoard: refuses(), teamProjectMembers: refuses(), hostedTeamProject: async () => null }),
    () => <TeamWorkspaceView {...team} expectedMemberId="mia" />],
  ['the member list', () => ({}), () => <TeamMemberOverview hosted={null} members={[]} rosterError={wrapped} />],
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

it.each(languages)('says in %s why the color of a member was not saved', async language => {
  const host = await show(language, { changeTeamMemberColor: refuses() }, <TeamMemberColorControl {...team} member={mia} onSaved={() => {}} />);
  const select = host.querySelector('select')!;
  select.value = 'blue'; select.dispatchEvent(new Event('change', { bubbles: true }));
  await press(host, 'button');
  expect(host.querySelector('[role=alert]')!.textContent).toContain(shownFailure(language, report));
  expect(host.textContent).not.toContain('Coordinator');
});
