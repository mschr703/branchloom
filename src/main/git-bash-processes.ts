import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { resolveExecutable } from './agent-launcher';

const run = promisify(execFile);
const LIMITS = { encoding: 'utf8' as const, timeout: 10_000, windowsHide: true };

/**
 * Windows only knows which process created another one. Git Bash replaces its own process whenever it runs a script
 * such as npm, and then that creator is gone. `taskkill /T` ends there: the agent stops, the tests it started go on.
 * So a run carries a mark in its environment. Everything below it inherits the mark, and Git Bash can read it back.
 */
export interface MarkedRun { mark: string; env: NodeJS.ProcessEnv; folder: string; since: number }

export function markRun(env: NodeJS.ProcessEnv, folder: string): MarkedRun {
  const mark = randomUUID();
  return { mark, folder, since: Math.floor(Date.now() / 1000), env: process.platform === 'win32' ? { ...env, BRANCHLOOM_RUN: mark } : env };
}

/**
 * Prints every process in Git Bash that belongs to the run with the mark $1: its Windows ID, and its own ID with the time
 * it began. Those that an earlier look has printed follow as $4 and so on, they still belong to it without their shell.
 * Prints "?" for one that works in the folder $2 of the run and does not say whose it is. Nothing from before $3 belongs
 * to the run.
 */
const LIST = `shopt -s nocasematch; mark=$1 folder=$2 since=$3; cd /proc || exit 2
declare -A known parent begun found=([$$]=4)
for entry in "\${@:4}"; do known[$entry]=1; done
# This time stays the same when a process turns into another program, the one in its stat file does not.
while read -r at id; do
  (( at >= since )) && read -r up < $id/ppid && parent[$id]=$up begun[$id]=$at
done < <(/usr/bin/stat -c '%W %n' [0-9]*)
[[ \${begun[$$]} ]] || exit 2
for id in "\${!parent[@]}"; do
  # The first of its line carries the mark. A parent that is younger has only been given the number of the real one.
  top=$id
  while [[ ! \${known[$top/\${begun[$top]}]} ]] && up=\${parent[$top]} && [[ \${begun[$up]} && \${begun[$up]} -le \${begun[$top]} ]]; do top=$up; done
  [[ \${known[$top/\${begun[$top]}]} ]] && found[$top]=3
  if [[ ! \${found[$top]} ]]; then
    # Git Bash itself can crash while it reads a large program. Only this copy of it does.
    (mapfile -d '' -t entries < $top/environ; for entry in "\${entries[@]}"; do [[ $entry == "BRANCHLOOM_RUN=$mark" ]] && exit 3; done; exit 4)
    found[$top]=$?
  fi
  case \${found[$top]} in
    3) read -r pid < $id/winpid && echo $pid $id/\${begun[$id]} ;;
    4) ;;
    *) [[ $(cd -P $id/cwd && pwd)/ == "$(cd -P "$folder" && pwd)"/* ]] && echo '?' ;;
  esac
done
exit 0`;

/** Beside the Git Bash that Claude Code is told to use, otherwise beside Git or in its usual places. */
function gitBash(env: NodeJS.ProcessEnv): string | null {
  // git.exe lies in cmd, bin or mingw64\bin, bash.exe in bin or usr\bin.
  const roots = [env.CLAUDE_CODE_GIT_BASH_PATH, resolveExecutable('git', env)].flatMap(path => path ? [dirname(dirname(path)), dirname(dirname(dirname(path)))] : []);
  if (env.ProgramFiles) roots.push(join(env.ProgramFiles, 'Git'));
  if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, 'Programs', 'Git'));
  return roots.map(root => join(root, 'usr', 'bin', 'bash.exe')).find(path => existsSync(path)) ?? null;
}

/**
 * Ends the agent of a run and what it has in Git Bash, also in the background. False when nobody can say that nothing is
 * left. The shells that show whose a command is end together with the agent, so `first` looks before that. It needs the
 * app for a moment longer and is not for closing it.
 */
export async function endRun({ mark, env, folder, since }: MarkedRun, endAgent: () => Promise<unknown>, first = true): Promise<boolean> {
  const bash = process.platform === 'win32' ? gitBash(env) : null, known = new Set<string>();
  const look = async () => {
    const { stdout } = await run(bash!, ['--noprofile', '--norc', '-c', LIST, 'bash', mark, folder, String(since - 60), ...known],
      { ...LIMITS, env: { SystemRoot: process.env.SystemRoot } });
    const found = stdout.split('\n').filter(Boolean).map(line => line.split(' ')), left = found.filter(([pid]) => pid !== '?');
    for (const [, id] of left) known.add(id!);
    return { left: left.map(([pid]) => pid!), unknown: found.length > left.length };
  };
  const before = bash && first ? look().catch(() => undefined) : undefined;
  // Usually a tenth of a second. A slow answer must not keep the agent working.
  if (before) await Promise.race([before, wait(2_000, undefined, { ref: false })]);
  await endAgent();
  if (!bash) return true;
  try {
    await before;
    // While some are being ended, another one may have started.
    for (let round = 0; round < 5; round++) {
      const { left, unknown } = await look();
      if (!left.length) return !unknown;
      // One may already have ended together with another. The next look tells.
      await run('taskkill.exe', [...left.flatMap(pid => ['/PID', pid]), '/T', '/F'], LIMITS).catch(() => undefined);
    }
  } catch { /* Git Bash gave no answer. */ }
  return false;
}
