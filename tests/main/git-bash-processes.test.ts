import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { SessionRunner } from '../../src/main/cli';
import { endRun, markRun } from '../../src/main/git-bash-processes';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { runLocalMemberProcess } from '../../src/main/team-member-worker';

const bash = 'C:\\Program Files\\Git\\bin\\bash.exe';
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Claude Code runs its commands in Git Bash. There a script such as npm replaces the process that Windows would name as its parent. */
function project() {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-git-bash-'));
  onTestFinished(() => removeFolder(folder));
  writeFileSync(join(folder, 'long.cjs'), "require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setTimeout(() => {}, 90_000);");
  writeFileSync(join(folder, 'test.sh'), 'node long.cjs "$1"\n');
  // Two the agent waits for, the second hides whose it is, and one that goes on after its command has ended.
  const commands = ['bash test.sh waited; true', 'env -u BRANCHLOOM_RUN bash test.sh hidden; true', 'bash test.sh behind > /dev/null 2>&1 & sleep 0.2'];
  writeFileSync(join(folder, 'agent.cjs'), `const { spawn } = require('node:child_process');
    for (const command of ${JSON.stringify(commands)}) spawn(${JSON.stringify(bash)}, ['-c', command], { windowsHide: true, stdio: 'ignore' });
    setTimeout(() => {}, 90_000);`);
  const started = async (name: string) => {
    const pid = await vi.waitFor(() => Number(/^\d+$/.exec(readFileSync(join(folder, name), 'utf8'))![0]));
    onTestFinished(() => { if (alive(pid)) process.kill(pid); });
    return pid;
  };
  return { folder, agent: [join(folder, 'agent.cjs')], started };
}

describe.runIf(process.platform === 'win32' && existsSync(bash))('commands a run has started in Git Bash', () => {
  it('end with a stopped run, also in the background, before its folder is free for the next one', async () => {
    const { folder, agent, started } = project();
    const store = new StudioStore(join(folder, 'branchloom.db'));
    onTestFinished(() => store.close());
    const { id: projectId } = store.createProject({ name: 'Garden', path: folder });
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Water the beds' });
    const claude = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: process.execPath, args: [], model: null, enabled: true });
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: agent });
    onTestFinished(() => void vi.restoreAllMocks());
    const someoneElse = spawn(bash, ['-c', 'bash test.sh other; true'], { cwd: folder, windowsHide: true, stdio: 'ignore' });
    onTestFinished(() => void someoneElse.kill());
    let own: number[] = [];
    const left = Promise.withResolvers<boolean[]>();
    const runner = new SessionRunner(store, () => undefined, undefined, null, null, undefined, null, undefined, () => left.resolve(own.map(alive)));
    onTestFinished(() => runner.dispose());
    const run = runner.start({ cardId: card.id, agentId: claude.id, mode: 'one-shot' });
    own = [await started('waited'), await started('hidden'), await started('behind')];
    const other = await started('other');
    runner.stop(run.id);
    expect(await left.promise).toEqual([false, false, false]);
    expect(alive(other)).toBe(true);
  });

  it('end with a stopped run for the team before the stop is confirmed', async () => {
    const { folder, agent, started } = project();
    const stop = new AbortController();
    const run = runLocalMemberProcess({ executable: process.execPath, args: agent, cwd: folder, signal: stop.signal });
    const own = [await started('waited'), await started('hidden'), await started('behind')];
    stop.abort();
    await run;
    expect(own.map(alive)).toEqual([false, false, false]);
  });

  it('are recognized again after one has turned into another program', async () => {
    const { folder, started } = project();
    writeFileSync(join(folder, 'turn.sh'), 'echo > ready\nwhile [ ! -e go ]; do sleep 0.05; done\nexec node long.cjs turned\n');
    const run = markRun(process.env, folder);
    const agent = spawn(bash, ['-c', 'env -u BRANCHLOOM_RUN bash turn.sh; true'], { cwd: folder, env: run.env, windowsHide: true, stdio: 'ignore' });
    await vi.waitFor(() => expect(existsSync(join(folder, 'ready'))).toBe(true));
    let turned = 0;
    const ended = await endRun(run, async () => {
      writeFileSync(join(folder, 'go'), '');
      turned = await started('turned');
      await promisify(execFile)('taskkill.exe', ['/PID', String(agent.pid), '/T', '/F'], { windowsHide: true }).catch(() => undefined);
    });
    expect({ ended, left: alive(turned) }).toEqual({ ended: true, left: false });
  });
});
