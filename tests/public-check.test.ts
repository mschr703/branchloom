import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const guard = resolve('scripts/check-public.mjs');
const temporary: string[] = [];

function checkedFile(name: string, content: string): { status: number | null; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-studio-public-'));
  temporary.push(dir);
  const init = spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8' });
  if (init.status !== 0) throw new Error(init.stderr);
  writeFileSync(join(dir, name), content);
  const add = spawnSync('git', ['add', '--', name], { cwd: dir, encoding: 'utf8' });
  if (add.status !== 0) throw new Error(add.stderr);
  const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('public repository guard', () => {
  it('allows ordinary source', () => {
    expect(checkedFile('readme.md', '# Jarvis Studio\n').status).toBe(0);
  });

  it.each(['BLS1.', 'BLC1.', 'BL1.' + 'x'.repeat(30) + '.'])('blocks %s access codes in content and paths without echoing', prefix => {
    const example = prefix + 'x'.repeat(42) + '-';
    for (const result of [checkedFile('sample.txt', example), checkedFile(example + '.txt', 'ordinary text')]) {
      expect(result.status).toBe(1);
      expect(result.output).toContain('Branchloom access code');
      expect(result.output).not.toContain(example);
    }
  });

  it('rejects a staged token without printing it', () => {
    const token = 'sk-' + 'x'.repeat(24);
    const result = checkedFile('config.ts', `export const example = '${token}';\n`);
    expect(result.status).toBe(1);
    expect(result.output).toContain('config.ts:1: credential token');
    expect(result.output).not.toContain(token);
  });

  it('checks the staged blob even when the working tree has been cleaned', () => {
    const dir = mkdtempSync(join(tmpdir(), 'branchloom-index-'));
    temporary.push(dir);
    const token = 'sk-' + 'i'.repeat(24);
    const file = join(dir, 'config.ts');
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
    };
    git('init', '-q');
    writeFileSync(file, `export default 'safe';\nexport default '${token}';\n`);
    git('add', 'config.ts');
    writeFileSync(file, 'export default "safe";\n');
    const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('config.ts:2: credential token');
    expect(result.stderr).not.toContain(token);
  });

  it('reports every staged path when files share the same secret blob', () => {
    const dir = mkdtempSync(join(tmpdir(), 'branchloom-index-paths-'));
    temporary.push(dir);
    const token = 'sk-' + 'b'.repeat(24);
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
    };
    git('init', '-q');
    writeFileSync(join(dir, 'first.ts'), `export default '${token}';\n`);
    writeFileSync(join(dir, 'second.ts'), `export default '${token}';\n`);
    git('add', 'first.ts', 'second.ts');
    const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('first.ts:1: credential token');
    expect(result.stderr).toContain('second.ts:1: credential token');
    expect(result.stderr).not.toContain(token);
  });

  it('rejects a tracked credential file by path', () => {
    expect(checkedFile('.env', 'PLACEHOLDER=yes\n').status).toBe(1);
  });

  it('rejects a secret that was committed and then deleted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-studio-history-'));
    temporary.push(dir);
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
    };
    git('init', '-q');
    git('config', 'user.name', 'Synthetic Test');
    git('config', 'user.email', 'synthetic@example.invalid');
    const token = 'sk-' + 'z'.repeat(24);
    writeFileSync(join(dir, 'old-config.ts'), `export default '${token}';\n`);
    git('add', 'old-config.ts');
    git('commit', '-qm', 'synthetic first commit');
    rmSync(join(dir, 'old-config.ts'));
    writeFileSync(join(dir, 'readme.md'), '# Clean current tree\n');
    git('add', '-A');
    git('commit', '-qm', 'remove synthetic secret');
    const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/old-config\.ts \[history [a-f0-9]{12}\]:1: credential token/);
    expect(result.stderr).not.toContain(token);
  });

  it('still reads the history when its object list is several megabytes long', () => {
    const dir = mkdtempSync(join(tmpdir(), 'branchloom-long-history-'));
    temporary.push(dir);
    const token = 'sk-' + 'h'.repeat(24);
    const text = `export default '${token}';\n`;
    const commit = (mark: number, message: string, changes: string) => `commit refs/heads/main\nmark :${mark}\n` +
      `committer Synthetic Test <synthetic@example.invalid> ${mark} +0000\ndata ${message.length}\n${message}\n` +
      (mark > 1 ? `from :${mark - 1}\n` : '') + changes;
    // Long names fill the list quickly. Nothing is checked out, so they never reach the file system.
    const many = Array.from({ length: 5_000 }, (_, n) => `M 100644 inline notes/${n}-${'n'.repeat(500)}.md\ndata ${String(n).length}\n${n}\n`).join('');
    const run = (args: string[], input?: string) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
      if (result.status !== 0) throw new Error(result.stderr);
      return result.stdout;
    };
    run(['init', '-q', '-b', 'main']);
    run(['fast-import', '--quiet'], commit(1, 'first', `M 100644 inline old-config.ts\ndata ${text.length}\n${text}\n`) +
      commit(2, 'second', 'D old-config.ts\n' + many));
    expect(run(['rev-list', '--objects', 'HEAD']).length).toBeGreaterThan(2 * 1024 * 1024);
    const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
    expect(result.stderr).toMatch(/old-config\.ts \[history [a-f0-9]{12}\]:1: credential token/);
    expect(result.stderr).not.toContain(token);
    expect(result.status).toBe(1);
  });

  it('stops instead of passing when the history cannot be read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'branchloom-broken-history-'));
    temporary.push(dir);
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
      return result.stdout.trim();
    };
    git('init', '-q');
    git('config', 'user.name', 'Synthetic Test');
    git('config', 'user.email', 'synthetic@example.invalid');
    writeFileSync(join(dir, 'readme.md'), '# First\n');
    git('add', 'readme.md');
    git('commit', '-qm', 'first');
    const first = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'readme.md'), '# Second\n');
    git('commit', '-qam', 'second');
    rmSync(join(dir, '.git', 'objects', first.slice(0, 2), first.slice(2)), { force: true });
    const result = spawnSync(process.execPath, [guard], { cwd: dir, encoding: 'utf8' });
    expect(result.stdout).not.toContain('passed');
    expect(result.status).not.toBe(0);
  });
});
