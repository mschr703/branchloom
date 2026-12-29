import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import type { ApproveCardScript, CardScriptsView, ReviewCardScript, RunningCardScript, ScriptFile, ScriptKind, ScriptReview, WaitingCard } from '../shared/card-scripts';
import { cardBase, readSetting, repositoryOf, writeSetting, type Repository } from './git-defaults';
import { letGoOnceStopped } from './stopped-output';
import type { StudioStore } from './store';
import { CHECK_BUDGET_MS, gitOptions, localGitEnvironment, verifiedCardWorktree } from './worktree-inspection';
import { agentProbeEnvironment } from './agent-run-environment';
import { gitPathEnvironment } from './git-long-paths';

const MAX_TEXT = 4_000, MAX_STEPS = 20, MAX_FILES = 20, MAX_FILE = 256 * 1024, MAX_OUTPUT = 4_000, LIMIT_MINUTES = 15;

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', [...gitOptions, ...args], { cwd, env: localGitEnvironment(), encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Git konnte die Dateien des Skripts nicht lesen.');
  return result.stdout;
}

// What exactly is approved

function stepsOf(text: unknown): string[] {
  if (typeof text !== 'string' || text.length > MAX_TEXT || /[^\P{Cc}\r\n\t]/u.test(text)) throw new Error(`Das Skript darf höchstens ${MAX_TEXT} Zeichen und keine Steuerzeichen enthalten.`);
  const steps = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!steps.length) throw new Error('Das Skript ist leer.');
  if (steps.length > MAX_STEPS) throw new Error(`Mehr als ${MAX_STEPS} Befehle gehen nicht.`);
  return steps;
}

/** Reads the files of one state of the repository: the commit that new folders start from, or a card folder as it is right now. */
interface Source { paths: Map<string, string>; prefix: string; read(path: string): string }
const folded = (path: string) => path.normalize('NFC').toLowerCase();
const byName = (paths: string[]) => new Map(paths.map(path => [folded(path), path]));

function commitSource(root: string, commit: string, prefix: string): Source {
  const entries = git(root, 'ls-tree', '-r', '-z', '--full-tree', commit).split('\0').filter(Boolean).map(line => /^(\d+) \S+ (\S+)\t([^]+)$/.exec(line)!.slice(1) as [string, string, string]);
  const blobs = new Map(entries.map(([mode, blob, path]) => [path, { mode, blob }]));
  return { prefix, paths: byName([...blobs.keys()]), read(path) {
    const { mode, blob } = blobs.get(path)!;
    if (!mode.startsWith('100')) throw new Error(`${path} ist eine Verknüpfung oder ein anderes Repository. Nenne die Datei selbst.`);
    return git(root, 'cat-file', 'blob', blob);
  } };
}
function folderSource(root: string, prefix: string): Source {
  const top = realpathSync.native(root);
  return { prefix, paths: byName([...new Set(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean))].filter(path => lstatSync(join(root, path), { throwIfNoEntry: false }))), read(path) {
    const place = join(top, path);
    if (realpathSync.native(place) !== place || !statSync(place).isFile()) throw new Error(`${path} ist eine Verknüpfung oder ein anderes Repository. Nenne die Datei selbst.`);
    if (statSync(place).size > MAX_FILE) throw new Error(`${path} ist zu groß, um es vor einer Freigabe zu lesen.`);
    return readFileSync(place, 'utf8');
  } };
}

