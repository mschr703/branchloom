import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 300));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function fixture(script: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-submit-')));
  roots.push(root);
  const store = new StudioStore(join(root, 'store.sqlite'));
  const project = store.createProject({ name: 'Submit', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Messages' });
  const agent = store.saveAgent({ name: 'Process fixture', kind: 'custom', command: process.execPath, args: ['-e', script], model: null, enabled: true });
  const runner = new SessionRunner(store, () => undefined, () => undefined);
  return { root, store, card, agent, runner };
}

it('sends the text and the Enter key separately, one message after the other', async () => {
  const { store, card, agent, runner } = fixture('process.stdin.setRawMode(true); console.log("ready"); '
    + 'process.stdin.on("data", data => console.log("got " + Date.now() + " " + JSON.stringify(data.toString()) + ";"))');
  const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
  await expect.poll(() => store.session(session.id).output, { timeout: 8_000 }).toContain('ready');
  runner.send({ sessionId: session.id, text: 'first' });
  runner.send({ sessionId: session.id, text: 'second' });
  const got = () => [...store.session(session.id).output.matchAll(/got (\d+) (".*?");/g)].map(([, at, text]) => ({ at: Number(at), text: JSON.parse(text!) as string }));
  await expect.poll(() => got().length, { timeout: 5_000 }).toBe(4);
  expect(got().map(item => item.text)).toEqual(['first', '\r', 'second', '\r']);
  // Codex joins keys that arrive within about 120 ms into one paste and then does not submit them.
  got().slice(1).forEach((item, index) => expect(item.at - got()[index]!.at).toBeGreaterThan(150));
  runner.stop(session.id);
  expect(() => runner.send({ sessionId: session.id, text: 'late' })).toThrow('not running');
  runner.dispose();
  await new Promise(resolve => setTimeout(resolve, 500));
  store.close();
}, 15_000);

it('keeps the lines of a longer message together and presses Enter once at the end', async () => {
  const { store, card, agent, runner } = fixture('process.stdin.setRawMode(true); console.log("ready"); '
    + 'process.stdin.on("data", data => console.log("got " + JSON.stringify(data.toString()) + ";"))');
  const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
  await expect.poll(() => store.session(session.id).output, { timeout: 8_000 }).toContain('ready');
  runner.send({ sessionId: session.id, text: 'first line\nsecond line' });
  const got = () => [...store.session(session.id).output.matchAll(/got (".*?");/g)].map(([, text]) => JSON.parse(text!) as string);
  await expect.poll(() => got().at(-1), { timeout: 5_000 }).toBe('\r');
  await new Promise(resolve => setTimeout(resolve, 600));
  expect(got().slice(0, -1).join('')).toBe('first line\nsecond line');
  expect(got().filter(text => text.includes('\r'))).toEqual(['\r']);
  runner.stop(session.id);
  runner.dispose();
  await new Promise(resolve => setTimeout(resolve, 500));
  store.close();
}, 15_000);

it('refuses every message to a run without a terminal, not only the first one', async () => {
  const { root, store, card, runner } = fixture('');
  const script = join(root, 'codex-fixture.cjs'), shim = join(root, 'codex.cmd');
  writeFileSync(script, 'setTimeout(() => {}, 20_000)');
  writeFileSync(shim, '@ECHO off\r\n"%_prog%" "%dp0%\\codex-fixture.cjs" %*\r\n');
  const codex = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: shim, args: [], model: null, enabled: true });
  const session = runner.start({ cardId: card.id, agentId: codex.id, mode: 'one-shot', prompt: 'Synthetic task' });
  const send = () => runner.send({ sessionId: session.id, text: 'One more thing' });
  try {
    expect(send).toThrow('cannot accept terminal input');
    expect(send).toThrow('cannot accept terminal input');
  } finally {
    runner.stop(session.id);
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 800));
    store.close();
  }
}, 15_000);
