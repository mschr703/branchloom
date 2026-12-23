import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardPullRequest, linkCardPullRequest, pullRequestUrl, readCardPullRequest } from '../../src/main/card-pull-request';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { gitDefaults, saveGitDefaults } from '../../src/main/git-defaults';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import type { GitHubTransport } from '../../src/main/project-github-transport';
import { StudioStore } from '../../src/main/store';
import type { GitDefaults } from '../../src/shared/git-defaults';

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
function repository(path: string, origin: string | null) {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main'); writeFileSync(join(path, 'app.txt'), 'main\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  if (origin) git(path, 'remote', 'add', 'origin', origin);
  return path;
}

/** Synthetic answers of GitHub. Nothing here reaches the network, and every request must be one that only reads. */
interface Hub { pulls: Record<string, unknown>[]; reviews: unknown[]; rules: unknown[] | number; checks: unknown[]; statuses: unknown[]; bypass: string | number; protection: Record<string, unknown> | number; branch: Record<string, unknown>; permissions: Record<string, boolean>; fail: number | null; asked: string[]; request: GitHubTransport }
const pull = (change: Record<string, unknown> = {}) => ({ number: 7, state: 'open', title: 'Synthetic change', draft: false, merged_at: null, mergeable: true, mergeable_state: 'blocked', user: { login: 'author' },
  head: { ref: 'feature', sha: 'a'.repeat(40), repo: { full_name: 'example/shop' } }, base: { ref: 'main', repo: { full_name: 'example/shop' } }, ...change });
const review = (login: string, state: string, change: Record<string, unknown> = {}) => ({ user: { login }, state, author_association: 'MEMBER', commit_id: 'a'.repeat(40), ...change });
const reviewRule = (count = 1, change: Record<string, unknown> = {}, id = 1) => ({ type: 'pull_request', ruleset_id: id, parameters: { required_approving_review_count: count, require_last_push_approval: false, ...change } });
const checkRule = (...contexts: string[]) => ({ type: 'required_status_checks', ruleset_id: 1, parameters: { required_status_checks: contexts.map(context => ({ context })) } });
const check = (name: string, conclusion: string | null, change: Record<string, unknown> = {}) => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: '2026-03-01T10:00:00Z', app: { id: 1 }, ...change });
function hub(change: Partial<Hub> = {}): Hub {
  const self: Hub = { pulls: [pull()], reviews: [], rules: [reviewRule()], checks: [], statuses: [], bypass: 'never', protection: 404, branch: { protected: true }, permissions: { push: true, admin: true }, fail: null, asked: [], ...change,
    request: async (method, path) => {
      if (method !== 'GET') throw new Error(`${method} is not reading`);
      // The real way to GitHub refuses anything else.
      if (/[\\#\s:{}]|\/\.\.?(?:[/?]|$)|\/\/|%(?!2F)/i.test(path)) throw new Error(`${path} would be refused`);
      self.asked.push(path);
      if (self.fail) return { status: self.fail };
      const answer = (value: unknown) => typeof value === 'number' ? { status: value } : { status: 200, body: value };
      const [place = '', query = ''] = path.split('?'), page = Number(/(?:^|&)page=(\d+)/.exec(query)?.[1] ?? 1), size = Number(/per_page=(\d+)/.exec(query)?.[1] ?? 30);
      const part = (items: unknown[]) => items.slice((page - 1) * size, page * size);
      if (place === 'user') return answer({ login: 'me' });
      const rest = /^repos\/example\/shop(?:\/(.*))?$/.exec(place)?.[1];
      if (rest === undefined) return place === 'repos/example/shop' ? answer({ full_name: 'example/shop', permissions: self.permissions }) : { status: 404 };
      if (rest === 'pulls') return answer(part(self.pulls));
      if (/^pulls\/\d+$/.test(rest)) return answer(self.pulls.find(item => item.number === Number(rest.slice(6))) ?? 404);
      if (/^pulls\/\d+\/reviews$/.test(rest)) return answer(part(self.reviews));
      if (rest === 'rules/branches/main') return answer(typeof self.rules === 'number' ? self.rules : part(self.rules));
      if (/^rulesets\/\d+$/.test(rest)) return answer(typeof self.bypass === 'number' ? self.bypass : { current_user_can_bypass: self.bypass });
      if (rest === 'branches/main') return answer(self.branch);
      if (rest === 'branches/main/protection') return answer(self.protection);
      if (/^commits\/[a-f0-9]{40}\/check-runs$/.test(rest)) return answer({ total_count: self.checks.length, check_runs: part(self.checks) });
      if (/^commits\/[a-f0-9]{40}\/status$/.test(rest)) return answer({ statuses: part(self.statuses) });
      return { status: 404 };
    } };
  return self;
}

function fixture(origin: string | null = 'https://github.com/example/shop.git') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-pull-')));
  roots.push(root); mkdirSync(join(root, 'app-data'));
  const path = repository(join(root, 'shop'), origin), file = join(root, 'app-data', 'studio.sqlite'), store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const card = (projectId = project.id) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' });
  const save = (change: Partial<GitDefaults>) => { const view = gitDefaults(store, project.id); return saveGitDefaults(store, { projectId: project.id, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...change } }); };
  return { root, path, file, store, project, card, save };
}
/** A card whose pull request was chosen by hand. */
async function linked(answers: Hub, exception = false) {
  const all = fixture(), one = all.card();
  if (exception) all.save({ prException: true });
  await linkCardPullRequest(all.store, { cardId: one.id, pull: '7' }, answers.request);
  const read = async () => (await readCardPullRequest(all.store, one.id, answers.request)).status!;
  return { ...all, one, read, status: await read() };
}