/** Every file of the repository that the text names. A name that fits several places counts for all of them, so nothing is left out quietly. */
function filesOf(steps: string[], source: Source): ScriptFile[] {
  const found = new Map<string, 'file' | 'scripts'>();
  const add = (path: string | undefined) => { if (path) found.set(path, posix.basename(path) === 'package.json' ? 'scripts' : 'file'); };
  const at = (name: string) => source.paths.get(folded(posix.join(source.prefix, name)));
  for (const step of steps) {
    const names = [...step.matchAll(/"([^"]+)"|'([^']+)'/g)].map(match => match[1] ?? match[2]!).concat(step.split(/[\s"'`;&|<>()=,]+/))
      .map(name => posix.normalize(name.replaceAll('\\', '/'))).filter(name => name && name !== '.' && !name.startsWith('../') && !name.startsWith('/'));
    const managed = names.some(name => /^(?:npm|npx|pnpm|yarn|bun)(?:\.cmd|\.exe)?$/i.test(name));
    if (managed) add(at('package.json'));
    if (names.includes('make')) add(at('Makefile'));
    for (const name of names) {
      if (managed) add(at(`${name}/package.json`));
      const direct = at(name);
      if (direct) { add(direct); continue; }
      if (!name.includes('.')) continue;
      for (const [other, path] of source.paths) if (other.endsWith(`/${folded(name)}`)) add(path);
      if (found.size > MAX_FILES) throw new Error(`„${name}“ gibt es im Repository zu oft. Nenne den Pfad vom Projektordner aus.`);
    }
  }
  if (found.size > MAX_FILES) throw new Error(`Das Skript nennt mehr als ${MAX_FILES} Dateien des Repositories.`);
  return [...found].sort(([left], [right]) => left < right ? -1 : 1).map(([path, part]) => {
    const text = source.read(path).replaceAll('\r\n', '\n');
    if (text.length > MAX_FILE || text.includes('\0')) throw new Error(`${path} lässt sich vor einer Freigabe nicht lesen.`);
    if (part === 'file') return { path, part, content: text };
    let scripts: unknown;
    try { scripts = (JSON.parse(text) as { scripts?: unknown }).scripts ?? {}; } catch { throw new Error(`${path} ist kein gültiges JSON.`); }
    return { path, part, content: JSON.stringify(scripts, null, 2) };
  });
}

interface Version { token: string; files: Record<string, string> }
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
function versionOf(repositoryId: string, kind: ScriptKind, steps: string[], files: ScriptFile[]): Version {
  const hashes = Object.fromEntries(files.map(file => [file.path, hash(file.content)]));
  return { token: hash(JSON.stringify([repositoryId, kind, steps, hashes])), files: hashes };
}

// Settings on this device. They never come from or go to a team.

interface Saved { text: string; approvedAt: string; versions: Version[] }
type AllSaved = Partial<Record<ScriptKind, Saved>>;
const settingKey = (repositoryId: string) => `card_scripts:${repositoryId}`, waitingKey = (cardId: string) => `card_script_waiting:${cardId}`;
const saved = (store: StudioStore, repositoryId: string) => (readSetting(store, settingKey(repositoryId)) ?? {}) as AllSaved;
const isKind = (kind: unknown): kind is ScriptKind => kind === 'prepare' || kind === 'stop';
export const hasScript = (store: StudioStore, repositoryId: string, kind: ScriptKind) => Boolean(saved(store, repositoryId)[kind]);

const prefixOf = (projectPath: string) => git(projectPath, 'rev-parse', '--show-prefix').trim();
function sourceFor(store: StudioStore, projectId: string, root: string, cardId?: string): Source {
  const project = store.project(projectId), prefix = prefixOf(project.path);
  if (cardId === undefined) return commitSource(root, cardBase(store, projectId)?.commit ?? git(root, 'rev-parse', '--verify', 'HEAD^{commit}').trim(), prefix);
  const record = store.cardWorktree(cardId);
  if (!record || record.projectId !== projectId) throw new Error('Diese Karte hat keinen eigenen Arbeitsordner in diesem Projekt.');
  return folderSource(record.path, prefix);
}

function changedFiles(store: StudioStore, projectId: string, repository: Repository, kind: ScriptKind, script: Saved, cardId: string): string[] {
  const steps = stepsOf(script.text), version = versionOf(repository.id, kind, steps, filesOf(steps, sourceFor(store, projectId, repository.root, cardId)));
  if (script.versions.some(item => item.token === version.token)) return [];
  const approved = script.versions.at(-1)!.files;
  return [...new Set([...Object.keys(approved), ...Object.keys(version.files)])].filter(path => approved[path] !== version.files[path]).sort();
}

