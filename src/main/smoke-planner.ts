import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioStore } from './store';

/** Hidden smoke profiles only. No account, external model or shell required. */
export function syntheticPlanner(store: StudioStore, projectId: string, marker: string, reply: object) {
  const root = store.project(projectId).path;
  const script = join(root, 'synthetic-planner.cjs');
  writeFileSync(script, `#!/usr/bin/env node
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
if (!process.argv.includes('read-only') || !process.argv.includes('--ignore-user-config')
    || !process.argv.includes('--ephemeral') || !prompt.includes(${JSON.stringify(marker)})) process.exit(2);
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message') + 1], ${JSON.stringify(JSON.stringify(reply))});
`, { mode: 0o700 });
  const command = process.platform === 'win32' ? join(root, 'synthetic-planner.cmd') : script;
  if (process.platform === 'win32') writeFileSync(command, '"%_prog%" "%dp0%\\synthetic-planner.cjs" %*');
  return store.saveAgent({ name: 'Synthetic planner', kind: 'codex', command, enabled: true, model: null, args: [] });
}
