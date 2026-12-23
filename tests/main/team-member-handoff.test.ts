import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { requestedHandoff } from '../../src/main/run-handoff';
import { StudioStore } from '../../src/main/store';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { runLocalMemberProcess, runTeamMemberWorker } from '../../src/main/team-member-worker';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { AgentPreset } from '../../src/shared/types';
import type { StartPartChoice } from '../../src/shared/start-package';
import { teamCardFixture } from './team-card-fixture';

const report = 'Fertig.\n\nHandoff\nNew: Haltestellen stehen auf der Karte.\nUse: stops.ts, höchstens 40.\nChecked: npm test, grün.\nOpen: Umlaute.';

/** The team server with two members, each on an own device. The agent is a synthetic script that changes a file and answers. */
async function fixture() {
  const f = await teamCardFixture();
  for (const who of [f.editor, f.admin]) setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, who.member.id, 'start_agent', true);
  const checkoutPath = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: checkoutPath, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-handoff-'));
  const device = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => { device.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const received = join(root, 'received.txt'), script = join(root, 'synthetic-agent.cjs');
  const answers = (text: string, more = '') => writeFileSync(script, `const fs = require('node:fs');
    fs.writeFileSync(${JSON.stringify(received)}, process.argv.at(-1)); fs.writeFileSync('stops.ts', 'done'); ${more} process.stdout.write(${JSON.stringify(text)});`);
  answers(report);
  const profile = (kind: AgentPreset['kind']) => device.saveAgent({ name: 'Synthetic', kind, command: process.execPath,
    args: kind === 'custom' ? [script, '{prompt}'] : [script], model: null, enabled: true });
  const start = async (who: typeof f.editor, more: { kind?: AgentPreset['kind']; leaveOut?: StartPartChoice[] } = {}) => {
    const remote = f.client(who), agent = profile(more.kind ?? 'claude');
    const input = { workspaceId: f.scope.workspaceId, projectId: f.projectId, cardId: f.card.id, ...(more.leaveOut && { leaveOut: more.leaveOut }),
      expectedRevision: f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number };
    const preview = await previewMemberStart(device, remote, { ...input, expectedMemberId: who.member.id, agentId: agent.id }, async () => undefined, () => checkoutPath);
    const send = vi.spyOn(remote, 'reportMemberRun');
    const result = await runTeamMemberWorker({ ...input, remote, deviceId: randomUUID(), mutationId: randomUUID(), checkoutPath, worktreeBase: join(root, 'worktrees'), agent });
    const task = (await remote.cardBrief({ ...input, expectedMemberId: who.member.id, withTask: true }))!.task!;
    return { result, preview: preview!, text: readFileSync(received, 'utf8'), sent: send.mock.calls.at(-1)![0], left: task.previous };
  };
  return { ...f, git, checkoutPath, answers, start };
}

it('asks the agent for a handoff and gives it to the next run on another device', async () => {
  const f = await fixture();
  const first = await f.start(f.editor);
  expect(first.result.state).toBe('succeeded');
  expect(first.text).toBe(first.preview.text);
  expect(first.text).toContain('end your final message with a short handoff');
  expect(first.text).not.toContain('Earlier run on this card');
  expect(first.left).toMatchObject({ finished: true, notes: { new: 'Haltestellen stehen auf der Karte.', use: 'stops.ts, höchstens 40.', checked: 'npm test, grün.', open: 'Umlaute.' },
    git: { head: f.git('rev-parse', 'HEAD'), committed: false, dirty: true, files: ['stops.ts'], fileCount: 1 } });
  // Only the marked part leaves the device.
  expect(JSON.stringify(first.sent)).not.toContain('Fertig.');

  const next = await f.start(f.admin);
  expect(next.preview.parts.map((part) => part.id)).toEqual(['title', 'description', 'previous', 'report']);
  expect(next.text).toBe(next.preview.text);
  expect(next.text).toContain('Its changes are only in this folder if someone took them over.');
  expect(next.text).toContain('- New: Haltestellen stehen auf der Karte.');
  expect(next.text).toContain('- Files: stops.ts');
}, 30_000);