export function cardScripts(store: StudioStore, projectId: string): CardScriptsView {
  const repository = repositoryOf(store.project(projectId).path), all = saved(store, repository.id), waiting: WaitingCard[] = [];
  for (const { cardId } of store.cardWorktreesForProject(projectId)) {
    const kind = readSetting(store, waitingKey(cardId)), script = isKind(kind) ? all[kind] : undefined;
    if (!isKind(kind) || !script) continue;
    try {
      const files = changedFiles(store, projectId, repository, kind, script, cardId);
      if (files.length) waiting.push({ cardId, title: store.card(cardId).title, kind, files });
    } catch { /* The next start names the reason. */ }
  }
  const shown = (script?: Saved) => script ? { text: script.text, approvedAt: script.approvedAt } : null;
  return { projectId, repositoryId: repository.id, prepare: shown(all.prepare), stop: shown(all.stop), waiting };
}

function sameRepository(store: StudioStore, input: { projectId: string; repositoryId: string }): Repository {
  const repository = repositoryOf(store.project(input.projectId).path);
  if (repository.id !== input.repositoryId) throw new Error('Im Projektordner liegt jetzt ein anderes Repository. Bitte neu laden.');
  return repository;
}
function look(store: StudioStore, input: ReviewCardScript): { review: ScriptReview; version: Version } {
  if (!isKind(input?.kind)) throw new Error('Dieses Skript gibt es nicht.');
  const repository = sameRepository(store, input), steps = stepsOf(input.text), files = filesOf(steps, sourceFor(store, input.projectId, repository.root, input.cardId));
  const version = versionOf(repository.id, input.kind, steps, files);
  return { version, review: { kind: input.kind, steps, files, token: version.token } };
}

/** Reading only. Shows what an approval would cover. */
export const reviewCardScript = (store: StudioStore, input: ReviewCardScript): ScriptReview => look(store, input).review;

export function approveCardScript(store: StudioStore, input: ApproveCardScript): CardScriptsView {
  if (input?.confirmed !== true) throw new Error('Ohne deine Freigabe startet Branchloom kein Skript.');
  const { version } = look(store, input);
  if (version.token !== input.token) throw new Error('Das Skript oder eine Datei daraus hat sich seit der Prüfung geändert. Bitte noch einmal prüfen.');
  const all = saved(store, input.repositoryId), before = all[input.kind], text = input.text.trim();
  // An approval for one card adds its version. Any other text starts anew.
  const versions = input.cardId !== undefined && before?.text === text ? before.versions.filter(item => item.token !== version.token) : [];
  writeSetting(store, settingKey(input.repositoryId), { ...all, [input.kind]: { text, approvedAt: new Date().toISOString(), versions: [...versions, version].slice(-50) } satisfies Saved });
  return cardScripts(store, input.projectId);
}

export function removeCardScript(store: StudioStore, input: { projectId: string; repositoryId: string; kind: ScriptKind }): CardScriptsView {
  if (!isKind(input?.kind)) throw new Error('Dieses Skript gibt es nicht.');
  const all = saved(store, sameRepository(store, input).id);
  delete all[input.kind];
  writeSetting(store, settingKey(input.repositoryId), all);
  return cardScripts(store, input.projectId);
}

// Running

type Ending = 'app' | 'person' | 'late';
const running = new Map<string, { now: RunningCardScript; end(why: Ending): void }>();
export const scriptRuns = (cardId: string) => running.has(cardId);
export const runningCardScript = (cardId: string): RunningCardScript | null => running.get(cardId)?.now ?? null;
/** On request of the person. The next start begins with the first command again. */
export function endCardScript(cardId: string): void { running.get(cardId)?.end('person'); }
/** Before the app closes. A script that is not finished starts over next time. */
export function endCardScripts(): void { for (const { end } of running.values()) end('app'); }

function endTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}
function environment(): NodeJS.ProcessEnv {
  return { ...agentProbeEnvironment('custom'), ...gitPathEnvironment, GIT_TERMINAL_PROMPT: '0', NoDefaultCurrentDirectoryInExePath: '1' };
}
function start(step: string, cwd: string): ChildProcess {
  const options = { cwd, env: environment(), stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], windowsHide: true };
  if (process.platform !== 'win32') return spawn('/bin/sh', ['-c', step], { ...options, detached: true });
  return spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `"${step}"`], { ...options, windowsVerbatimArguments: true });
}

