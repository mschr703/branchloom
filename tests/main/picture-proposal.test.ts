import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { askForPictures, executePictures, NO_PICTURE, type PictureCall, type PictureExecutor, type PictureQuestion } from '../../src/main/picture-proposal';
import { removeFolder } from '../../src/main/remove-folder';
import type { AgentPreset } from '../../src/shared/types';

const THREAD = '0199a213-81c0-7800-8aa1-bbab2a035a53', OTHER = '0199a213-81c0-7800-8aa1-000000000000';
const png = (words: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(words)]);
const agent = { id: 'a', name: 'Nora', kind: 'codex', command: process.execPath, args: ['--dangerous'], model: null, enabled: true } as unknown as AgentPreset;
function home(): string {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-codex-home-'));
  onTestFinished(() => removeFolder(folder));
  return folder;
}
/** Leaves pictures where Codex does, the first one oldest. */
function leave(codex: string, thread: string, pictures: Record<string, Buffer | string>): string {
  const folder = join(codex, 'generated_images', thread);
  mkdirSync(folder, { recursive: true });
  for (const [index, [name, content]] of Object.entries(pictures).entries()) { writeFileSync(join(folder, name), content); utimesSync(join(folder, name), 1_000 + index, 1_000 + index); }
  return folder;
}
const ask = (more: Partial<PictureQuestion>, execute: PictureExecutor, codex: string) => askForPictures({ project: { name: 'Beispielprojekt', rules: 'Klare Kanten.', style: 'Warmer Hafen' }, wish: 'Hafen am Abend', agent, settings: { model: null, effort: null }, language: 'de', signal: new AbortController().signal, ...more }, execute, codex);

it('asks Codex for two pictures outside of the project and picks them up in their order', async () => {
  const codex = home(), calls: PictureCall[] = [], seen: string[][] = [], elsewhere = leave(codex, OTHER, { 'ig_x.png': png('of somebody else') });
  let folder = '';
  vi.stubEnv('OPENAI_API_KEY', 'synthetic'); vi.stubEnv('CODEX_API_KEY', 'synthetic'); vi.stubEnv('CODEX_HOME', codex);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const made = await ask({}, async call => {
    calls.push(call); seen.push(readdirSync(call.cwd));
    folder = leave(codex, THREAD, { 'ig_2.png': png('first'), 'ig_1.png': png('second'), 'notes.txt': 'text', 'sound.ogg': Buffer.from('OggS and more'), 'ig_3.png': 'broken' });
    return { thread: THREAD, said: JSON.stringify({ names: ['Hafen mit\nLaternen'], problem: null }), trouble: null };
  }, codex);
  expect(made.map(({ name, own }) => [name, own.kind, own.bytes.toString('latin1').slice(8)])).toEqual([['Hafen mit Laternen', 'picture', 'first'], ['Hafen am Abend', 'picture', 'second']]);
  const [{ args, cwd, env, stdin }] = calls as [PictureCall];
  for (const words of ['Hafen am Abend', 'Beispielprojekt', 'Klare Kanten.', 'Warmer Hafen', 'exactly 2 times', 'in German', 'Never copy']) expect(stdin).toContain(words);
  expect(args.join(' ')).toContain('exec --ignore-user-config --ephemeral --skip-git-repo-check --json --enable image_generation --disable shell_tool');
  expect(args).toContain('view_image');
  expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', 'model_reasoning_effort="low"', 'web_search="disabled"']));
  expect(args).not.toContain('--dangerous');
  expect(args.at(-1)).toBe('-');
  expect(args).not.toContain('--image');
  // Nothing is paid for besides the plan.
  expect([env.OPENAI_API_KEY, env.CODEX_API_KEY, env.CODEX_HOME]).toEqual([undefined, undefined, codex]);
  expect(seen).toEqual([['schema.json']]);
  // Its own folders are gone, the one of another conversation stays.
  expect([existsSync(cwd), existsSync(folder), existsSync(elsewhere)]).toEqual([false, false, true]);
});

it('hands over the picture that should be different', async () => {
  const codex = home();
  let given = '', args: string[] = [], stdin = '';
  await ask({ basis: { file: 'hafen.webp', bytes: png('current'), change: 'mehr Nebel' }, settings: { model: 'chosen', effort: 'high' } }, async call => {
    ({ args, stdin } = call); given = readFileSync(join(call.cwd, 'picture.webp'), 'latin1').slice(8);
    leave(codex, THREAD, { 'ig_1.png': png('new') });
    return { thread: THREAD, said: null, trouble: null };
  }, codex);
  expect(given).toBe('current');
  expect(args.slice(args.indexOf('--image'), args.indexOf('--image') + 3)).toEqual(['--image', 'picture.webp', '--sandbox']);
  expect(args).toEqual(expect.arrayContaining(['chosen', 'model_reasoning_effort="high"']));
  for (const words of ['mehr Nebel', 'exactly once', 'keep everything else']) expect(stdin).toContain(words);
});