describe('which pull request belongs to a card', () => {
  it.each([['https://github.com/example/shop.git', 'example/shop'], ['git@github.com:example/shop.git', 'example/shop'], ['ssh://git@github.com/example/shop', 'example/shop'], ['https://name:secret@github.com/example/shop.git', 'example/shop'],
    ['https://gitlab.example.invalid/example/shop.git', null], ['https://github.com.example.invalid/example/shop.git', null], [null, null]])('reads the repository from %s without asking anyone', async (origin, expected) => {
    const { store, card } = fixture(origin), one = card(), answers = hub();
    expect(cardPullRequest(store, one.id)).toEqual({ cardId: one.id, repository: expected, branch: null, linked: null, refresh: false });
    if (!expected) await expect(readCardPullRequest(store, one.id, answers.request)).rejects.toThrow('kein eindeutiges Repository auf GitHub');
    expect(answers.asked).toEqual([]);
  });

  it('finds it by the card branch, but never one from a stranger with the same branch name', async () => {
    const { store, card } = fixture(), one = card(), { branch } = ensureCardWorktree(store, one.id);
    const head = (full_name: string) => ({ ref: branch, sha: 'a'.repeat(40), repo: { full_name } });
    const answers = hub({ pulls: [...Array.from({ length: 40 }, (_, index) => pull({ number: 100 + index })), pull({ number: 9, head: head('stranger/shop') })] });
    expect(await readCardPullRequest(store, one.id, answers.request)).toMatchObject({ card: { branch, linked: null }, status: null });
    answers.pulls.push(pull({ number: 8, state: 'closed', head: head('example/shop') }), pull({ number: 7, head: head('Example/Shop') }));
    expect((await readCardPullRequest(store, one.id, answers.request)).status).toMatchObject({ number: 7, branch, fork: null });
  });

  it('looks where the base branch comes from, first the one of the card and then the one of the repository', () => {
    const { store, path, card, save } = fixture('https://github.com/me/shop.git'), one = card(), two = card();
    for (const name of ['example', 'partner']) { git(path, 'remote', 'add', name, `https://github.com/${name}/shop.git`); git(path, 'update-ref', `refs/remotes/${name}/main`, 'HEAD'); }
    expect(cardPullRequest(store, one.id).repository).toBe('me/shop');
    save({ baseRef: 'refs/remotes/example/main' });
    saveCardWorkspace(store.db, one.id, { folder: null, baseRef: 'refs/remotes/partner/main' });
    expect([one, two].map(item => cardPullRequest(store, item.id).repository)).toEqual(['partner/shop', 'example/shop']);
    // Without its base branch nobody knows which repository is meant. Another one would be a guess.
    git(path, 'update-ref', '-d', 'refs/remotes/partner/main');
    expect(() => cardPullRequest(store, one.id)).toThrow('gibt es nicht mehr');
  });

  it('asks nobody about a card that has no branch', async () => {
    const { store, card } = fixture(), answers = hub();
    expect((await readCardPullRequest(store, card().id, answers.request)).status).toBeNull();
    expect(answers.asked).toEqual([]);
  });

  it('keeps a chosen one after a restart and lets go of it on request', async () => {
    const { store, file, card } = fixture(), one = card(), answers = hub({ pulls: [pull({ head: { ref: 'patch-1', sha: 'a'.repeat(40), repo: { full_name: 'guest/shop' } } })] });
    expect((await linkCardPullRequest(store, { cardId: one.id, pull: 'https://github.com/Example/shop/pull/7/files' }, answers.request)).status).toMatchObject({ number: 7, fork: 'guest/shop' });
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(cardPullRequest(again, one.id).linked).toBe(7);
    expect(pullRequestUrl(again, { cardId: one.id, repository: 'example/shop', number: 7 })).toBe('https://github.com/example/shop/pull/7');
    expect((await linkCardPullRequest(again, { cardId: one.id, pull: null }, answers.request))).toMatchObject({ card: { linked: null }, status: null });
  });

  it('saves nothing for a pull request that is not there or belongs elsewhere', async () => {
    const { store, card } = fixture(), one = card(), answers = hub();
    await expect(linkCardPullRequest(store, { cardId: one.id, pull: '99' }, answers.request)).rejects.toThrow('nicht gefunden');
    await expect(linkCardPullRequest(store, { cardId: one.id, pull: 'https://github.com/example/other/pull/7' }, answers.request)).rejects.toThrow('anderen Repository');
    for (const pull of ['', '0', '-1', '7 --hostname x', '1e3', 'https://example.invalid/example/shop/pull/7']) await expect(linkCardPullRequest(store, { cardId: one.id, pull }, answers.request)).rejects.toThrow('Nummer');
    expect(cardPullRequest(store, one.id).linked).toBeNull();
  });

  it('does not take a choice along to another repository', async () => {
    const { root, path, store, card } = fixture(), one = card(), other = card(store.createProject({ name: 'Other', path: repository(join(root, 'other'), 'https://github.com/example/other.git') }).id), answers = hub();
    await linkCardPullRequest(store, { cardId: one.id, pull: '7' }, answers.request);
    expect(cardPullRequest(store, other.id)).toMatchObject({ repository: 'example/other', linked: null });
    git(path, 'remote', 'set-url', 'origin', 'https://github.com/example/moved.git');
    expect(cardPullRequest(store, one.id)).toMatchObject({ repository: 'example/moved', linked: null });
    // The view still shows the old state. Its number means something else in the other repository.
    expect(() => pullRequestUrl(store, { cardId: one.id, repository: 'example/shop', number: 7 })).toThrow('neu abrufen');
    expect(() => pullRequestUrl(store, { cardId: one.id, repository: 'example/moved', number: Number.NaN })).toThrow('keine Nummer');
  });
});

