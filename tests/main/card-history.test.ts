import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { projectChangelog } from '../../src/main/changelog';
import { worktreeRepositoryKey } from '../../src/main/git-worktree';
import { cardFolders, removeCardFolder } from '../../src/main/worktree-removal';
import { commit, finishedCard, git, lines, put } from './finished-card';

let card: ReturnType<typeof finishedCard>;
beforeEach(() => { card = finishedCard(); });
afterEach(() => card.remove());

const another = (title: string) => card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title, description: '' }).id;
/** Branchloom knows this folder, but somebody else deleted it. */
const lost = (title: string) => {
  const cardId = another(title), { store, projectId } = card;
  return store.saveCardWorktree({ cardId, projectId, sourceRoot: card.repo, path: join(store.worktreeBase, projectId, cardId), branch: `jarvis/card-${cardId}` });
};
/** The project goes on with this many commits of others. */
const goesOn = (count: number) => {
  const at = Math.floor(Date.now() / 1000);
  execFileSync('git', ['fast-import', '--quiet'], { cwd: card.repo, windowsHide: true, input: Array.from({ length: count }, (_, index) =>
    `commit refs/heads/main\ncommitter Synthetic <synthetic@example.invalid> ${at} +0000\ndata 6\nOthers\n${index ? '' : 'from refs/heads/main^0\n'}\n`).join('') });
};
const history = (cardId?: string) => projectChangelog(card.store, card.projectId, 'week', new Date(), 'saved-worktrees', cardId);
const subjects = (result: Awaited<ReturnType<typeof history>>) => result.commits.map(item => item.subject);

it('shows the commits of a card, no matter how many other cards have a folder', async () => {
  for (let index = 0; index < 12; index++) lost(`Earlier ${index}`);
  await card.run(cwd => { put(cwd, 'page.css', lines(3)); commit(cwd, 'Style the page'); });
  const result = await history(card.cardId);
  expect(subjects(result)).toContain('Style the page');
  expect(result).toMatchObject({ checkedWorktrees: 1, issues: [] });
});

it('keeps the commits of a card when the project went on with more than a hundred', async () => {
  process.env.GIT_COMMITTER_DATE = new Date(Date.now() - 3_600_000).toISOString();
  try { await card.run(cwd => { put(cwd, 'page.css', lines(3)); commit(cwd, 'Style the page'); }); }
  finally { delete process.env.GIT_COMMITTER_DATE; }
  goesOn(101);
  const waiting = await history(card.cardId);
  expect(subjects(waiting)).toEqual(['Style the page']);
  expect(waiting.commits[0]!.sources).toMatchObject([{ kind: 'card-worktree', cardId: card.cardId }]);
  expect(waiting.moreAvailable).toBe(false);

  git(card.repo, 'merge', '-q', '--no-ff', '-m', 'Adopt the card', git(card.folder(), 'rev-parse', 'HEAD'));
  goesOn(101);
  const adopted = await history(card.cardId);
  expect(subjects(adopted)).toEqual(['Style the page']);
  expect(adopted.commits[0]!.sources).toEqual([{ kind: 'project-head' }]);
  expect(adopted.commits[0]!.linkedRuns?.map(run => run.cardId)).toEqual([card.cardId]);
  expect(subjects(await history())).toHaveLength(100);
});

it('refuses a card of another project', async () => {
  const { store } = card, other = store.createProject({ name: 'Other', path: card.root });
  const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Foreign', description: '' }).id;
  await expect(history(foreign)).rejects.toThrow('Die Karte gehört nicht zu diesem Projekt.');
});

it('looks at the newest folders of the project first', async () => {
  for (let index = 0; index < 12; index++) lost(`Earlier ${index}`);
  await card.run(cwd => { put(cwd, 'page.css', lines(3)); commit(cwd, 'Style the page'); });
  const result = await history();
  expect(subjects(result)).toContain('Style the page');
  expect(result.issues[0]?.reason).toBe('Nur 12 von 13 gespeicherten Karten-Worktrees wurden geprüft.');
});

it('misses no folder that Branchloom took away itself', async () => {
  card.folder();
  const { store, projectId, cardId } = card, [folder] = (await cardFolders(store, projectId)).folders;
  expect(await removeCardFolder(store, { projectId, cardId, token: folder!.token!, confirmed: true })).toBe('removed');
  expect((await history()).issues).toEqual([]);
  expect((await history(cardId)).issues).toEqual([]);
});

it('shows the runs and the adoption of a card after many of other cards', async () => {
  const { store, projectId, cardId, repo } = card, head = git(repo, 'rev-parse', 'HEAD');
  const adopted = (id: string, minutesAgo: number) => {
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    store.db.prepare(`INSERT INTO integration_items
      (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at, integrated_head, approval_mode)
      VALUES (?, ?, ?, 'main', ?, ?, 'print', 'integrated', ?, ?, ?, 'manual')`).run(projectId, id, worktreeRepositoryKey(repo), head, head, at, at, head);
  };
  const run = (id: string) => store.finishSession(store.createSession({ cardId: id, agentId: card.agentId, worktreePath: null }).id, 'exited', 0);
  run(cardId); adopted(cardId, 60);
  await new Promise(resolve => setTimeout(resolve, 20));
  for (let index = 0; index < 20; index++) { const other = another(`Busy ${index}`); run(other); adopted(other, 30); }
  const result = await history(cardId);
  expect(result.agentRuns.map(item => item.cardId)).toEqual([cardId]);
  expect(result.integrationReceipts.map(item => item.cardId)).toEqual([cardId]);
  expect([result.agentRunTotal, result.integrationTotal]).toEqual([1, 1]);
  const project = await history();
  expect([project.agentRunTotal, project.integrationTotal]).toEqual([21, 21]);
});
