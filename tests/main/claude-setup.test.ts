import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { markClaudeTerminals } from '../../src/main/claude-terminal';
import { SessionRunner } from '../../src/main/cli';
import { removeFolder } from '../../src/main/remove-folder';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { claudeSetup, terminalSetup } from '../../src/shared/claude-setup';

/* Shortened copies of what Claude Code 2.1.358 wrote into a terminal, with a new home folder and a local test server instead of an account. */
const look = '\x1b[?2004h\x1b[38;5;174mWelcome\x1b[9Gto\x1b[12GClaude\x1b[19GCode\x1b[24G\x1b[38;5;248mv2.1.358\x1b[39m\r\r\n\x1b]11;?\x07\x1b[2G\x1b[1mChoose\x1b[9Gthe\x1b[13Gtext\x1b[18Gstyle\x1b[24Gthat\x1b[29Glooks\x1b[35Gbest\r\r\n'
  + '\x1b[2G❯\x1b[4G✔\x1b[6GAuto\x1b[11G(match\x1b[18Gterminal)\r\r\n\x1b[6GDark\x1b[11Gmode\r\r\n\x1b[2Genter\x1b[8Gto\x1b[11Gcontinue';
const signIn = '\x1b[H\x1b[2K\x1b[38;5;174mWelcome\x1b[9Gto\x1b[12GClaude\x1b[19GCode\r\r\n\x1b[2GSelect\x1b[9Glogin\x1b[15Gmethod:\r\r\n\x1b[2G❯\x1b[4G1.\x1b[7GClaude\x1b[14Gaccount\x1b[22Gwith\x1b[27Gsubscription';
const trust = '\x1b[2K\x1b[1A\x1b[2K\x1b[2G\x1b[38;5;220m\x1b[1mTrust\x1b[8Gthis\x1b[13Gfolder?\x1b[22m\r\r\n\x1b[2G/work/card\r\r\n\x1b[2GLearn\x1b[8Gmore:\x1b]8;id=a;https://code.claude.com/docs\x07docs\x1b]8;;\x07\r\r\n'
  + '\x1b[2G❯\x1b[4GNo,\x1b[8Gexit\r\r\n\x1b[4GYes,\x1b[9GI\x1b[11Gtrust\x1b[17Gthis\x1b[22Gfolder';
const moved = '\x1b[2A\x1b[2G \x1b[4GNo,\x1b[8Gexit\r\r\n\x1b[2G❯\x1b[4GYes,\x1b[9GI\x1b[11Gtrust\x1b[17Gthis\x1b[22Gfolder';
const work = '\x1b[?2004h\x1b]0;Claude Code\x07\x1b[?1049h\x1b[2J\x1b[H\x1b[1mClaude Code\x1b[24G\x1b[22mv2.1.358\r\n❯ Synthetic task';

describe('what Claude Code asks before it looks at a task', () => {
  it('tells the first setup, the login and the question about the folder from its work', () => {
    expect(claudeSetup('')).toBeNull();
    expect(claudeSetup(look)).toBe('setup');
    expect(claudeSetup(look + signIn)).toBe('setup');
    expect(claudeSetup(look + signIn + trust)).toBe('trust');
    expect(claudeSetup(trust + moved)).toBe('trust');
    expect(claudeSetup(look + signIn + trust + moved + work)).toBeNull();
    expect(claudeSetup(work)).toBeNull();
  });

  it('reads the screen as a terminal on Windows writes it, with blanks and without a title', () => {
    const windows = '\x1b[25l\x1b[2J\x1b[m\x1b[H\x1b]0;C:\\Tools\\claude.exe\x07\x1b[25h\r\n Do you trust the files in this folder?\x1b[K\r\n\x1b[4;2H> No, exit';
    expect(claudeSetup(windows)).toBe('trust');
    expect(claudeSetup(windows + '\x1b[2J\x1b[H> Synthetic task\r\n  ? for shortcuts')).toBeNull();
    expect(claudeSetup(windows + '\x1b[2J\x1b[H> Synthetic task\r\n  auto mode on (shift+tab to cycle)')).toBeNull();
  });

  it('claims nothing about a run that only writes about it', () => {
    expect(claudeSetup(`${work}\r\nThe page asks "Trust this folder?" and "Select login method:"`)).toBeNull();
    expect(claudeSetup('Do you trust the contents of this directory? Press enter to continue')).toBeNull();
  });
});