describe('what the state of a pull request says', () => {
  const ok = [review('friend', 'APPROVED')], clean = { mergeable_state: 'clean' };
  it.each<[string, Partial<Hub>, string]>([
    ['nobody approved', {}, 'reviewMissing'],
    ['nobody approved although no rule asks for it', { rules: [], pulls: [pull(clean)] }, 'reviewMissing'],
    ['a stranger approved', { reviews: [review('stranger', 'APPROVED', { author_association: 'NONE' })] }, 'reviewMissing'],
    ['the approval was dismissed', { reviews: [...ok, review('friend', 'DISMISSED')] }, 'reviewMissing'],
    ['one of two approvals is there', { rules: [reviewRule(2)], reviews: ok }, 'reviewMissing'],
    ['the stricter of two rules counts', { rules: [reviewRule(1), reviewRule(2, {}, 2)], reviews: ok }, 'reviewMissing'],
    ['the classic protection asks for two', { rules: [], protection: { required_pull_request_reviews: { required_approving_review_count: 2 }, enforce_admins: { enabled: false } }, reviews: ok }, 'reviewMissing'],
    ['the approval is about an older commit than required', { rules: [reviewRule(1, { require_last_push_approval: true })], reviews: [review('friend', 'APPROVED', { commit_id: 'b'.repeat(40) })] }, 'reviewMissing'],
    ['everything is there', { reviews: ok, pulls: [pull(clean)] }, 'ready'],
    ['a later comment does not take an approval back', { reviews: [...ok, review('friend', 'COMMENTED')], pulls: [pull(clean)] }, 'ready'],
    ['someone wants changes', { reviews: [...ok, review('second', 'CHANGES_REQUESTED')] }, 'changesRequested'],
    ['it is a draft', { pulls: [pull({ draft: true, mergeable_state: 'draft' })] }, 'draft'],
    ['it conflicts', { pulls: [pull({ mergeable: false, mergeable_state: 'dirty' })], reviews: ok }, 'conflict'],
    ['a required check failed', { rules: [reviewRule(), checkRule('verify')], checks: [check('verify', 'failure')], reviews: ok }, 'checksFailed'],
    ['any check failed and none is required', { checks: [check('verify', 'timed_out')], reviews: ok }, 'checksFailed'],
    ['an old status failed', { statuses: [{ context: 'ci', state: 'error' }], reviews: ok }, 'checksFailed'],
    ['a required check has not started', { rules: [reviewRule(), checkRule('verify')], reviews: ok }, 'checksRunning'],
    ['a check is running', { checks: [check('verify', null)], reviews: ok }, 'checksRunning'],
    ['the branch is behind', { pulls: [pull({ mergeable_state: 'behind' })], reviews: ok }, 'behind'],
    ['GitHub blocks for a reason it does not name', { reviews: ok }, 'blocked'],
    ['it was merged', { pulls: [pull({ state: 'closed', merged_at: '2026-03-01T10:00:00Z', mergeable: null })] }, 'merged'],
    ['it was closed', { pulls: [pull({ state: 'closed', mergeable: null })] }, 'closed'],
  ])('says so if %s', async (_name, change, headline) => {
    expect((await linked(hub(change))).status.headline).toBe(headline);
  });

  it('takes the latest run of a check and names a failed one that is not required', async () => {
    const { status } = await linked(hub({ rules: [reviewRule(), checkRule('verify')], reviews: ok, pulls: [pull({ mergeable_state: 'unstable' })],
      checks: [check('verify', 'success', { started_at: '2026-03-01T11:00:00Z' }), check('verify', 'failure'), check('lint', 'failure'), check('skipped', 'skipped')] }));
    expect(status).toMatchObject({ headline: 'ready', checks: { passed: 2, running: [], failed: [], optionalFailed: ['lint'] } });
  });

  it('never calls it ready while GitHub is still calculating or does not say so', async () => {
    const answers = hub({ reviews: ok, pulls: [pull({ mergeable: null, mergeable_state: 'unknown' })] });
    expect((await linked(answers)).status.headline).toBe('checking');
    answers.pulls = [pull({ mergeable_state: 'something new' })];
    expect((await linked(answers)).status.headline).toBe('blocked');
  });

  it('does not know the requirement without a right to see it, and says that', async () => {
    const { status, read } = await linked(hub({ rules: 403, protection: 403, permissions: { push: true, admin: false } }));
    expect(status).toMatchObject({ required: null, headline: 'reviewMissing' });
    expect((await read()).approvals).toEqual([]);
  });
});

