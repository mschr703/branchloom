import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import * as launchers from '../../src/main/agent-launcher';
import { cardConversation, sendCardMessage } from '../../src/main/card-conversation';
import { SessionRunner } from '../../src/main/cli';
import * as worktrees from '../../src/main/git-worktree';
import { setPhaseRules, phaseRules } from '../../src/main/phase-rules';
import { removeFolder } from '../../src/main/remove-folder';
import { listReviewRules } from '../../src/main/review-rules';
import { runHandoffs } from '../../src/main/run-handoff';
import { decideRuleSuggestion, openRuleSuggestions } from '../../src/main/rule-suggestions';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision } from '../../src/main/task-revisions';
import { hideInstalledPrograms } from './claude-stand-in';

/* Plays `claude -p` with a saved conversation. What it says at the end comes from a file. No real program and no model take part. */
const program = `
const { appendFileSync, existsSync, mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2), say = event => process.stdout.write(JSON.stringify(event) + '\\n'), after = name => args[args.indexOf(name) + 1];
if (args[0] === '--version') { console.log('2.1.358 (Claude Code)'); process.exit(0); }
const place = join(process.env.HOME, '.claude', 'projects', 'synthetic'), resumed = args.includes('--resume') ? after('--resume') : null;
mkdirSync(place, { recursive: true });
appendFileSync(join(process.env.HOME, 'starts.jsonl'), JSON.stringify({ prompt: after('-p'), resumed }) + '\\n');
const id = resumed ?? require('node:crypto').randomUUID();
appendFileSync(join(place, id + '.jsonl'), '{}\\n');
say({ type: 'system', subtype: 'init', session_id: id, model: 'claude-opus-5-6', permissionMode: after('--permission-mode') });
const answer = join(process.env.HOME, 'answer.txt');
say({ type: 'result', subtype: 'success', is_error: false, session_id: id, result: existsSync(answer) ? readFileSync(answer, 'utf8') : 'Done.' });
`;

const asks = 'Rule: one short sentence in the user\'s language | the user\'s own words it rests on, copied exactly';

