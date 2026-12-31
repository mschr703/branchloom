import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { filesAround } from '../../src/main/review-context';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function project(before: Record<string, string | Buffer>, wait?: number) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-review-context-'));
  roots.push(root);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const save = (files: Record<string, string | Buffer>) => {
    for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), content); }
    git('add', '.');
    git('commit', '-qm', 'Change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  const base = save(before);
  return (files: Record<string, string | Buffer>) => {
    const head = save(files);
    return filesAround(root, head, `Commit records:\ncommit ${head}\n\nCommitted diff:\n${git('-c', 'core.quotePath=false', 'diff', `${base}..${head}`)}`, wait);
  };
}
const module = (first: string, lines = 30) => `${first}\n${Array.from({ length: lines }, (_, index) => `local line${index} = ${index}\n`).join('')}return {}\n`;

it('shows the changed files as a whole, the files they name and the ones that name them', () => {
  const around = project({
    'src/Wagen.luau': module('local WAND = 0.4'), 'src/Sitzgruppe.luau': 'return { GROESSE = 6 }\n',
    'src/WagenStart.server.luau': 'require(script.Parent.Wagen).bauen()\n', 'src/Gespraech.luau': 'return { text = "Hallo" }\n',
  })({ 'src/Wagen.luau': module('local WAND = 0.4').replace('return {}', 'return require(script.Parent.Sitzgruppe)'), 'src/Reihe.luau': 'return "new"\n' });
  // The first line of the changed file is far outside of what a diff shows.
  expect(around).toMatch(/^===== src\/Wagen\.luau \(changed, here as a whole\)\nlocal WAND = 0\.4\n/);
  expect(around).toContain('===== src/Sitzgruppe.luau (not changed)\nreturn { GROESSE = 6 }');
  expect(around).toContain('===== src/WagenStart.server.luau (not changed)\nrequire(script.Parent.Wagen).bauen()');
  // The diff already holds the new file, and a name alone says that the other one exists.
  expect(around).not.toContain('return "new"');
  expect(around).not.toContain('Hallo');
  expect(around.endsWith('Also in the project, not shown: src/Gespraech.luau')).toBe(true);
}, 30_000);

it('leaves out what is too large, a picture or could hold sign-in data, and never hands over such a name', () => {
  const key = `token = "ghp_${'a1B2'.repeat(9)}"\n`;
  const around = project({
    'Strecke.luau': module('return 1', 3), 'Gelaende.luau': module('return 2', 3000), 'Zugang.luau': key, 'secrets.luau': 'return 3\n',
    'Bild.luau': Buffer.from([0x89, 0x50, 0, 1, 2, 0]), 'Haltestelle.luau': 'return 4\n',
  })({ 'Strecke.luau': module('return 1', 3) + '-- Gelaende Zugang secrets Bild Haltestelle\n' });
  expect(around).toContain('===== Haltestelle.luau (not changed)\nreturn 4');
  expect(around).not.toContain('ghp_');
  expect(around).not.toContain('secrets.luau');
  expect(around).not.toContain('\0');
  expect(around).toContain('Also in the project, not shown: ');
  for (const name of ['Gelaende.luau', 'Zugang.luau', 'Bild.luau']) expect(around.split('not shown: ')[1]).toContain(name);
}, 30_000);

it('also finds the files of another kind that name a changed one', () => {
  const around = project({ 'src/wagen.css': '.seat { width: 2rem }\n', 'src/Wagen.tsx': "import './wagen.css';\n", 'src/Bild.png': Buffer.from([0x89, 0x50, 0, 1]) })(
    { 'src/wagen.css': '.seat { width: 3rem }\n' });
  expect(around).toContain("===== src/Wagen.tsx (not changed)\nimport './wagen.css';");
}, 30_000);

it('never holds up a review for this extra, and says what is missing', () => {
  const around = project({ 'src/Wagen.luau': 'return 1\n', 'src/Start.luau': 'require(script.Parent.Wagen)\n' }, 0)({ 'src/Wagen.luau': 'return 2\n' });
  expect(around).toBe('Not everything around the change could be read in time.');
}, 30_000);

it('keeps to its room and says how many files stay unnamed', () => {
  const files = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`src/Baustein${index}.luau`, `return ${index}\n${'-- a long line of an ordinary module\n'.repeat(40)}`]));
  const around = project({ ...files, 'src/Liste.luau': 'return {}\n' })({ 'src/Liste.luau': `return { ${Object.keys(files).map(name => name.slice(4, -5)).join(', ')} }\n` });
  expect(around.length).toBeLessThan(66_000);
  expect(around.split('\n===== ').length).toBeGreaterThan(30);
  expect(around).toMatch(/ and \d+ more$/);
}, 60_000);
