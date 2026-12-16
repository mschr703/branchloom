import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { TeamAgentBridge } from '../../src/main/team-agent-bridge';
import { saveTeamCoordination, teamCoordination } from '../../src/main/team-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const agreement = 'Exchange timestamps as UTC strings.';
const question = 'Which timestamp field should I render?';
const answer = 'Render updatedAt.';

// A real one-shot process. Only the prompt and the two scoped environment variables
// can tell it about the agreement. Never write the bearer token to disk or stdout.
const script = String.raw`
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const [action, prompt] = process.argv.slice(2);
const { BRANCHLOOM_TEAM_URL: url, BRANCHLOOM_TEAM_TOKEN: token } = process.env;
const observed = { prompt, hasUrl: Boolean(url), hasToken: Boolean(token) };
if (action !== 'unlinked') {
  if (!url || !token) throw new Error('Missing team access');
  const request = async (message) => {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const response = await fetch(url, message ? {
      headers, method: 'POST', body: JSON.stringify({ mutationId: randomUUID(), ...message }),
    } : { headers });
    if (!response.ok) throw new Error('Coordination returned ' + response.status);
    return response.json();
  };
  observed.before = await request();
  if (action === 'ask') {
    await request({ kind: 'question', text: ${JSON.stringify(question)} });
    // Push the question outside the recent three excerpts before the next launch.
    for (let i = 1; i <= 4; i++) observed.after = await request({ kind: 'note', text: 'Schema note ' + i });
  } else {
    const pending = observed.before.messages.find(m => m.kind === 'question');
    if (!pending || !prompt.includes(pending.id) || !prompt.includes(pending.text)) {
      throw new Error('Open question missing from the launch prompt');
    }
    observed.after = await request({ kind: 'answer', replyTo: pending.id, text: ${JSON.stringify(answer)} });
  }
}
const data = JSON.stringify(observed);
if (token && data.includes(token)) throw new Error('Unexpected credential in team context');
writeFileSync(action + '.json', data);
`;

