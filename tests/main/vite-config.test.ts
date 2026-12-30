import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import config from '../../vite.config.mts';

const source = process.cwd(), pages = ['feedback.html', 'index.html', 'question.html'];

/** A tiny app with the real build configuration, and three names for its folder. On GitHub's Windows machines even the full one starts short, with RUNNER~1. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-build-')), own = join(root, 'a longer folder name'), linked = join(root, 'linked'), links: string[] = [];
  // Take the links away one by one first, so that cleaning up can never reach the real packages behind them.
  onTestFinished(() => { for (const path of links) unlinkSync(path); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const link = (target: string, path: string) => { symlinkSync(target, path, 'junction'); links.push(path); };
  for (const folder of ['src/renderer', 'scripts', 'node_modules/@vitejs']) mkdirSync(join(own, folder), { recursive: true });
  for (const file of ['vite.config.mts', 'scripts/public-core-revision.mjs']) copyFileSync(join(source, file), join(own, file));
  for (const name of ['vite', '@vitejs/plugin-react']) link(join(source, 'node_modules', name), join(own, 'node_modules', name));
  for (const page of pages) writeFileSync(join(own, 'src/renderer', page), '<!doctype html><title>Synthetic</title><script type="module" src="./start.ts"></script>');
  writeFileSync(join(own, 'src/renderer/start.ts'), 'document.title += __BRANCHLOOM_CORE_REVISION__;');
  link(own, linked);
  const short = process.platform === 'win32' && spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${own}") do @echo "%~sI"`],
    { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true }).stdout.trim().replaceAll('"', '');
  return { own, 'the full name': own, 'the short name': short || own, 'a link': linked };
}

it.each(['the full name', 'the short name', 'a link'] as const)('builds every window when the folder is reached by %s', name => {
  const f = fixture();
  const built = spawnSync(process.execPath, [join(f.own, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: f[name], encoding: 'utf8', windowsHide: true });
  expect(built.status, built.stderr).toBe(0);
  expect(readdirSync(join(f.own, 'dist/renderer')).filter(file => file.endsWith('.html')).sort()).toEqual(pages);
});

it('leaves another renderer that borrows the configuration alone', () => {
  const own = config.plugins!.flat().find(plugin => (plugin as { name?: string } | null)?.name === 'branchloom-core-revision') as unknown as { config: (user: { root?: string }, env: { command: string }) => unknown };
  const alone = { define: { __BRANCHLOOM_CORE_REVISION__: 'null' } };
  for (const root of [undefined, join(source, 'src'), join(source, 'missing/src/renderer')]) expect(own.config({ root }, { command: 'build' })).toEqual(alone);
  expect(own.config({ root: join(source, 'src/renderer') }, { command: 'serve' })).toEqual(alone);
});
