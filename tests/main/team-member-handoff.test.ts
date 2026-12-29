import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { changeCardWait } from '../../src/main/card-waits';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { requestedHandoff } from '../../src/main/run-handoff';
import { composeStart } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import type { RunLook } from '../../src/main/team-chat-agent';
import { seenPredecessorCode } from '../../src/main/team-predecessor-code';
import { memberStartParts } from '../../src/main/team-start-package';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { runLocalMemberProcess, runTeamMemberWorker, type ChatReport } from '../../src/main/team-member-worker';
import type { MemberRework } from '../../src/main/team-rework';
import { changeMemberRunNotes } from '../../src/main/team-run-notes';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { AgentPreset } from '../../src/shared/types';
import type { StartPackagePreview, StartPartChoice } from '../../src/shared/start-package';
import type { TeamFinishedCard } from '../../src/shared/team-finished-card';
import type { StartPictures } from '../../src/main/card-feedback';
import type { FoundNeed } from '../../src/shared/creations';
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
  const answers = (text: string, more = '', write = true) => writeFileSync(script, `const fs = require('node:fs');
    fs.writeFileSync(${JSON.stringify(received)}, process.argv.at(-1)); ${write ? "fs.writeFileSync('stops.ts', 'done');" : ''} ${more} process.stdout.write(${JSON.stringify(text)});`);
  answers(report);
  const commitStops = () => answers(report, `const run = (...args) => require('node:child_process').execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
    run('add', 'stops.ts'); run('commit', '-qm', 'Haltestellen');`);
  const release = async (target: string, commit: string) => {
    git('merge', '-q', '--no-edit', commit);
    f.store.moveCard({ id: f.card.id, columnId: f.store.snapshot(f.projectId).columns.find((item) => item.name === 'Done')!.id });
    const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
    await f.client().releaseTeamCards({ ...f.scope, cardId: f.card.id, expectedRevision: revision, cardIds: [target], released: true });
    answers('Nichts zu tun.', '', false);
  };
  const profile = (kind: AgentPreset['kind']) => device.saveAgent({ name: 'Synthetic', kind, command: process.execPath,
    args: kind === 'custom' ? [script, '{prompt}'] : [script], model: null, enabled: true });
  const start = async (who: typeof f.editor, more: { kind?: AgentPreset['kind']; leaveOut?: StartPartChoice[]; cardId?: string; beforeClaim?: () => void;
    onPreview?: (preview: StartPackagePreview) => void; acceptApart?: true;
    afterClaim?: () => Promise<void>; confirmed?: true; chat?: true; creations?: StartPictures; rework?: MemberRework } = {}) => {
    // Keep the real loopback transport. Record only the error category lost at the client boundary.
    const failures: string[] = [];
    const remote = f.client(who, async (url, init) => {
      try { return await fetch(url, init); }
      catch (error) {
        const cause = error instanceof Error ? error.cause : undefined;
        const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
        failures.push([init?.method, error instanceof Error ? error.name : 'fetch', code].filter(Boolean).join(' '));
        throw error;
      }
    });
    const agent = profile(more.kind ?? 'claude'), cardId = more.cardId ?? f.card.id;
    const input = { workspaceId: f.scope.workspaceId, projectId: f.projectId, cardId, ...(more.leaveOut && { leaveOut: more.leaveOut }),
      expectedRevision: f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number };
    const preview = await previewMemberStart(device, remote, { ...input, expectedMemberId: who.member.id, agentId: agent.id }, async () => undefined, async () => checkoutPath, async () => more.chat === true);
    if (preview) more.onPreview?.(preview);
    const said: ChatReport[] = [], missing: FoundNeed[] = [], watched: { runId: string; look: () => RunLook; over: boolean }[] = [];
    const send = vi.spyOn(remote, 'reportMemberRun'), claim = remote.claimMemberRun.bind(remote);
    const briefs = vi.spyOn(remote, 'cardBrief'), onStartPackage = vi.fn();
    remote.claimMemberRun = async request => {
      more.beforeClaim?.();
      const reply = await claim(request);
      await more.afterClaim?.();
      briefs.mockClear();
      return reply;
    };
    const result = await runTeamMemberWorker({ ...input, remote, onStartPackage,
      ...(more.confirmed && { expectedMemberTask: more.acceptApart ? preview!.memberApartTask! : preview!.memberTask ?? 'not-authorized' }),
      deviceId: randomUUID(), mutationId: randomUUID(), checkoutPath, worktreeBase: join(root, 'worktrees'), agent, rework: more.rework,
      ...(more.chat && { chat: more.chat }), onReport: value => { said.push(value); },
      ...(more.creations && { creations: more.creations, onMissing: (found: FoundNeed[]) => { missing.push(...found); } }),
      watch: (runId, look) => { watched.push({ runId, look, over: false }); const item = watched.at(-1)!; return () => { item.over = true; }; } })
      .catch(error => {
        if (failures.length) throw new Error('Worker loopback fetch failed (' + failures.join(', ') + ')', { cause: error });
        throw error;
      });
    // Check dispatch and delivery before reading a possibly absent or stale file. Tests
    // that change the evidence after the claim check the resulting state individually.
    expect(failures, 'Worker loopback fetch failures').toEqual([]);
    expect(result).toMatchObject({ reportConfirmed: true, ...(!more.afterClaim && { state: 'succeeded', exitCode: 0 }) });
    const checkedReports = briefs.mock.calls.length;
    const task = (await remote.cardBrief({ ...input, expectedMemberId: who.member.id, withTask: true }))!.task!;
    return { result, checkedReports, onStartPackage, preview: preview!, text: readFileSync(received, 'utf8'), sent: send.mock.calls.at(-1)![0], left: task.previous, said, missing, watched };
  };
  return { ...f, git, checkoutPath, answers, start, commitStops, release };
}

