import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { holdMemberRun } from '../../src/main/device-runs';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { StudioStore } from '../../src/main/store';
import { memberWorktreeDestination, TeamMemberDevice } from '../../src/main/team-member-device';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import { TeamReviewAutomation, type TeamRunStart } from '../../src/main/team-review-automation';
import type { MemberRework } from '../../src/main/team-rework';
import { TeamRunReviews } from '../../src/main/team-run-reviews';
import type { ReviewAnswer } from '../../src/shared/design-review';
import type { TeamCheckRequest, TeamReviewSettings } from '../../src/shared/team-card-check';
import { git, lines, put } from './finished-card';
import { teamRunFixture, type TeamWho } from './team-run-fixture';

type Without<T> = T extends unknown ? Omit<T, 'projectId' | 'team' | 'cardId'> : never;

/** A member with an own computer. The team server and Git are real, only the building agent and the reviewer are simulated. */
export async function teamReviewFixture(who: 'editor' | 'admin' = 'editor', pauses = { every: 10, later: 30 }) {
  const f = await teamRunFixture(), member: TeamWho = f[who];
  put(f.path, 'src/stops.css', lines(10));
  put(f.path, 'tests/route.test.ts', lines(3));
  f.git('add', 'src', 'tests'); f.git('commit', '-qm', 'Stops');
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-team-device-'));
  mkdirSync(join(folder, 'data', 'worktrees'), { recursive: true });
  let store = new StudioStore(join(folder, 'data', 'studio.sqlite'));
  const agent = store.saveAgent({ name: 'Own reviewer', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const calls: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void; fail: (reason: unknown) => void }[] = [];
  const run = (input: DesignReviewInput) => new Promise<ReviewAnswer>((answer, reject) => {
    calls.push({ input, answer, fail: reject });
    input.signal.addEventListener('abort', () => reject(new ReviewFailure('stopped')), { once: true });
  });
  let offline = false, free = 0, missed = 0;
  const sent: unknown[] = [], again = [20, 40];
  const send: typeof fetch = async (url, init) => {
    const told = String(url).endsWith('/card-reviews') ? JSON.parse(String(init?.body)) : null;
    if (offline) {
      if (told?.review && told.review.state !== 'running') missed++;
      throw new TypeError('fetch failed');
    }
    if (told) sent.push(told);
    return fetch(url, init);
  };
  // The corrections run through the real worker. Only what the agent does there is simulated.
  const script = join(folder, 'agent.cjs'), launches: { start: TeamRunStart & { expectedRevision: number }; rework: MemberRework }[] = [];
  const agentDoes = (code: string) => writeFileSync(script, `const fs = require('node:fs'); ${code}`);
  agentDoes("fs.appendFileSync('src/stops.css', 'corrected\\n');");
  const builder = store.saveAgent({ name: 'Own builder', kind: 'custom', command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true });
  const launch = async (start: TeamRunStart & { expectedRevision: number }, rework: MemberRework) => {
    launches.push({ start, rework });
    const { workspaceId, projectId, cardId, expectedRevision } = start, release = holdMemberRun(store.db, { workspaceId, projectId, cardId });
    try {
      return await runTeamMemberWorker({ remote: f.client(member, send), workspaceId, projectId, cardId, expectedRevision, deviceId, mutationId: randomUUID(), checkoutPath: f.path, worktreeBase: store.worktreeBase, agent: store.agent(start.agentId), rework });
    } finally { release(); }
  };
  const open = () => {
    const made: TeamRunReviews = new TeamRunReviews(store, { remote: f.client(member, send), device: new TeamMemberDevice(store.db), run, every: 5, beat: 15, again, onFree: () => { free++; automation.advance(); } });
    const automation: TeamReviewAutomation = new TeamReviewAutomation(store, made, launch, pauses);
    return { reviews: made, automation };
  };
  let { reviews, automation } = open();
  onTestFinished(() => { automation.dispose(); reviews.dispose(); store.close(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });
  const deviceId = new TeamMemberDevice(store.db).deviceId();
  const scope = { projectId: f.projectId, team: { workspaceId: f.scope.workspaceId, expectedMemberId: member.member.id }, cardId: f.card.id };
  const ask = (request: Without<TeamCheckRequest>) => automation.handle({ ...scope, ...request } as TeamCheckRequest);
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  const review = (more: { kind?: 'design' | 'test'; agentId?: string; revision?: number } = {}) => ask({ action: 'review', kind: 'design', revision: revision(), language: 'en', ...more });
  const read = () => ask({ action: 'card' });
  /** The folder a run of this device works in. */
  const tree = (runId: string) => memberWorktreeDestination(realpathSync.native(store.worktreeBase), f.projectId, runId);
  const begin = async (work: (cwd: string) => void = cwd => put(cwd, 'src/stops.css', lines(12, 'new'))) => {
    const started = await f.start(member, deviceId), path = tree(started.id);
    mkdirSync(dirname(path), { recursive: true });
    git(f.path, 'worktree', 'add', '-q', '-b', 'branchloom/member-' + started.id, path, started.baseCommit);
    work(path);
    return started;
  };
  const work = async (change?: (cwd: string) => void) => { const started = await begin(change); await f.end(member, started); return started; };
  /** What the app says once a run of this device has ended. */
  const ended = (run: { id: string }, more: { state?: 'failed'; reportConfirmed?: false } & Partial<TeamRunStart> = {}) => {
    const { state = 'succeeded', reportConfirmed = true, ...start } = more;
    automation.finished({ ...f.scoped(member), cardId: f.card.id, agentId: builder.id, ...start }, { runId: run.id, state, reportConfirmed });
  };
  const settle = (settings: Partial<TeamReviewSettings>) => automation.handle({ projectId: scope.projectId, team: scope.team, action: 'save', settings });
  const settled = (kind: 'design' | 'test' = 'design') => vi.waitFor(async () => {
    const found = (await read()).reviews.find(item => item.kind === kind);
    if (!found || found.state === 'running' || found.unsent) throw new Error(JSON.stringify(found));
    return found;
  }, { interval: 20 });
  return { ...f, get store() { return f.store; }, member, own: () => store, agent, calls, sent, again, missed: () => missed, ask, review, read, revision, tree, begin, work, settled, deviceId, scope, reviews: () => reviews, free: () => free,
    automation: () => automation, launches, agentDoes, builder, ended, settle,
    offline: (now: boolean) => { offline = now; }, restart() { automation.dispose(); reviews.dispose(); store.close(); store = new StudioStore(join(folder, 'data', 'studio.sqlite')); ({ reviews, automation } = open()); } };
}
