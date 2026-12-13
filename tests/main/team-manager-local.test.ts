import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { coordinationForCard, recordTeamCoordinationLaunch, saveTeamCoordination } from '../../src/main/team-coordination';
import { managerGroupResult } from '../../src/main/team-manager-results';
import { createTeamWorkspace } from '../../src/main/team-workspace';

it.each([
  { sameBase: true, outcome: 'passes only the approved revision and discards stale runs' },
  { sameBase: false, outcome: 'blocks matching fields from different Git bases' },
])('checks two isolated host sessions and $outcome', async ({ sameBase }) => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', args, {
      cwd: repo, timeout: 5000, windowsHide: true, encoding: 'utf8',
    });
    const commit = (title: string) => git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '--no-gpg-sign', '--allow-empty', '-qm', title);
    git('init', '-q');
    git('config', '--local', 'core.hooksPath', 'disabled-hooks');
    commit('Base');
    const projectId = store.createProject({ name: 'Example', path: repo }).id;
    const columnId = store.snapshot(projectId).columns[0]!.id;
    const mapping = store.createCard({ projectId, columnId, title: 'Interface labels' });
    const records = store.createCard({ projectId, columnId, title: 'Example inventory' });
    const agent = store.saveAgent({ name: 'Synthetic', command: 'demo', model: null, enabled: true, kind: 'custom', args: [] });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Example', projectId, ownerName: 'Owner' });
    const check = { kind: 'json-fields' as const, mappingCardId: mapping.id, mappingFile: 'labels.json',
      recordsCardId: records.id, recordsFile: 'data.json' };
    const plan = { workspaceId: owner.workspaceId, credential: owner.credential, projectId, cardId: mapping.id,
      cardIds: [mapping.id, records.id], agreement: 'Use a numeric quantity for every product.', check,
      expectedCards: { [mapping.id]: 0, [records.id]: 0 }, expectedMessages: 0 };
    const group = saveTeamCoordination(store, { ...plan, groupId: null, expectedRevision: 0 }).group!;
    const result = () => managerGroupResult(store.db, coordinationForCard(store, mapping.id)!);
    const run = async (cardId: string, file: string, data: unknown) => {
      const tree = ensureCardWorktree(store, cardId);
      const session = reserveCardSession(store, { cardId, agentId: agent.id, worktreePath: tree.path });
      recordTeamCoordinationLaunch(store, cardId, session.id, group);
      const start = captureRunGit(tree.path, 'card-worktree');
      expect(start.dirty).toBe(false);
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text', 'team-coordination'],
        promptDelivery: 'argv', git: start });
      expect(result().state).toBe('running');
      const bytes = JSON.stringify(data);
      writeFileSync(join(tree.path, file), bytes);
      store.finishSession(session.id, 'exited', 0);
      expect(result().state).not.toBe('passed');
      expect(await recordSessionGitResult(store, session.id, tree.path)).toBe(true);
      const digest = createHash('sha256').update(bytes).digest('hex');
      expect(result().runs).toContainEqual(expect.objectContaining({ cardId, runId: session.id, state: 'finished', digest }));
      return tree.path;
    };

    const first = await run(mapping.id, check.mappingFile, { quantity: 'units' });
    expect(result().state).toBe('waiting');
    if (!sameBase) commit('Advance the project before creating the second worktree');
    const second = await run(records.id, check.recordsFile, [{ sku: 'Sample', units: 0 }, { sku: 'Demo', units: 5 }]);
    expect(second).not.toBe(first);
    expect(JSON.stringify(result())).not.toMatch(/\.json|quantity|units|Sample/);
    if (!sameBase) {
      expect(result()).toMatchObject({ state: 'blocked', detail: expect.stringContaining('Git') });
      return;
    }

    expect(result().state).toBe('passed');
    store.updateCard({ id: records.id, description: 'Also handle reservations.' });
    expect(result().state).toBe('blocked');
    const revised = saveTeamCoordination(store, { ...plan, groupId: group.id, expectedRevision: group.revision,
      expectedCards: { [mapping.id]: 0, [records.id]: 1 } }).group!;
    expect(revised.revision).toBe(group.revision + 1);
    expect(result()).toMatchObject({ state: 'waiting', runs: [
      { cardId: mapping.id, state: 'waiting', runId: null }, { cardId: records.id, state: 'waiting', runId: null },
    ] });
  } finally {
    store.close();
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error('Invalid synthetic manager test directory.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}, 30_000);