it.each(['completed', 'reopened'] as const)('requires fresh consent when a previewed card is %s before reservation', async state => {
  const f = await fixture(), id = f.card.id;
  const onPreview = vi.fn(() => {
    f.store.setCardCompleted({ id, completed: true });
    if (state === 'reopened') f.store.setCardCompleted({ id, completed: false });
  });
  await expect(f.start(f.editor, { confirmed: true, onPreview })).rejects.toThrow('Prüfe die Vorschau erneut');
  expect(onPreview).toHaveBeenCalledOnce();
  expect(await f.client().memberRunForCard({ ...f.scope, cardId: id })).toBeNull();
  const fresh = await f.start(f.editor, { confirmed: true });
  expect(fresh.result.state).toBe('succeeded');
  expect(fresh.text).toBe(fresh.preview.text);
  expect(Boolean(f.store.card(id).completedAt)).toBe(state === 'completed');
}, 30_000);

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

  const next = await f.start(f.admin, { confirmed: true });
  expect(next.result.state).toBe('succeeded');
  expect(next.checkedReports).toBe(1);
  expect(next.preview.parts.map((part) => part.id)).toEqual(['title', 'description', 'previous', 'report']);
  expect(next.text).toBe(next.preview.text);
  expect(next.text).toContain('Its changes are only in this folder if someone took them over.');
  expect(next.text).toContain('- New: Haltestellen stehen auf der Karte.');
  expect(next.text).toContain('- Files: stops.ts');
}, 30_000);

it.each(['deletion', 'correction', 'predecessor deletion'] as const)(
  'requires a fresh decision after %s of shared words during dispatch', async change => {
    const f = await fixture();
    if (change === 'predecessor deletion') f.commitStops();
    const first = await f.start(f.editor);
    expect(first.left).toMatchObject({ notes: { new: 'Haltestellen stehen auf der Karte.' },
      git: { committed: change === 'predecessor deletion', files: ['stops.ts'] } });
    const target = change === 'predecessor deletion' ? f.create('Tarife') : f.card;
    if (target.id !== f.card.id) {
      changeCardWait(f.store, { cardId: target.id, prerequisiteCardId: f.card.id, waits: true });
      await f.release(target.id, first.left!.git!.head);
    }
    const blocked = await f.start(f.admin, { cardId: target.id, ...(target.id === f.card.id && { confirmed: true as const }),
      afterClaim: async () => {
        if (change === 'correction') {
          expect(changeMemberRunNotes(f.store.db, f.projectId, first.result.runId,
            { new: 'Different route.', checked: '', use: '', open: '' })).toBe(true);
        } else await f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: first.result.runId });
      } });
    expect(blocked.preview.text).toContain('Haltestellen stehen auf der Karte.');
    expect(blocked.checkedReports).toBe(1);
    expect(blocked.result).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null,
      startError: expect.stringContaining('Prüfe die Vorschau erneut') });
    expect(blocked.onStartPackage).not.toHaveBeenCalled();
    expect(blocked.text).toBe(first.text);
    expect(JSON.stringify(blocked.sent)).not.toMatch(/Haltestellen|Different route/);
    if (target.id === f.card.id) {
      const fresh = await f.start(f.admin, { confirmed: true });
      expect(fresh.result.state).toBe('succeeded');
      expect(fresh.text).toBe(fresh.preview.text);
      expect(fresh.text).not.toContain('Haltestellen stehen auf der Karte.');
      if (change === 'correction') expect(fresh.text).toContain('Different route.');
    }
  }, 30_000);

