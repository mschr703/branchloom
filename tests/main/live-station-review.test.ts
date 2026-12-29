import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { codexPackagedArgs, reviewerEnvironment } from '../../src/main/agent-launcher';
import { BoardReviewService } from '../../src/main/board-review-service';
import { requireBoardReviews } from '../../src/main/board-reviews';
import { CardTests } from '../../src/main/card-tests';
import { DesignChecks } from '../../src/main/design-check';
import { DesignReviews } from '../../src/main/design-reviews';
import { heldReviews } from '../../src/main/device-runs';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { isolatedReviewerLauncher } from '../../src/main/visual-review-cli';
import { commit, finishedCard, git, put } from './finished-card';

// Two billable, isolated Codex reviews. The local fixture supplies the author's two commits
// and explicitly signs the corrected result as the person. No model can sign or change a file.
const live = process.env.BRANCHLOOM_LIVE_STATION_REVIEW === '1' && !process.env.CI && !process.env.GITHUB_ACTIONS ? it : it.skip;
const check = [
  "const punch = require('./ticket.cjs');",
  "const totals = ['A', 'A', 'B', 'A', 'B'].map(punch).join(',');",
  "console.log('STATION_TOTALS ' + totals);",
  "if (totals !== '10,10,20,20,20') process.exitCode = 23;",
].join('\n');