async function fixture(withBridge = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-host-'));
  const store = new StudioStore(':memory:');
  const bridge = new TeamAgentBridge();
  const finished = new Set<string>();
  const runner = new SessionRunner(store, () => undefined, session => finished.add(session.id),
    undefined, undefined, undefined, withBridge ? bridge : null);
  onTestFinished(() => {
    runner.dispose();
    bridge.close();
    store.close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  if (withBridge) await bridge.start();
  const projectId = store.createProject({ name: 'Team host', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const task = (title: string, description: string) => store.createCard({ projectId, columnId, title, description });
  const ui = task('Display timestamps', 'PRIVATE_UI_BRIEF');
  const api = task('Expose timestamps', 'PRIVATE_API_BRIEF');
  const other = task('Unrelated docs', 'PRIVATE_DOCS_BRIEF');
  store.saveNote({ projectId, title: 'PRIVATE_NOTE_TITLE', body: 'PRIVATE_NOTE_CONTENT', tags: [], links: [ui.id, api.id] });
  const { workspaceId, credential } = createTeamWorkspace(store.db, { projectId, ownerName: 'Owner', workspaceName: 'Team' });
  const target = { workspaceId, credential, projectId, cardId: ui.id };
  saveTeamCoordination(store, { ...target, cardIds: [ui.id, api.id], groupId: null, expectedRevision: 0, agreement });
  const group = () => teamCoordination(store, target).group!;
  const path = join(root, 'participant.mjs');
  writeFileSync(path, script);
  const input = (cardId: string, action: 'ask' | 'answer' | 'unlinked' = 'ask') => {
    const agent = store.saveAgent({ name: action, kind: 'custom', command: process.execPath,
      args: [path, action, '{prompt}'], model: null, enabled: true });
    return { cardId, agentId: agent.id, mode: 'one-shot' as const };
  };
  const run = async (cardId: string, action: 'ask' | 'answer' | 'unlinked') => {
    const { id } = runner.start(input(cardId, action));
    await vi.waitFor(() => expect(finished.has(id)).toBe(true), { timeout: 10_000 });
    const session = store.session(id);
    expect(session.state, session.output).toBe('exited');
    const launch = sessionRunEvidence(store, { projectId, sessionId: id }).launch;
    expect(launch?.promptDelivery).toBe('argv');
    const observed = JSON.parse(readFileSync(join(root, action + '.json'), 'utf8'));
    return { id, observed, sources: launch!.sources };
  };
  return { store, runner, ui, api, other, group, input, run };
}

it('passes an older open question to the next host process and marks the earlier run as ended', async () => {
  const { ui, api, group, run } = await fixture();
  const first = await run(ui.id, 'ask');
  const second = await run(api.id, 'answer');
  for (const [result, own, peer] of [[first, ui, api], [second, api, ui]] as const) {
    expect(result.sources).toContain('team-coordination');
    expect(result.observed.prompt).toContain(own.description);
    expect(result.observed.prompt).toContain(agreement);
    expect(result.observed.before).toMatchObject({ yourCard: own.id, agreement, revision: 1 });
    const visible = JSON.stringify(result.observed);
    expect(visible).not.toContain(peer.description);
    expect(visible).not.toMatch(/PRIVATE_NOTE|PRIVATE_DOCS_BRIEF|Unrelated docs/);
  }
  const { messages } = group();
  expect(messages).toHaveLength(6);
  const pending = messages[0]!;
  expect(pending).toMatchObject({ kind: 'question', cardId: ui.id, runId: first.id, text: question, replyTo: null });
  const [whileAsking, ...notes] = first.observed.after.messages;
  expect(whileAsking).toMatchObject({ kind: 'question', id: pending.id, text: question });
  expect(whileAsking).not.toHaveProperty('askingRunEnded');
  expect(notes).toHaveLength(4);
  expect(second.observed.before.messages).toEqual([{ ...whileAsking, askingRunEnded: true }, ...notes]);
  expect(second.observed.after.messages[0]).toEqual({ ...whileAsking, askingRunEnded: true });
  expect(second.observed.prompt).toContain(pending.id);
  expect(second.observed.prompt).toContain(question);
  expect(second.observed.prompt).not.toContain('Schema note 1');
  expect(second.observed.prompt).toContain('Schema note 4');
  expect(messages.at(-1)).toMatchObject({ kind: 'answer', cardId: api.id, runId: second.id, text: answer, replyTo: pending.id });
  expect(second.observed.after.messages.at(-1)).toMatchObject({ id: messages.at(-1)!.id, replyTo: pending.id });
}, 30_000);

it('clears inherited team access and omits shared context and launch evidence for an unlinked card', async () => {
  const { other, run } = await fixture();
  vi.stubEnv('BRANCHLOOM_TEAM_URL', 'http://127.0.0.1:1/');
  vi.stubEnv('BRANCHLOOM_TEAM_TOKEN', 'synthetic-parent-value');
  const { observed, sources } = await run(other.id, 'unlinked');
  expect(observed).toMatchObject({ hasUrl: false, hasToken: false });
  expect(observed.prompt).toContain(other.description);
  expect(observed.prompt).not.toContain(agreement);
  expect(observed.prompt).not.toMatch(/BRANCHLOOM_TEAM_|PRIVATE_NOTE|PRIVATE_UI_BRIEF|PRIVATE_API_BRIEF/);
  expect(sources).not.toContain('team-coordination');
}, 15_000);

it('refuses a stale agreement before reserving a session when a peer brief has changed', async () => {
  const { store, runner, ui, api, input, group } = await fixture();
  store.updateCard({ id: api.id, description: 'Expose another contract' });
  expect(group().stale).toBe(true);
  const start = input(ui.id);
  expect(() => runner.start(start)).toThrow(/Team-Memory ist nicht mehr aktuell/);
  expect(store.latestSession(ui.id)).toBeNull();
});

it('refuses a linked launch without a bridge instead of silently running without team context', async () => {
  const { store, runner, ui, input } = await fixture(false);
  const start = input(ui.id);
  expect(() => runner.start(start)).toThrow(/Team-Memory braucht/);
  expect(store.latestSession(ui.id)).toBeNull();
});

it('requires a new launch rather than resuming an old Codex conversation on a linked card', async () => {
  const { store, runner, ui } = await fixture();
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath,
    args: [], model: null, enabled: true });
  const previous = store.createSession({ cardId: ui.id, agentId: agent.id, codexThreadId: randomUUID() });
  store.finishSession(previous.id, 'exited', 0);
  expect(() => runner.resumeCodex({ sessionId: previous.id })).toThrow(/Team-Absprache.*neuen Kartenlauf/);
  expect(store.latestSession(ui.id)?.id).toBe(previous.id);
});