it('stops before starting when a predecessor without notes loses permission during dispatch', async () => {
  const f = await fixture();
  f.answers('Nichts zu tun.', '', false);
  const first = await f.start(f.editor);
  expect(first.sent).toMatchObject({ state: 'succeeded', changedPaths: [], handoff: { notes: null } });
  const next = f.create('Tarife');
  changeCardWait(f.store, { cardId: next.id, prerequisiteCardId: f.card.id, waits: true });
  const blocked = await f.start(f.admin, { cardId: next.id, confirmed: true, afterClaim: async () => {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
    expect(await f.client().memberRunForCard({ ...f.scope, cardId: next.id }))
      .toMatchObject({ state: 'dispatching', stopRequestedAt: null });
  } });
  expect(blocked.preview.parts).toContainEqual(expect.objectContaining({ id: 'predecessors', count: 1 }));
  expect(blocked.checkedReports).toBe(1);
  expect(blocked.result).toMatchObject({ state: 'failed', reportConfirmed: true, exitCode: null,
    changedPaths: [], startError: expect.stringContaining('Prüfe die Vorschau erneut') });
  expect(blocked.onStartPackage).not.toHaveBeenCalled();
  expect(blocked.text).toBe(first.text);
}, 30_000);

it('does not recall a withdrawn report that was left out of the confirmed prompt', async () => {
  const f = await fixture(), first = await f.start(f.editor);
  const next = await f.start(f.admin, { confirmed: true, leaveOut: ['previous'],
    afterClaim: () => f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: first.result.runId }) });
  expect(next.checkedReports).toBe(0);
  expect(next.result.state).toBe('succeeded');
  expect(next.text).toBe(next.preview.text);
  expect(next.text).not.toContain('Haltestellen stehen auf der Karte.');
}, 30_000);

it('hands the last words of an agent to the team chat only for a card from there', async () => {
  const f = await fixture();
  expect(await f.start(f.editor)).toMatchObject({ said: [], watched: [] });
  f.answers(report + '\nQuestion: Auch die Nachtlinien?');
  const { text, preview, said, watched, result } = await f.start(f.editor, { chat: true });
  // As long as it goes on, somebody can look at it.
  expect(watched).toEqual([{ runId: result.runId, look: expect.any(Function), over: true }]);
  expect(watched[0]!.look()).toEqual({ output: expect.stringContaining('Auch die Nachtlinien?'), sign: { at: expect.any(Number), command: null } });
  expect(text).toBe(preview.text);
  expect(text).toContain('The first line under New also goes to the team chat.');
  expect(said).toEqual([{ result: 'Haltestellen stehen auf der Karte.', question: 'Auch die Nachtlinien?' }]);
  f.answers('Ich bin fertig.');
  expect((await f.start(f.editor, { chat: true })).said).toEqual([{ result: null, question: null }]);
}, 30_000);

it('looks up on this device what the agent of a card from the chat shows for each point', async () => {
  const f = await fixture();
  f.store.updateCard({ id: f.card.id, description: 'Haltestellen auf der Karte.\n\nFertig, wenn:\n- Die Haltestellen stehen da.\n- Die Tests laufen durch.\n- Umlaute gehen.' });
  f.answers(`Fertig.

Proof
1 | shown | file stops.ts | done
2 | shown | command npm test | 12 passed
3 | open | Dafür fehlen mir Beispiele.

${report.slice(report.indexOf('Handoff'))}`);
  const { text, preview, said, left } = await f.start(f.editor, { chat: true });
  expect(text).toBe(preview.text);
  expect(text).toContain('This card is done when:\n1. Die Haltestellen stehen da.\n2. Die Tests laufen durch.\n3. Umlaute gehen.');
  expect(said).toEqual([{ result: 'Haltestellen stehen auf der Karte.', question: null, points: [
    expect.objectContaining({ text: 'Die Haltestellen stehen da.', state: 'shown', source: 'file', where: 'stops.ts' }),
    // It ran no command here.
    expect.objectContaining({ text: 'Die Tests laufen durch.', state: 'unproven', source: 'command' }),
    expect.objectContaining({ text: 'Umlaute gehen.', state: 'open', words: 'Dafür fehlen mir Beispiele.' })] }]);
  // The next agent gets the handoff as before, without the list.
  expect(left!.notes).toMatchObject({ new: 'Haltestellen stehen auf der Karte.', open: 'Umlaute.' });
  expect(JSON.stringify(left)).not.toContain('| shown |');
  // Nothing is finished as long as its question is open.
  f.answers(`Proof\n1 | shown | file stops.ts | done\n\n${report.slice(report.indexOf('Handoff'))}\nQuestion: Auch die Nachtlinien?`);
  expect((await f.start(f.editor, { chat: true })).said).toEqual([{ result: 'Haltestellen stehen auf der Karte.', question: 'Auch die Nachtlinien?' }]);
  // Outside of the chat nobody is asked.
  expect((await f.start(f.editor)).text).not.toContain('This card is done when');
}, 30_000);