live('checks station tickets before and after repair and rejects the outdated signature', async () => {
  if (Object.keys(process.env).filter(key => key.startsWith('BRANCHLOOM_LIVE_STATION_') && process.env[key] === '1').length !== 1)
    throw Error('Enable only one live station exercise at a time.');
  if (process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY ||
    Object.keys(process.env).some(k => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG.*|TEMPLATE_DIR)$/i.test(k)))
    throw Error('Run locally without API keys or Git overrides.');
  const env = reviewerEnvironment(['CODEX_HOME']);
  const cli = isolatedReviewerLauncher(env);
  if (!cli) throw Error('Isolated Codex reviewer unavailable');
  let retain = false;
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(tmpdir(), randomUUID()));
  let card: ReturnType<typeof finishedCard> | undefined;
  try {
    const f = finishedCard({ title: 'Punch tickets at Alder Station',
      description: 'One game with two valid tickets A and B. Each ticket earns 10 points only on its first punch. Return the running total after each punch.' });
    card = f;
    const { store, cardId, projectId, agentId } = f;
    const repo = f.repo;
    const login = spawnSync(cli.executable, [...cli.prefixArgs, ...codexPackagedArgs(cli, { kind: 'codex' }), 'login', 'status'],
      { cwd: repo, env, windowsHide: true, encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
    if (login.status !== 0 || !/Logged in using ChatGPT/i.test(login.stdout + login.stderr)) throw Error('ChatGPT login required');
    // The writer is simulated. Only the read-only reviewer calls Codex.
    store.saveAgent({ ...store.agent(agentId), role: 'review' });
    const author = store.saveAgent({ name: 'Alder author', role: 'coding', kind: 'codex', command: 'codex',
      args: [], model: null, enabled: true });
    git(f.repo, 'config', 'core.hooksPath', join(f.root, 'no-hooks'));
    put(f.repo, 'package.json', JSON.stringify({ private: true, scripts: { test: 'node ticket.test.cjs' } }));
    commit(f.repo, 'Station test command');
    const headOf = (folder: string) => git(folder, 'rev-parse', 'HEAD');
    const base = headOf(f.repo);
    setIntegrationTestScript(store, { projectId, scriptName: 'test' });
    const board = new BoardReviewService(store, {} as never);
    const tests = new CardTests(store), reviews = new DesignReviews(store);
    const checks = new DesignChecks(store, reviews, undefined, tests);
    const scope = { projectId, cardId };
    const read = () => checks.handle({ ...scope, action: 'card' });
    const list = () => board.handle({ projectId, action: 'list' });
    const idle = (timeout: number) => vi.waitFor(() => expect(heldReviews(store.db).length).toBe(0), { timeout, interval: 200 });
    const gate = (head: string) => requireBoardReviews(store.db, projectId, cardId, undefined, head);

    async function inspect(fixed: boolean) {
      const session = await f.run(cwd => {
        put(cwd, 'ticket.cjs', ['const used = new Set();', 'let total = 0;', 'module.exports = function punch(id) {',
          '  if (used.has(id)) return total;', ...(fixed ? ['  used.add(id);'] : []), '  total += 10;', '  return total;', '};'].join('\n'));
        if (!fixed) put(cwd, 'ticket.test.cjs', check);
        commit(cwd, fixed ? 'Record punched tickets' : 'Ticket counter');
      });
      const { worktreePath, agentId: writer } = store.session(session);
      expect(writer).toBe(author.id);
      expect(writer).not.toBe(agentId);
      const head = headOf(worktreePath!);
      expect(store.db.prepare('SELECT git_head FROM session_run_git_result WHERE session_id=? AND git_dirty=0')
        .pluck().get(session)).toBe(head);
      const before = await read();
      expect(before.testReviewer?.id).toBe(agentId);
      if (fixed) expect(before.testReview?.current).toBe(false);
      expect(before.testable?.steps).toEqual(['node ticket.test.cjs']);
      await checks.handle({ ...scope, action: 'test', fingerprint: before.testable!.fingerprint });
      await idle(90_000);
      const { test } = await read();
      const state = fixed ? 'passed' : 'failed';
      expect(test?.current && test.state).toBe(state);
      expect(test?.exitCode).toBe(fixed ? 0 : 23);
      expect(test?.output.includes('STATION_TOTALS ' + (fixed ? '10,10,20,20,20' : '10,20,30,40,50'))).toBe(true);
      await checks.handle({ ...scope, action: 'review', kind: 'test', language: 'en' });
      await idle(330_000);
      const { testReview: result } = await read();
      expect(result?.problem).toBeNull();
      expect(result?.state).toBe('done');
      expect(result?.current).toBe(true);
      expect(result?.reviewer.id).toBe(agentId);
      expect(result?.test).toMatchObject({ state, output: 'whole' });
      for (const path of ['ticket.cjs', 'ticket.test.cjs']) expect(result?.files).toContainEqual({ path, seen: 'whole' });
      expect(store.db.prepare('SELECT session_id FROM design_reviews WHERE id=?').pluck().get(result!.id)).toBe(session);
      expect(result?.answer?.verdict).toBe(fixed ? 'fits' : 'improve');
      if (!fixed) {
        const { reason, points } = result!.answer!;
        const diagnosis = [reason, ...points.map(p => p.text)].join(' ');
        expect(/repeat|duplicate|again|twice|same ticket|already|multiple|used\.add|second punch/i.test(diagnosis)
          && /ticket|punch|point|award|credit|used\.add/i.test(diagnosis)).toBe(true);
      }
      expect(headOf(worktreePath!)).toBe(head);
      expect(git(worktreePath!, 'status', '--porcelain', '--ignored') === '').toBe(true);
      const { reviews: [row], revision } = await list();
      expect(row).toMatchObject({ cardId, required: true, role: 'qa', status: 'ready', canSign: true });
      expect(() => gate(head)).toThrow('Pflichtprüfung');
      return { head, revision, version: row!.version };
    }

    try {
      const assigned = await board.handle({ projectId, action: 'assign', revision: (await list()).revision,
        role: 'qa', cardIds: [cardId], required: true, instruction: 'Check the points awarded on repeated punches.' });
      const id = assigned.reviews[0]!.id;
      await board.handle({ projectId, action: 'profile', role: 'qa', agentId });
      expect(assigned.reviews[0]).toMatchObject({ cardId, role: 'qa', required: true, status: 'planned' });
      const sign = (version: string, revision: number) => board.handle({ projectId, action: 'sign', id, version, revision, confirmed: true });
      const first = await inspect(false);
      const fixed = await inspect(true);
      expect(fixed.head).not.toBe(first.head);
      expect(fixed.version).not.toBe(first.version);
      await expect(sign(first.version, fixed.revision)).rejects.toThrow('Card changed');
      expect(() => gate(fixed.head)).toThrow('Pflichtprüfung');
      // Only this explicit human decision signs the fixed commit. The model's verdict did not.
      const signed = await sign(fixed.version, fixed.revision);
      expect(signed.reviews[0]?.status).toBe('approved');
      expect(signed.revision).toBe(fixed.revision + 1);
      expect(() => gate(fixed.head)).not.toThrow();
      expect(() => gate(first.head)).toThrow('Pflichtprüfung');
      expect(headOf(f.repo)).toBe(base);
      expect(git(f.repo, 'status', '--porcelain', '--ignored') === '').toBe(true);
    } finally {
      tests.dispose(); reviews.dispose(); board.dispose();
      // Abort requests return before the review and npm workers release their holds.
      try { await idle(15_000); }
      catch { retain = true; throw Error('Station review exit unconfirmed. The temporary fixture was retained.'); }
    }
  } finally {
    vi.unstubAllEnvs();
    if (retain) card?.store.close();
    else card?.remove();
  }
}, 1_000_000);
