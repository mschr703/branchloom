import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const candidate = process.argv[2] ?? '';
let base = '';
let paths = null;

if (/^[0-9a-f]{40}$/i.test(candidate)) {
  try {
    base = execFileSync('git', ['merge-base', candidate, 'HEAD'], { encoding: 'utf8' }).trim();
    paths = execFileSync('git', ['diff', '--name-only', '-z', base, 'HEAD'], { encoding: 'utf8' })
      .split('\0').filter(Boolean);
  } catch {
    // Missing or unreadable history must run the code checks, not skip them.
    base = '';
    paths = null;
  }
}

const documentation = (path) => path.startsWith('docs/') || /^(?:README|CONTRIBUTING|DESIGN|AGENTS|LICENSE)(?:\.md)?$/i.test(path);
const docsOnly = paths !== null && paths.length > 0 && paths.every(documentation);
const codeChanged = !docsOnly;
const mobileChanged = codeChanged && (paths === null || paths.some((path) =>
  path.startsWith('mobile/') || path.startsWith('src/shared/') || /^package(?:-lock)?\.json$/.test(path)));

const result = { base, codeChanged, mobileChanged, changedFiles: paths?.length ?? null };
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT,
    `base_sha=${base}\ncode_changed=${codeChanged}\nmobile_changed=${mobileChanged}\n`);
}
console.log(JSON.stringify(result));
