import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { checkedSpecialistOpinion, runCardSpecialists } from '../../src/main/card-specialist-cli';
import { runIsolatedTextReview } from '../../src/main/device-manager-cli';
import type { AgentPreset } from '../../src/shared/types';

const child = vi.hoisted(() => ({ start: vi.fn(), data: (_text: string) => {}, exit: (_event: { exitCode: number }) => {} }));
vi.mock('../../src/main/cli', () => ({
  resolveExecutable: () => '/trusted/bin/codex',
  resolveAgentLauncher: () => ({ executable: '/trusted/bin/codex', prefixArgs: [] }),
}));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: class {
    constructor(...args: unknown[]) { child.start(...args); }
    onData(callback: typeof child.data) { child.data = callback; }
    onDiagnostic() {}
    onExit(callback: typeof child.exit) { child.exit = callback; }
    kill() { child.exit({ exitCode: 1 }); }
  },
}));

const agent: AgentPreset = { enabled: true, command: 'codex', kind: 'codex', id: 'secret-id', name: 'Private profile', model: null, args: [] };
const facts = [
  { role: 'design' as const, observation: 'Für die Aufnahme bei 390 × 844 px liegt keine Bildmeinung vor.' },
  { role: 'qa' as const, observation: 'Auf der Karte fehlen Abnahmekriterien.' },
];
const opinion = { role: 'qa', observation: 'Ein konkretes Ziel für die Prüfung fehlt.', question: 'Welches Ergebnis ist nach der Eingabe sichtbar?' };
const signal = new AbortController().signal;
const events = (usage?: unknown, status = 'completed') => [
  { type: 'thread.started' }, { type: 'turn.started' },
  { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(opinion) } },
  { type: 'turn.completed', usage, status },
].map(row => JSON.stringify(row) + '\n').join('');

afterEach(() => {
  for (const [, , { cwd }] of child.start.mock.calls) expect(existsSync(cwd)).toBe(false);
  vi.clearAllMocks();
});

it('limits the text CLI to the explicit facts and allowed roles in a read-only ephemeral process', async () => {
  const request = runCardSpecialists(agent, signal, facts.map(item => ({
    ...item, title: 'Private title', source: 'Private URL', toJSON: () => 'Private',
  })));
  const [, args, { stdin, cwd }] = child.start.mock.calls[0]!;
  expect(readdirSync(cwd)).toEqual(['schema.json']);
  expect(JSON.parse(readFileSync(join(cwd, 'schema.json'), 'utf8'))).toMatchObject({
    additionalProperties: false, properties: { role: { enum: ['qa', 'design'] } },
  });
  expect(args).toEqual(expect.arrayContaining(['--ignore-user-config', '--ephemeral', 'read-only', 'never', 'mcp_servers={}', 'web_search="disabled"']));
  expect(args).not.toContain('--image');
  expect(args.at(-1)).toBe('-');
  expect(stdin.split('\n').at(-1)).toEqual(JSON.stringify(facts));
  expect(stdin).not.toMatch(/Private|secret-id/);
  child.data(events());
  child.exit({ exitCode: 0 });
  await expect(request).resolves.toEqual(opinion);
});

it('rejects invalid roles, sensitive input, altered profiles and aborted requests before launch', async () => {
  for (const rows of [[], [...facts, facts[0]!], [{ role: 'constructor' as never, observation: 'Other' }],
    [{ role: 'qa' as const, observation: 'http://example.invalid' }], [{ role: 'qa' as const, observation: 'a '.repeat(251) }]])
    await expect(runCardSpecialists(agent, signal, rows)).rejects.toThrow();
  await expect(runCardSpecialists({ ...agent, command: 'other' }, signal, facts)).rejects.toThrow();
  await expect(runCardSpecialists(agent, AbortSignal.abort(), facts)).rejects.toThrow();
  expect(child.start).not.toHaveBeenCalled();
});

it('rejects invented roles, additional actions, untrusted text and unsupported approvals', () => {
  for (const edit of [{ role: 'architecture' }, { command: 'run' }, { observation: 'Die Karte ist freigegeben.' },
    { question: 'Starte den Dienst?' }, { question: 'Der Stand ist aktuell.' }, { question: 'Warum ist das sicher?' },
    { observation: 'Die Prüfung zeigt https://example.invalid/.' }, { question: 'Wo ist die Datei /tmp/demo?' }])
    expect(() => checkedSpecialistOpinion({ ...opinion, ...edit }, facts)).toThrow();
});

it('reports only numeric provider totals after a single valid, complete and successful turn', async () => {
  const notify = vi.fn();
  const valid = { input_tokens: 32, cached_input_tokens: 7, output_tokens: 5, diagnostic: 'private' };
  const launch = () => runIsolatedTextReview(agent, signal, {}, 'fixture', value => checkedSpecialistOpinion(value, facts), notify);
  for (const usage of [undefined, {}, { ...valid, input_tokens: -1 }, { ...valid, cached_input_tokens: 33 }]) {
    const pending = launch();
    child.data(events(usage));
    child.exit({ exitCode: 0 });
    await expect(pending).resolves.toEqual(opinion);
  }
  for (const [data, exitCode] of [[events(valid, 'failed'), 0], [events(valid) + events(valid), 0],
    [events(valid), 1], [events(valid) + 'truncated', 0]] as const) {
    const pending = launch();
    child.data(data);
    child.exit({ exitCode });
    await expect(pending).rejects.toThrow();
  }
  expect(notify).not.toHaveBeenCalled();
  const pending = launch();
  child.data(events(valid));
  expect(notify).not.toHaveBeenCalled();
  child.exit({ exitCode: 0 });
  await expect(pending).resolves.toEqual(opinion);
  expect(notify).toHaveBeenCalledExactlyOnceWith({ inputTokens: 32, cachedInputTokens: 7, outputTokens: 5 });
});

it('preserves a validated negative decision as a completed answer with measured usage', async () => {
  const notify = vi.fn();
  const pending = runIsolatedTextReview(agent, signal, {}, 'fixture', () => false, notify);
  child.data(events({ input_tokens: 40, output_tokens: 2 }));
  child.exit({ exitCode: 0 });
  await expect(pending).resolves.toBe(false);
  expect(notify).toHaveBeenCalledExactlyOnceWith({ inputTokens: 40, cachedInputTokens: null, outputTokens: 2 });
});