/** A program in place of Claude Code: it asks about the folder first and only then starts with the task it was given. */
const program = `
process.stdin.setRawMode(true);
let asked = true, keys = [];
const say = value => process.stdout.write('\\r\\n<' + JSON.stringify(value) + '>\\r\\n');
process.stdout.write(${JSON.stringify(trust)});
process.stdin.on('data', data => {
  if (!asked) return say({ typed: String(data) });
  keys.push(String(data));
  // Two keys right after one another can arrive together.
  if (!String(data).includes('y')) return;
  asked = false;
  process.stdout.write('\\x1b]0;Claude Code\\x07\\x1b[2J\\x1b[H? for shortcuts');
  say({ keys, args: process.argv.slice(2) });
});
`;

function terminalRun(kind: 'claude' | 'codex') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-claude-setup-')));
  const store = new StudioStore(join(root, 'store.sqlite'));
  const runner = new SessionRunner(store, () => undefined, () => undefined);
  let running = '';
  onTestFinished(async () => {
    if (running && store.session(running).state === 'running') runner.stop(running);
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 500));
    store.close();
    await removeFolder(root);
  });
  const script = join(root, 'stand-in.cjs');
  writeFileSync(script, program);
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Fence', description: '- Build a "fence"\n- Paint it' });
  const agent = store.saveAgent({ name: `Synthetic ${kind}`, kind, command: process.execPath, args: [script], model: null, enabled: true });
  running = runner.start({ cardId: card.id, agentId: agent.id, mode: 'interactive' }).id;
  const output = () => store.session(running).output;
  const said = () => [...output().replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\r\n]/g, '').matchAll(/<(\{.*?\})>/g)].map(([, text]) => JSON.parse(text!) as { typed?: string; keys?: string[]; args?: string[] });
  const asks = () => markClaudeTerminals(store.db, store.snapshot(project.id).sessions).map(terminalSetup)[0];
  return { store, runner, project, running, output, said, asks };
}

it('hands the task over with the start, presses no key for the person and takes messages once the work has begun', async () => {
  const { store, runner, project, running, output, said, asks } = terminalRun('claude');

  await expect.poll(() => claudeSetup(output())).toBe('trust');
  expect(asks()).toBe('trust');
  expect(sessionRunEvidence(store, { projectId: project.id, sessionId: running }).launch).toMatchObject({ mode: 'interactive', promptDelivery: 'argv' });
  expect(() => runner.send({ sessionId: running, text: 'One more thing' })).toThrow('Claude Code wartet im Terminal auf dich. Antworte zuerst dort.');
  // The task used to be typed one and a half seconds after the start, with Enter behind it.
  await new Promise(resolve => setTimeout(resolve, 2_500));
  runner.writeRaw({ sessionId: running, data: 'y' });
  await expect.poll(() => said().length).toBe(1);
  expect(said()[0]!.keys).toEqual(['y']);
  expect(said()[0]!.args![0]).toBe('--');
  expect(said()[0]!.args![1]).toContain('- Build a "fence"\n- Paint it');

  runner.send({ sessionId: running, text: 'One more thing' });
  await expect.poll(() => said().slice(1).map(item => item.typed)).toEqual(['One more thing', '\r']);
}, 60_000);

it('takes the same words from another program for what they are, something it prints', async () => {
  const { runner, running, output, said, asks } = terminalRun('codex');
  await expect.poll(() => claudeSetup(output())).toBe('trust');
  expect(asks()).toBeNull();
  runner.writeRaw({ sessionId: running, data: 'x' });
  runner.send({ sessionId: running, text: 'y' });
  await expect.poll(() => said().length).toBeGreaterThan(0);
}, 60_000);
