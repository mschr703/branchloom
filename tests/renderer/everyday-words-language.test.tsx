// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ChangelogCommits } from '../../src/renderer/components/ChangelogCommits';
import { TeamCardDraftEditor } from '../../src/renderer/components/TeamCardDraftEditor';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ProjectChangelog } from '../../src/shared/types';
import { clearShown, show } from './shown-language';

const at = '2026-03-10T09:00:00.000Z';
const nothing = () => undefined;
/** Commits, one commit, what a shared draft asks for and the name of a project in quotation marks. */
const wording = {
  de: ['Commits', 'Commit', 'Was soll das Team an dieser Karte planen?', '„Garden“'],
  en: ['Commits', 'Commit', 'What should the team plan for this card?', '“Garden”'],
  fr: ['Commits', 'Commit', 'Que doit prévoir l’équipe pour cette carte ?', '« Garden »'],
  'zh-CN': ['提交', '提交', '团队应为此卡片规划什么？', '“Garden”'],
  ru: ['Коммиты', 'Коммит', 'Что команде запланировать для этой карточки?', '«Garden»'],
} as const satisfies Record<LanguagePreference, readonly string[]>;
const languages = Object.keys(wording) as LanguagePreference[];
const plain = (text: string | null | undefined) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ').trim();
const studio = (own: object) => new Proxy(own as Record<string, unknown>, { has: () => true,
  get: (target, name: string) => name in target ? target[name] : name.startsWith('on') ? () => nothing : async () => { throw new Error('not here'); } });

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= nothing; HTMLDialogElement.prototype.close ??= nothing; });
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); });

const history = { projectId: 'garden', scope: 'head', period: 'week', state: 'ready', since: at, until: at, checkedAt: at, head: 'a'.repeat(40), checkedWorktrees: 0, moreAvailable: false, issues: [], integrationReceipts: [],
  commits: [{ hash: 'a'.repeat(40), committedAt: at, subject: 'Sow', authorName: 'Robin', sources: [{ kind: 'project-head' }], fileCount: 0, files: [] }] } as unknown as ProjectChangelog;

it.each(languages)('counts the commits of the history in %s', async language => {
  const host = await show(language, {}, <ChangelogCommits result={history} onOpenCommit={nothing} cardLabel={id => id} />);
  const [title, one] = wording[language];
  expect(host.querySelector('h3')!.textContent).toBe(title);
  expect(host.querySelector('[role="status"]')!.textContent).toBe('1 ' + one);
});

it.each(languages)('asks in %s for the plan of a card without a team draft', async language => {
  const host = await show(language, studio({ teamConnections: async () => [], pendingTeamCardDraftUpdates: async () => [], teamCardDraft: async () => ({ update: '', revision: 0 }) }),
    <TeamCardDraftEditor workspaceId="team" projectId="garden" cardId="card" cardTitle="Sow" canEdit />);
  expect(plain(host.querySelector('textarea')!.placeholder)).toBe(wording[language][2]);
});

it.each(languages)('puts the project name in the quotation marks of %s', async language => {
  const host = await show(language, studio({ hostedTeamProject: async () => null, ownedTeamWorkspaces: async () => [], teamConnections: async () => [], localCardTrashCount: async () => 0 }),
    <TeamWorkspaceSettings projectId="garden" projectName="Garden" createOnly />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect([...host.querySelectorAll('.team-workspace-muted')].map(item => plain(item.textContent)).filter(text => text.startsWith(wording[language][3]))).toHaveLength(1);
});