it('says why there is no picture', async () => {
  const codex = home(), run = (more: object) => ask({}, async () => ({ thread: THREAD, said: null, trouble: null, ...more }), codex);
  await expect(run({})).rejects.toThrow(NO_PICTURE);
  await expect(run({ said: 'no JSON' })).rejects.toThrow(NO_PICTURE);
  await expect(run({ said: JSON.stringify({ names: [], problem: 'Das Werkzeug\nfehlt.' }) })).rejects.toThrow('Codex hat kein Bild gemalt. Es meldet: Das Werkzeug fehlt.');
  await expect(run({ thread: null, trouble: 'You have hit your usage limit.' })).rejects.toThrow('Codex hat kein Bild gemalt. Es meldet: You have hit your usage limit.');
  await expect(run({ trouble: `Refused for ghp_${'a1B2'.repeat(9)}` })).rejects.toThrow(NO_PICTURE);
  // A name of a folder that is none is never used as one.
  leave(codex, 'x', { 'ig_1.png': png('x') });
  await expect(run({ thread: 'x' })).rejects.toThrow(NO_PICTURE);
  expect(existsSync(join(codex, 'generated_images', 'x', 'ig_1.png'))).toBe(true);
});

it('takes what was made before it went wrong, but nothing that was called off', async () => {
  const codex = home(), run: PictureExecutor = async () => { leave(codex, THREAD, { 'ig_1.png': png('paid for') }); return { thread: THREAD, said: null, trouble: 'stream disconnected' }; };
  expect(await ask({}, run, codex)).toHaveLength(1);
  const off = new AbortController();
  await expect(ask({ signal: off.signal }, async call => { off.abort(); return run(call); }, codex)).rejects.toThrow('Codex hat kein Bild gemalt.');
  expect(existsSync(join(codex, 'generated_images', THREAD))).toBe(false);
});

it('asks only Codex, and never with a key in the words', async () => {
  const execute = vi.fn<PictureExecutor>(), codex = home();
  await expect(ask({ agent: { ...agent, kind: 'claude' } }, execute, codex)).rejects.toThrow('Bilder malt nur Codex. Wähle zuerst einen Agenten mit Codex.');
  await expect(ask({ agent: { ...agent, enabled: false } }, execute, codex)).rejects.toThrow('Bilder malt nur Codex.');
  await expect(ask({ wish: `ghp_${'a1B2'.repeat(9)}` }, execute, codex)).rejects.toThrow('Wunsch');
  expect(execute).not.toHaveBeenCalled();
});

/** A real process that speaks like Codex. */
function program(body: string): Omit<PictureCall, 'signal'> {
  const cwd = home(), script = join(cwd, 'codex.cjs');
  writeFileSync(script, `const say = event => process.stdout.write(JSON.stringify(event) + '\\n');
let words = ''; process.stdin.on('data', part => { words += part; }).on('end', () => { ${body} });`);
  return { executable: process.execPath, args: [script], cwd, env: { ...process.env }, stdin: 'Hafen' };
}
const signal = () => new AbortController().signal;

it('reads which conversation it was and what was said last, past the huge line of a picture', async () => {
  const call = program(`say({ type: 'thread.started', thread_id: '${THREAD}' }); say({ type: 'item.completed', item: { type: 'image_generation', result: 'x'.repeat(300000) } });
    say({ type: 'thread.started', thread_id: '${OTHER}' }); say({ type: 'item.completed', item: { type: 'agent_message', text: words + ' fertig' } });`);
  expect(await executePictures({ ...call, signal: signal() })).toEqual({ thread: THREAD, said: 'Hafen fertig', trouble: null });
});

it('passes on what the program reports', async () => {
  const call = program(`say({ type: 'thread.started', thread_id: 'not one' }); say({ type: 'turn.failed', error: { message: 'You have hit your usage limit.' } }); process.exitCode = 1;`);
  expect(await executePictures({ ...call, signal: signal() })).toEqual({ thread: null, said: null, trouble: 'You have hit your usage limit.' });
  expect(await executePictures({ ...call, executable: join(call.cwd, 'missing'), signal: signal() })).toEqual({ thread: null, said: null, trouble: null });
});

it('ends the program when nobody wants the pictures any more', async () => {
  const call = program(`require('node:fs').writeFileSync('started', String(process.pid)); say({ type: 'thread.started', thread_id: '${THREAD}' }); setInterval(() => {}, 1000);`), off = new AbortController(), run = executePictures({ ...call, signal: off.signal });
  const pid = await vi.waitFor(() => { const found = Number(readFileSync(join(call.cwd, 'started'), 'utf8')); if (!found) throw new Error('Not yet'); return found; });
  off.abort();
  expect(await run).toMatchObject({ said: null, trouble: null });
  await vi.waitFor(() => { let there = true; try { process.kill(pid, 0); } catch { there = false; } if (there) throw new Error('Still running'); });
});