async function runSteps(cardId: string, kind: ScriptKind, steps: string[], check: () => Promise<string>): Promise<void> {
  if (running.has(cardId)) throw new Error('Für diese Karte läuft schon ein Skript.');
  let ended: Ending | null = null, child: ChildProcess | null = null, release = () => { /* Nothing runs yet. */ };
  const end = (why: Ending) => { ended ??= why; if (child) endTree(child); release(); }, now = { kind, step: steps[0]! };
  running.set(cardId, { now, end });
  const limit = setTimeout(() => end('late'), LIMIT_MINUTES * 60_000);
  try {
    for (const step of steps) {
      // The previous command can change the next script, branch or folder. Recheck before every spawn.
      const cwd = await check();
      if (ended) throw new Error('Das Skript wurde vor dem nächsten Befehl beendet.');
      let output = '';
      now.step = step;
      const code = await new Promise<number | null>(resolve => {
        child = start(step, cwd);
        release = letGoOnceStopped(child, () => ended !== null);
        const collect = (data: Buffer) => { output = (output + data.toString('utf8')).slice(-MAX_OUTPUT); };
        child.stdout!.on('data', collect); child.stderr!.on('data', collect);
        child.on('error', error => { output += error.message; resolve(null); }).on('close', resolve);
        if (ended) endTree(child);
      });
      if (ended) throw new Error(`„${step}“ wurde ${ended === 'late' ? `nach ${LIMIT_MINUTES} Minuten beendet` : ended === 'person' ? 'von dir beendet' : 'beendet, weil Branchloom schließt'}.`);
      // eslint-disable-next-line no-control-regex
      if (code !== 0) throw new Error(`Der Befehl „${step}“ ist fehlgeschlagen${code === null ? '' : ` (Code ${code})`}.\n${output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim()}`.trim());
    }
  } finally { clearTimeout(limit); running.delete(cardId); }
}

/** Runs the script only if this folder holds exactly an approved version of everything it names. */
export async function runCardScript(store: StudioStore, cardId: string, kind: ScriptKind): Promise<void> {
  const { projectId } = store.card(cardId), project = store.project(projectId), repository = repositoryOf(project.path), script = saved(store, repository.id)[kind], record = store.cardWorktree(cardId);
  if (!script || !record || record.projectId !== projectId) return;
  await runSteps(cardId, kind, stepsOf(script.text), async () => {
    await verifiedCardWorktree(store, record, repository.root, repository.commonDir, Date.now() + CHECK_BUDGET_MS);
    const approved = saved(store, repository.id)[kind];
    if (!approved || approved.text !== script.text ||
        store.project(projectId).path !== project.path || store.cardWorktree(cardId)?.path !== record.path)
      throw new Error('Die Skriptfreigabe oder der Arbeitsordner hat sich geändert. Prüfe die Git-Vorgaben des Projekts.');
    sameRepository(store, { projectId, repositoryId: repository.id });
    const cwd = join(realpathSync.native(record.path), prefixOf(project.path));
    if (relative(cwd, realpathSync.native(cwd))) throw new Error('Der Arbeitsordner verweist auf einen anderen Ordner.');
    const files = changedFiles(store, projectId, repository, kind, approved, cardId);
    if (files.length) {
      writeSetting(store, waitingKey(cardId), kind);
      throw new Error(`Das ${kind === 'prepare' ? 'Vorbereitungsskript' : 'Stoppskript'} wurde nicht gestartet. ${files.join(', ')} ist in dieser Karte anders als in der freigegebenen Fassung. Prüfe sie in den Git-Vorgaben des Projekts.`);
    }
    store.db.prepare('DELETE FROM settings WHERE key=?').run(waitingKey(cardId));
    return cwd;
  });
}
export const runStopScript = (store: StudioStore, cardId: string) => runCardScript(store, cardId, 'stop');

// Which folder still needs its preparation

const preparedKey = (cardId: string) => `card_prepared:${cardId}`;
export const preparation = (store: StudioStore, cardId: string) => readSetting(store, preparedKey(cardId)) as { state: 'open' | 'done'; at: string } | null;
export function notePreparation(store: StudioStore, cardId: string, state: 'open' | 'done' | null): void {
  if (state) writeSetting(store, preparedKey(cardId), { state, at: new Date().toISOString() });
  else store.db.prepare('DELETE FROM settings WHERE key IN (?,?)').run(preparedKey(cardId), waitingKey(cardId));
}