it.each([true, false])('does not credit a chat reply for an unchanged line from the question, committed=%s', async committed => {
  const f = await fixture(), question = 'Auch die Nachtlinien?';
  f.store.updateCard({ id: f.card.id, description: 'Haltestellen auf der Karte.\n\nFertig, wenn:\n- Die Haltestellen stehen da.' });
  f.answers(report + '\nQuestion: ' + question, committed ? `const run = (...args) => require('node:child_process').execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
    run('add', 'stops.ts'); run('commit', '-qm', 'Haltestellen');` : '');
  const first = await f.start(f.editor, { chat: true });
  expect(first.said[0]?.question).toBe(question);
  const from = { folder: first.result.worktreePath, base: f.git('rev-parse', 'HEAD'), ownBase: false };
  const rework = { points: [], runId: first.result.runId, from, answer: { question, text: 'Ja.' } };
  f.answers('Proof\n1 | shown | file stops.ts | done\n\n' + report.slice(report.indexOf('Handoff')), '', false);
  const next = await f.start(f.editor, { chat: true, rework });
  expect(next.result.state).toBe('succeeded');
  expect(next.said[0]?.points).toMatchObject([{ state: 'unproven', source: 'file' }]);
  expect(next.result.changedPaths).toEqual(['stops.ts']);
  expect(next.left?.git).toMatchObject({ files: ['stops.ts'], committed, dirty: !committed });
}, 30_000);

it('tells the next agent whether the commit of the earlier run is in its folder', async () => {
  const f = await fixture();
  f.commitStops();
  const { left } = await f.start(f.editor);
  expect(left!.git).toMatchObject({ committed: true, dirty: false });
  const short = left!.git!.head.slice(0, 10);
  f.answers('Nichts zu tun.');
  expect((await f.start(f.admin)).text).toContain(`commit ${short}, not in this folder`);
  f.git('merge', '-q', '--no-edit', left!.git!.head);
  const later = await f.start(f.admin);
  expect(later.text).toBe(later.preview.text);
}, 30_000);

it('gives the agent of the next card the result, with the state of the code as this device knows it', async () => {
  const f = await fixture();
  f.commitStops();
  const first = await f.start(f.editor), commit = first.left!.git!.head;
  const next = f.create('Tarife');
  changeCardWait(f.store, { cardId: next.id, prerequisiteCardId: f.card.id, waits: true });
  f.answers('Nichts zu tun.');
  const checked = vi.fn<(preview: StartPackagePreview) => void>();
  await expect(f.start(f.admin, { cardId: next.id, confirmed: true, onPreview: checked })).rejects.toThrow('Änderungen der Vorgänger');
  expect(checked).toHaveBeenCalledOnce();
  const without = checked.mock.calls[0]![0];
  expect(without.memberTask).toBeUndefined();
  expect(without.memberApartTask).toMatch(/^[a-f0-9]{64}$/);
  expect(without.missingCode).toEqual([{ cardId: f.card.id, title: 'Route', reason: 'apart', accepted: false }]);
  expect(without.text).toContain(`- Route: finished ${new Date().toISOString().slice(0, 10)}, commit ${commit.slice(0, 10)}, not in this folder.\n  New: Haltestellen stehen auf der Karte.`);
  expect(await f.client().memberRunForCard({ ...f.scope, cardId: next.id })).toBeNull();

  const missing = await f.start(f.admin, { cardId: next.id, confirmed: true, acceptApart: true });
  expect(missing.text).toContain('not in this folder.');
  expect(missing.result.state).toBe('succeeded');
  await f.release(next.id, commit);
  const merged = await f.start(f.admin, { cardId: next.id });
  expect(merged.text).toBe(merged.preview.text);
  expect(merged.preview.missingCode).toEqual([]);
  expect(merged.text).toContain(`commit ${commit.slice(0, 10)}, included in this folder.`);
  const skipped = await f.start(f.admin, { cardId: next.id, leaveOut: ['predecessors'] });
  expect(skipped.checkedReports).toBe(0);
  expect(skipped.text).not.toContain('Haltestellen');
}, 60_000);