describe('the second reading for an exception', () => {
  it('stays away until it is wanted and never changes the headline', async () => {
    const answers = hub({ bypass: 'always' }), { status, save, read } = await linked(answers);
    expect(status).toMatchObject({ headline: 'reviewMissing', exception: null, account: null });
    expect(answers.asked.some(path => path.includes('rulesets') || path === 'user')).toBe(false);
    save({ prException: true });
    expect(await read()).toMatchObject({ headline: 'reviewMissing', exception: 'possible', account: 'me' });
  });

  it.each<[string, Partial<Hub>, string | null]>([
    ['the rule allows none', { bypass: 'never' }, 'no'],
    ['GitHub names an unknown kind', { bypass: 'someday' }, 'no'],
    ['the rule cannot be read', { bypass: 404 }, 'unknown'],
    ['the account cannot write', { bypass: 'always', permissions: { push: false, admin: false } }, 'no'],
    ['a classic protection may exist but is hidden', { bypass: 'always', permissions: { push: true, admin: false } }, 'unknown'],
    ['the sign-in of an admin may not look at the classic protection', { bypass: 'always', protection: 403 }, 'unknown'],
    ['the classic protection also binds admins', { bypass: 'always', protection: { required_pull_request_reviews: { required_approving_review_count: 1 }, enforce_admins: { enabled: true } } }, 'no'],
    ['the classic protection lets admins through', { rules: [], protection: { required_pull_request_reviews: { required_approving_review_count: 1 }, enforce_admins: { enabled: false } } }, 'possible'],
    ['nothing requires a review', { rules: [], bypass: 'always' }, null],
    ['a check is still running', { bypass: 'always', checks: [check('verify', null)] }, null],
    ['a check failed', { bypass: 'always', checks: [check('verify', 'failure')] }, null],
    ['the merge state is open', { bypass: 'always', pulls: [pull({ mergeable: null })] }, null],
  ])('is honest if %s', async (_name, change, expected) => {
    expect((await linked(hub(change), true)).status.exception).toBe(expected);
  });

  it('is gone as soon as the right was withdrawn', async () => {
    const answers = hub({ bypass: 'always' }), { read } = await linked(answers, true);
    expect((await read()).exception).toBe('possible');
    answers.bypass = 'never';
    expect((await read()).exception).toBe('no');
    answers.fail = 404;
    await expect(read()).rejects.toThrow('Kein Zugriff');
    answers.fail = 401;
    await expect(read()).rejects.toThrow('anmelden');
  });
});

