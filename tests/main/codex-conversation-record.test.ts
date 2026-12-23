import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { recordedCodexConversation } from '../../src/main/codex-conversation-record';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 0, 10, 12, minute, second));
const uuid = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-7${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

/** The layout and first line that codex-cli 0.179.0 wrote in a local run against a synthetic model. */
function home() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-codex-record-'));
  roots.push(root);
  const record = (digit: string, cwd: string, created: Date, touched = created, extra: object = {}) => {
    const folder = join(root, 'sessions', '2026', '01', '10');
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `rollout-2026-01-10T12-00-00-${uuid(digit)}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ timestamp: created.toISOString(), type: 'session_meta', payload: { id: uuid(digit), timestamp: created.toISOString(),
      cwd, originator: 'codex-tui', source: 'cli', base_instructions: { text: 'x'.repeat(40_000) }, ...extra } })}\n${JSON.stringify({ type: 'event_msg', payload: { private: 'content' } })}\n`);
    utimesSync(file, touched, touched);
    return file;
  };
  return { root, record };
}
const run = { cwd: '/work/station', startedAt: at(5).toISOString(), until: at(30).toISOString() };

it('finds the one conversation that this run started in its folder', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 2), at(20));
  record('b', '/work/other', at(5, 3), at(20));
  record('c', '/work/station', at(1), at(2));
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBe(uuid('a'));
});

it('refuses to choose between two conversations in the same folder', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 2), at(20));
  record('b', '/work/station', at(12), at(21));
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBeNull();
});

it('does not trust its own start when an older conversation was continued during the run', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 2), at(6));
  record('b', '/work/station', at(1), at(20));
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBeNull();
});

it('ignores conversations that began only after this run had ended', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 2), at(29));
  record('b', '/work/station', at(40), at(41));
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBe(uuid('a'));
});

it('does not take a session that somebody opened in the same folder later for the one of this run', async () => {
  const { root, record } = home();
  record('b', '/work/station', at(12), at(21));
  await expect(recordedCodexConversation({ ...run, beganWithin: 60_000 }, { home: root })).resolves.toBeNull();
  record('a', '/work/station', at(5, 40), at(29));
  await expect(recordedCodexConversation({ ...run, beganWithin: 60_000 }, { home: root })).resolves.toBeNull();
});

it('accepts the one that began together with this run', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 40), at(29));
  await expect(recordedCodexConversation({ ...run, beganWithin: 60_000 }, { home: root })).resolves.toBe(uuid('a'));
});

it('leaves out threads that Codex started for its own helpers', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(5, 2), at(20));
  record('b', '/work/station', at(7), at(8), { source: { subagent: { thread_spawn: { parent_thread_id: uuid('a') } } } });
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBe(uuid('a'));
});

it('reads Windows paths without regard to case and separators', async () => {
  const { root, record } = home();
  record('a', 'C:\\Work\\Station', at(5, 2), at(20));
  await expect(recordedCodexConversation({ ...run, cwd: '\\\\?\\c:/work/station/' }, { home: root, platform: 'win32' })).resolves.toBe(uuid('a'));
  await expect(recordedCodexConversation({ ...run, cwd: '/work/station' }, { home: root, platform: 'win32' })).resolves.toBeNull();
});

it('gives no answer without records, with damaged records or with an unknown layout', async () => {
  const { root, record } = home();
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBeNull();
  writeFileSync(record('a', '/work/station', at(5, 2), at(20)), 'not json\n');
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBeNull();
  record('b', '/work/station', at(5, 2), at(20), { id: 'something-else' });
  await expect(recordedCodexConversation(run, { home: root })).resolves.toBeNull();
});

it('confirms a continued conversation as long as no other one of the folder was used', async () => {
  const { root, record } = home();
  const known = uuid('a');
  record('a', '/work/station', at(1), at(20));
  await expect(recordedCodexConversation({ ...run, known }, { home: root })).resolves.toBe(known);
  record('b', '/work/station', at(12), at(21));
  await expect(recordedCodexConversation({ ...run, known }, { home: root })).resolves.toBeNull();
});

it('confirms a continued conversation without a new entry only while its record exists', async () => {
  const { root, record } = home();
  record('a', '/work/station', at(1), at(2));
  await expect(recordedCodexConversation({ ...run, known: uuid('a') }, { home: root })).resolves.toBe(uuid('a'));
  await expect(recordedCodexConversation({ ...run, known: uuid('c') }, { home: root })).resolves.toBeNull();
});