it('starts with what the earlier card says at the claim, not at the reservation', async () => {
  const f = await fixture();
  f.commitStops();
  const first = await f.start(f.editor);
  const next = f.create('Tarife');
  changeCardWait(f.store, { cardId: next.id, prerequisiteCardId: f.card.id, waits: true });
  await f.release(next.id, first.left!.git!.head);
  const id = first.result.runId;
  const { result, text } = await f.start(f.admin, { cardId: next.id, beforeClaim: () => {
    expect(changeMemberRunNotes(f.store.db, f.projectId, id, { new: 'Korrigiert.', use: '', checked: '', open: '' })).toBe(true);
  } });
  expect(result.state).toBe('succeeded');
  expect(text).toContain('Report corrected by a person of the team.\n  New: Korrigiert.');
  expect(text).not.toContain('Haltestellen');
}, 30_000);

it('looks into its own folder when the team server has no Git history', async () => {
  const f = await fixture();
  const head = f.git('rev-parse', 'HEAD');
  const start = async (git: object, at = head) => {
    const folder = { path: f.checkoutPath, at }, predecessors: TeamFinishedCard[] = [{ cardId: f.card.id, title: 'Route', done: 'run', at: '2026-12-01T10:00:00.000Z', changed: false, corrected: false, notes: null,
      git: { head, committed: true, dirty: false, files: ['stops.ts'], fileCount: 1, ...git }, code: { commit: head, reason: 'unknown' } }];
    return composeStart(memberStartParts({ title: 'Tarife', description: '', folder, seen: await seenPredecessorCode(f.client(), f.scope, predecessors, folder),
      task: { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '', predecessors } }));
  };
  expect(await start({})).toMatchObject({ missingCode: [], text: expect.stringContaining(`commit ${head.slice(0, 10)}, included in this folder.`) });
  for (const open of [{ dirty: true }, { committed: false }, { head: 'c'.repeat(40) }]) expect((await start(open)).missingCode).toMatchObject([{ reason: 'unknown' }]);
  f.git('commit', '-q', '--allow-empty', '-m', 'Danach');
  expect((await start({ head: f.git('rev-parse', 'HEAD') })).missingCode).toMatchObject([{ reason: 'held' }]);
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

it('names what is still missing apart from the handoff', async () => {
  const f = await fixture(), creations: StartPictures = { part: { id: 'creations', text: 'Synthetic material' }, args: [] };
  f.answers(report.replace('Handoff\n', 'Missing: sound | Explosion | stops.ts\n\nHandoff\n').replace('Open: Umlaute.', 'Open: Umlaute.\nMissing: model | Truhe'));
  const run = await f.start(f.editor, { creations });
  expect(run.text).toContain('Synthetic material');
  expect(run.missing).toEqual([{ kind: 'sound', name: 'Explosion', place: 'stops.ts' }, { kind: 'model', name: 'Truhe' }]);
  expect(run.left).toMatchObject({ notes: { open: 'Umlaute.' } });
  // A card from the chat shows its points as well, and neither list ends up in the other.
  f.store.updateCard({ id: f.card.id, description: 'Fertig, wenn:\n- Die Haltestellen stehen da.' });
  f.answers(report.replace('Handoff\n', 'Proof\n1 | shown | file stops.ts | done\nMissing: sound | Explosion | stops.ts\n\nHandoff\n'));
  const both = await f.start(f.editor, { creations, chat: true });
  expect(both.missing).toEqual([{ kind: 'sound', name: 'Explosion', place: 'stops.ts' }]);
  expect(both.said).toEqual([{ result: 'Haltestellen stehen auf der Karte.', question: null, points: [expect.objectContaining({ text: 'Die Haltestellen stehen da.', state: 'shown', where: 'stops.ts' })] }]);
}, 30_000);