it('tells the next agent whether the commit of the earlier run is in its folder', async () => {
  const f = await fixture();
  f.answers(report, `const run = (...args) => require('node:child_process').execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
    run('add', 'stops.ts'); run('commit', '-qm', 'Haltestellen');`);
  const { left } = await f.start(f.editor);
  expect(left!.git).toMatchObject({ committed: true, dirty: false });
  const short = left!.git!.head.slice(0, 10);
  f.answers('Nichts zu tun.');
  expect((await f.start(f.admin)).text).toContain(`commit ${short}, not in this folder`);
  f.git('merge', '-q', '--no-edit', left!.git!.head);
  const later = await f.start(f.admin);
  expect(later.text).toBe(later.preview.text);
}, 30_000);

it('neither asks nor sends anything if the person takes the request out', async () => {
  const f = await fixture();
  const { text, sent, left, preview } = await f.start(f.editor, { leaveOut: ['report'] });
  expect(preview.left).toEqual([{ id: 'report', reason: 'chosen' }]);
  expect(text).not.toContain('handoff');
  expect(sent.handoff?.notes ?? null).toBeNull();
  expect(left).toMatchObject({ notes: null, git: { files: ['stops.ts'] } });
}, 30_000);

it('asks no custom program and keeps an answer without the marked part on the device', async () => {
  const f = await fixture();
  expect((await f.start(f.editor, { kind: 'custom' })).text).not.toContain('handoff');
  f.answers('Ich habe die Karte angepasst.');
  const { sent, left } = await f.start(f.editor);
  expect(JSON.stringify(sent)).not.toContain('angepasst');
  expect(left!.notes).toBeNull();
}, 30_000);

it('reads only the marked end of an answer and nothing that must stay private', () => {
  expect(requestedHandoff('Ich bin fertig.')).toBeNull();
  expect(requestedHandoff('{"summary":"x"}')).toBeNull();
  expect(requestedHandoff(report)).toEqual({ new: 'Haltestellen stehen auf der Karte.', use: 'stops.ts, höchstens 40.', checked: 'npm test, grün.', open: 'Umlaute.' });
  const hidden = requestedHandoff(`Handoff\nNew: Siehe ${['', 'home', 'synthetic', 'plan.txt'].join('/')} und ${['C:', 'Users', 'Synthetic', 'plan.txt'].join('\\')}\nOpen: Umlaute.`)!;
  expect(JSON.stringify(hidden)).not.toMatch(/synthetic/i);
  expect(hidden.open).toBe('Umlaute.');
  const long = requestedHandoff(`Handoff\nNew: ${'x'.repeat(3_000)}\nOpen: Umlaute.`)!;
  expect(Object.values(long).join('').length).toBeLessThanOrEqual(1_600);
  expect(long.open).toBe('Umlaute.');
});

it('takes the last message of a Codex run from its event stream, never from tool output', async () => {
  const line = (item: object) => JSON.stringify({ type: 'item.completed', item }) + '\n';
  const decoder = new CodexJsonlOutput();
  decoder.feed(line({ type: 'agent_message', text: 'Ich beginne.' }) + line({ type: 'agent_message', text: report }));
  decoder.feed(line({ type: 'command_execution', command: 'cat notes', aggregated_output: 'Handoff\nNew: aus einer Datei', status: 'completed', exit_code: 0 }));
  expect(decoder.finalMessage()).toBe(report);
  const onFinalMessage = vi.fn();
  await runLocalMemberProcess({ executable: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(line({ type: 'agent_message', text: report }))})`], cwd: process.cwd(),
    codexJson: true, onFinalMessage });
  expect(onFinalMessage).toHaveBeenCalledExactlyOnceWith(report);
});