describe('the card folder next to its pull request', () => {
  it('names commits and files that GitHub does not have yet, and changes nothing', async () => {
    const { store, card } = fixture(), one = card(), { path, branch } = ensureCardWorktree(store, one.id);
    const commit = (text: string) => { writeFileSync(join(path, 'app.txt'), text); git(path, 'commit', '-qam', text.trim()); return git(path, 'rev-parse', 'HEAD'); };
    const first = commit('first\n'), answers = hub();
    const read = async (sha: string) => {
      answers.pulls = [pull({ head: { ref: branch, sha, repo: { full_name: 'example/shop' } } })];
      const { local, unsaved } = (await readCardPullRequest(store, one.id, answers.request)).status!;
      return [local, unsaved];
    };
    expect(await read(first)).toEqual(['same', false]);
    const second = commit('second\n');
    writeFileSync(join(path, 'notes.txt'), 'unsaved\n');
    expect(await read(first)).toEqual(['ahead', true]);
    git(path, 'reset', '-q', '--hard', first);
    expect(await read(second)).toEqual(['behind', true]);
    commit('third\n');
    expect(await read(second)).toEqual(['different', true]);
    expect(await read('c'.repeat(40))).toEqual(['unknown', true]);
    expect(git(path, 'status', '--porcelain')).toBe('?? notes.txt');
  });
});