function board() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-corrections-'))), script = join(root, 'claude.cjs'), checkout = join(root, 'checkout'), path = join(root, 'project');
  onTestFinished(() => removeFolder(root));
  for (const folder of [checkout, path]) mkdirSync(folder);
  hideInstalledPrograms(root);
  vi.stubEnv('CLAUDE_CONFIG_DIR', '');
  onTestFinished(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  writeFileSync(script, program);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite')), runner = new SessionRunner(store, () => undefined, () => undefined, null, null, async () => true);
  onTestFinished(async () => { runner.dispose(); await new Promise(resolve => setTimeout(resolve, 200)); store.close(); });
  const project = store.createProject({ name: 'Garden', path });
  const agent = store.saveAgent({ name: 'Synthetic Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const column = store.createColumn({ projectId: project.id, name: 'Building', agentId: agent.id });
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Show prices', description: 'Every seed has a price.' });
  vi.spyOn(worktrees, 'ensureCardWorktree').mockImplementation((db, cardId) => {
    if (!db.cardWorktree(cardId)) db.saveCardWorktree({ projectId: project.id, cardId, path: checkout, sourceRoot: root, branch: 'test' });
    return { cwd: checkout, path: checkout, branch: 'test' };
  });
  const ended = async (id: string) => {
    await vi.waitFor(() => { expect(store.session(id).state).not.toBe('running'); expect(runner.hasPendingSessionCapture(id)).toBe(false); }, { interval: 20 });
    return store.session(id);
  };
  const key = { projectId: project.id, cardId: card.id, agentId: '' };
  return {
    store, runner, project, agent, column, card,
    says: (text: string) => writeFileSync(join(root, 'answer.txt'), text),
    starts: () => existsSync(join(root, 'starts.jsonl')) ? readFileSync(join(root, 'starts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { prompt: string; resumed: string | null }) : [],
    start: (more: { prompt?: string } = {}) => ended(runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, ...more }).id),
    write: (text: string) => {
      const { token, route, checkout: folder, agentId } = cardConversation(store, runner, key);
      return ended(sendCardMessage(store, runner, { ...key, agentId, token, route, text, useWorktree: folder === 'worktree' }).sessionId!);
    },
    suggestions: () => openRuleSuggestions(store, project.id),
  };
}

it('makes a draft of what the person corrects, without a call of its own, and only a rule once they accept it', async () => {
  const f = board();
  await f.start();
  expect(f.starts()[0]!.prompt).not.toContain('Rule:');

  f.says('The prices show euros now.\n\nRule: Preise stehen immer in Euro. | Preise bitte immer in Euro\n\nHandoff\nNew: Prices show euros.');
  const run = await f.write('Das passt nicht. Preise bitte immer in Euro!');
  expect(f.starts()).toHaveLength(2);
  expect(f.starts()[1]!.prompt).toBe(`New message from the user on this card:\nDas passt nicht. Preise bitte immer in Euro!\n\n${f.starts()[1]!.prompt.split('\n\n').slice(1).join('\n\n')}`);
  expect(f.starts()[1]!.prompt).toContain(asks);
  expect(f.starts()[1]!.prompt).not.toContain('Parts of the task have changed');
  expect(f.suggestions()).toMatchObject([{ body: 'Preise stehen immer in Euro.', words: 'Preise bitte immer in Euro', source: 'message', cardId: f.card.id }]);
  expect(f.store.db.prepare('SELECT session_id FROM rule_suggestions').pluck().get()).toBe(run.id);
  // Neither the person nor the next agent reads the line a second time.
  expect(runHandoffs(f.store, { projectId: f.project.id, cardId: f.card.id })[0]!.notes).toMatchObject({ new: 'Prices show euros.' });
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM session_local_reports').all())).not.toContain('Rule:');

  const next = f.store.createCard({ projectId: f.project.id, columnId: f.column.id, title: 'Show a shop' }), preview = () => f.runner.previewStart({ cardId: next.id, agentId: f.agent.id, mode: 'one-shot' }).text;
  expect(preview()).not.toContain('Preise');
  decideRuleSuggestion(f.store, { projectId: f.project.id, id: f.suggestions()[0]!.id, accept: true });
  expect(preview()).toContain('Project rules from the user:\n- Preise stehen immer in Euro.');
});

it('asks once in a conversation and still listens to the next message', async () => {
  const f = board();
  await f.start();
  await f.write('Bitte grün statt rot.');
  f.says('Bigger now.\nRule: Knöpfe sind immer groß. | alle Knöpfe immer groß');
  await f.write('Und alle Knöpfe immer groß machen.');
  expect(f.starts()[1]!.prompt).toContain(asks);
  expect(f.starts()[2]!.prompt).toBe('New message from the user on this card:\nUnd alle Knöpfe immer groß machen.');
  expect(f.suggestions()).toMatchObject([{ body: 'Knöpfe sind immer groß.' }]);
});

it('believes no words the person did not write, and takes no rule from a first run', async () => {
  const f = board();
  f.says('Done.\nRule: Alles ist blau. | alles immer blau');
  await f.start({ prompt: 'Mach alles immer blau.' });
  expect(f.suggestions()).toEqual([]);
  await f.write('Die Schrift ist zu klein.');
  expect(f.suggestions()).toEqual([]);
  expect(listReviewRules(f.store, f.project.id)).toEqual([]);
});

it('hears a correction in a new start, in the reason of a change and in a comment on the changes', async () => {
  const f = board(), text = () => f.runner.previewStart({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true }).text;
  await f.start({ prompt: 'Baue die Preise.' });
  expect(text()).not.toContain(asks);
  expect(f.runner.previewStart({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', directCardStart: true, prompt: 'Nimm nie wieder Dollar.' })).toMatchObject({ text: expect.stringContaining(asks), parts: expect.arrayContaining([expect.objectContaining({ id: 'corrections' })]) });

  const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  confirmTaskRevision(f.store, { projectId: f.project.id, cardId: f.card.id, title: 'Show prices', description: 'Every seed has a price in euros.', reason: 'Wir zeigen nie Dollar', expectedContentRevision: revision });
  expect(text()).toContain(asks);
  f.says('Euros now.\nRule: Dollar kommt nirgends vor. | Wir zeigen nie Dollar');
  await f.start();
  expect(f.suggestions()).toMatchObject([{ body: 'Dollar kommt nirgends vor.', source: 'change' }]);

  f.store.db.prepare(`INSERT INTO review_comments (id, card_id, fingerprint, file_path, side, line, body, created_at) VALUES (?, ?, 'x', 'shop.ts', 'new', 3, 'Keine Zahlen ohne Einheit', ?)`)
    .run(randomUUID(), f.card.id, new Date(Date.now() + 1_000).toISOString());
  f.says('Units everywhere.\nRule: Jede Zahl hat eine Einheit. | keine Zahlen ohne Einheit');
  await f.write('Schau dir meinen Kommentar an.');
  expect(f.suggestions()[0]).toMatchObject({ body: 'Jede Zahl hat eine Einheit.', source: 'comment' });
});

it('leaves an agent alone that only reads', async () => {
  const f = board();
  await f.start();
  const rules = phaseRules(f.store, f.column.id);
  setPhaseRules(f.store, { projectId: f.project.id, columnId: f.column.id, rules: { ...rules, access: 'read-only' }, expected: rules });
  expect(f.runner.previewStart({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', directCardStart: true, prompt: 'Nimm nie wieder Dollar.' }).text).not.toContain('Rule:');
});

it('also comes through the local tool of an agent in a terminal, which learns when the words are not there', async () => {
  const f = board(), bridge = new AgentCardMetadataBridge(f.store, () => undefined, 0, undefined, undefined, (sessionId, found) => f.runner.noteRules(sessionId, found));
  await bridge.start();
  onTestFinished(() => bridge.close());
  await f.start();
  const session = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
  const post = async (body: unknown) => {
    const env = bridge.environment(session.id), answer = await fetch(env.BRANCHLOOM_AGENT_QUESTION_URL!, { method: 'POST', headers: { authorization: `Bearer ${env.BRANCHLOOM_AGENT_QUESTION_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() as Record<string, unknown> };
  };
  const rules = [{ rule: 'Nie Dollar zeigen.', words: 'nie wieder Dollar' }];
  expect(await post({ rules })).toMatchObject({ status: 409 });
  f.runner.listenForRules(session.id, 'Nimm nie wieder Dollar.');
  expect(await post({ rules: [{ rule: 'Nie Franken.', words: 'nie wieder Franken' }] })).toMatchObject({ status: 409, body: { error: expect.stringContaining('Copy them exactly') } });
  expect(await post({ rules, question: 'x' })).toMatchObject({ status: 409 });
  expect(await post({ rules })).toMatchObject({ status: 200, body: { rules: 1 } });
  expect(await post({ rules })).toMatchObject({ status: 200, body: { rules: 0 } });
  expect(f.suggestions()).toMatchObject([{ body: 'Nie Dollar zeigen.', source: 'message' }]);
});
