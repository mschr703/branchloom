import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';

/** Git notes from now on which programs it starts. Each answer tells how many of them wrote files into a new folder side by side
 * since the answer before. Git takes this setting only from the person's own configuration, never from a repository. */
export function checkoutHelpers(root: string): () => number {
  const settings = join(root, 'settings'), trace = join(root, 'git-trace.json');
  mkdirSync(join(settings, 'git'), { recursive: true });
  writeFileSync(join(settings, 'git', 'config'), `[trace2]\n\teventTarget = ${trace.replaceAll('\\', '/')}\n`);
  vi.stubEnv('XDG_CONFIG_HOME', settings);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  return () => {
    const noted = existsSync(trace) ? readFileSync(trace, 'utf8').split('\n') : [];
    rmSync(trace, { force: true });
    return noted.filter(line => line.includes('"event":"child_start"') && line.includes('"checkout--worker"')).length;
  };
}
