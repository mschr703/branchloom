import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { codexUsageLevel, leftOver, ownCodexUsage } from '../../src/main/codex-usage-level';
import { recordSessionLaunch, captureRunGit } from '../../src/main/session-evidence';
import { recordSessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';

const A = '01a2a27e-6208-7ac1-a60d-7c167851d8b3', B = '01a2a27e-6208-7ac1-a60d-7c167851d8b4';
const at = (time: string) => `2026-12-01T${time}.000Z`;
const seconds = (time: string) => Date.parse(at(time)) / 1000;
const event = (time: string, payload: object) => JSON.stringify({ timestamp: at(time), type: 'event_msg', payload });
const usage = (time: string, percent: number, limits: object = {}) => event(time, { type: 'token_count', info: null, rate_limits: { limit_id: 'codex',
  primary: { used_percent: percent, window_minutes: 300, resets_at: seconds('15:44:00') },
  secondary: { used_percent: 41, window_minutes: 10_080, resets_at: seconds('15:44:00') + 4 * 86_400 }, plan_type: 'pro', ...limits } });

/** A record in the form of the real CLI, shortened to the lines that matter. */
function record(home: string, id: string, cwd: string, begun: string, lines: string[]) {
  const folder = join(home, 'sessions', '2026', '12', '01'), file = join(folder, `rollout-2026-12-01T10-00-00-${id}.jsonl`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, [JSON.stringify({ timestamp: begun, type: 'session_meta', payload: { id, cwd, timestamp: begun, source: 'cli' } }), ...lines].join('\n') + '\n');
  return file;
}
function folder(name: string) {
  const home = mkdtempSync(join(tmpdir(), `branchloom-codex-${name}-`));
  onTestFinished(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  return home;
}
function records(...lines: string[]) {
  const home = folder('level');
  record(home, A, home, at('10:00:00'), lines);
  return (conversation: string) => codexUsageLevel({ conversation, since: at('10:00:00') }, { home });
}

it('takes the newest reading of a conversation, also after a normal end', async () => {
  const read = records(usage('12:00:00', 10), usage('12:30:00', 20), event('12:30:01', { type: 'task_complete', last_agent_message: 'Fertig.' }));
  expect(await read(A)).toEqual({ measuredAt: at('12:30:00'), windows: [
    { usedPercent: 20, minutes: 300, resetsAt: at('15:44:00') }, { usedPercent: 41, minutes: 10_080, resetsAt: '2026-12-05T15:44:00.000Z' }] });
  expect(await read(B)).toBeNull();
});

it('knows nothing without a reading and never believes a text or the limit of a single model', async () => {
  expect(await records(event('12:00:00', { type: 'token_count', info: null, rate_limits: null }))(A)).toBeNull();
  expect(await records(usage('12:00:00', 10, { limit_id: 'codex_other' }))(A)).toBeNull();
  expect(await records(JSON.stringify({ timestamp: at('12:00:00'), type: 'response_item', payload: { type: 'token_count', text: usage('12:00:00', 5) } }),
    '{"timestamp":"2026-12-01T11', JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 1 } } } }))(A)).toBeNull();
});

it('passes on only the rest in percent and only as long as the window still runs', () => {
  const windows = [{ usedPercent: 37.4, minutes: 300, resetsAt: at('15:44:00') }, { usedPercent: 104, minutes: 10_080, resetsAt: '2026-12-05T15:44:00.000Z' }];
  const level = { measuredAt: at('12:00:00'), windows };
  expect(leftOver(level, Date.parse(at('13:00:00')))).toEqual({ measuredAt: at('12:00:00'), windows: [
    { leftPercent: 62, minutes: 300, resetsAt: at('15:44:00') }, { leftPercent: 0, minutes: 10_080, resetsAt: '2026-12-05T15:44:00.000Z' }] });
  expect(leftOver(level, Date.parse(at('15:44:00')))!.windows).toHaveLength(1);
  expect(leftOver(level, Date.parse('2026-12-06T00:00:00.000Z'))).toBeNull();
  // Without a time nobody can tell when the value ends to be true.
  expect(leftOver({ measuredAt: at('12:00:00'), windows: [{ usedPercent: 10, minutes: 300, resetsAt: null }] }, Date.parse(at('12:00:01')))).toBeNull();
  expect(leftOver(null, 0)).toBeNull();
});

it('finds the conversations of interactive runs on this device and never another one', async () => {
  const home = folder('own'), work = join(home, 'work'), other = join(home, 'other');
  const store = new StudioStore(join(home, 'studio.sqlite'));
  onTestFinished(() => { store.close(); vi.unstubAllEnvs(); });
  vi.stubEnv('CODEX_HOME', home);
  const read = ownCodexUsage(store.db), left = async () => (await read())?.windows[0]!.leftPercent;
  const reading = (percent: number, ago: number) => JSON.stringify({ timestamp: new Date(Date.now() - ago).toISOString(), type: 'event_msg',
    payload: { type: 'token_count', rate_limits: { primary: { used_percent: percent, window_minutes: 300, resets_at: Math.ceil(Date.now() / 1000) + 3600 } } } });
  const project = store.createProject({ name: 'Beispiel', path: home });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const agentId = store.agents().find(agent => agent.kind === 'codex')!.id;
  const run = (cwd: string, input: object = {}) => {
    const card = store.createCard({ projectId: project.id, columnId, title: 'Karte' });
    const { id } = store.createSession({ cardId: card.id, agentId, ...input });
    recordSessionProcess(store.db, { sessionId: id, pid: null, executable: 'codex', cwd, spawnedAt: new Date().toISOString() });
    return id;
  };
  record(home, B, other, new Date().toISOString(), [reading(90, 0)]);
  expect(await left()).toBeUndefined();
  run(other, { codexEphemeral: true });
  expect(await left()).toBeUndefined();
  // The terminal never names the conversation. The folder and the time of the run prove it.
  const first = run(work);
  const file = record(home, A, work, new Date().toISOString(), [reading(30, 60_000)]);
  expect(await left()).toBe(70);
  record(home, A, work, new Date().toISOString(), [reading(30, 60_000), reading(45, 30_000)]);
  expect(await left()).toBe(55);
  store.finishSession(first, 'exited', 0);
  expect(await left()).toBe(55);
  // The record of an ended run does not change any more, so it is not searched again every minute.
  rmSync(file);
  expect(await left()).toBe(55);
  // A newer run knows its conversation and has the newer reading.
  const secondAgent = store.saveAgent({ name: 'Changeable', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const second = run(other, { codexThreadId: B, agentId: secondAgent.id });
  recordSessionLaunch(store, { sessionId: second, agentName: secondAgent.name, agentKind: 'codex', mode: 'interactive',
    configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none', git: captureRunGit(other, 'project') });
  expect(await left()).toBe(10);
  store.finishSession(second, 'exited', 0);
  store.saveAgent({ ...secondAgent, kind: 'claude', command: 'claude' });
  expect(await left()).toBe(10);
  expect((await ownCodexUsage(store.db)())?.windows[0]?.leftPercent).toBe(10);
});
