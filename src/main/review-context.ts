import { spawnSync } from 'node:child_process';
import { scanModelContext } from './sensitive-content';
import { sensitivePath } from './team-member-content-scan';

/** Characters beside the diff, about 17,000 tokens at most. */
const MAX_AROUND = 60_000;
/** One large file must not take the room of all others. */
const MAX_FILE = 30_000;
const MAX_NAMES = 3_000;
const MAX_READ = 32 * 1024 * 1024;
/** Git unpacks every file it searches. Kinds of files the change does not touch are only searched while there is room, so no pictures or sounds. */
const MAX_SEARCH = 10 * 1024 * 1024;
/** The app stands still meanwhile, and a review can do without all this. */
const MAX_WAIT = 5_000;

/** Every line of a file begins with a space, a plus or a minus, so only Git's own headers can match here. */
export const changedFiles = (diff: string) => diff.split(/^(?=diff --git )/m);
export const fileName = (file: string) => (/^(?:Binary files .+ and|\+\+\+) "?b\/(.+?)"?(?: differ|\t)?$/m.exec(file)
  ?? /^(?:Binary files|---) "?a\/(.+?)"?(?: and \/dev\/null differ|\t)?$/m.exec(file))?.[1] ?? '…';

interface ProjectFile { id: string; size: number; path: string }

const WORD = /[\p{L}_$][\p{L}\p{N}_$-]*/gu;
/** Files many folders have. A change with such a word hardly ever means that file. */
const COMMON = new Set(['app', 'config', 'index', 'init', 'license', 'main', 'package', 'readme', 'style', 'styles', 'test', 'tests', 'types', 'util', 'utils']);
const stem = (path: string) => path.slice(path.lastIndexOf('/') + 1).split('.')[0]!;
const ending = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
const telling = (name: string) => name.length > 2 && !COMMON.has(name.toLowerCase());

type Git = (args: string[], input?: string) => Buffer | null;

/** Ordinary files only. A link or another repository has no text of its own. */
const filesOf = (git: Git, commit: string): ProjectFile[] => (git(['ls-tree', '-r', '-z', '--long', commit])?.toString('utf8') ?? '').split('\0').flatMap(line => {
  const found = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t(.+)$/s.exec(line);
  return found ? [{ id: found[1]!, size: Number(found[2]), path: found[3]! }] : [];
});

/** What a change builds on, at the reviewed commit: its own files as a whole, the files it names and the ones that name them.
 * A reviewer sees nothing else of the project, and held work back for a line right beside the change that no agent could have shown it.
 * This is only an extra. What does not fit, takes too long or must not go along is left out and named. */
export function filesAround(path: string, commit: string, evidence: string, wait = MAX_WAIT): string {
  const until = Date.now() + wait;
  let late = false;
  const git: Git = (args, input) => {
    const result = spawnSync('git', ['--no-pager', ...args], { cwd: path, input, windowsHide: true, timeout: Math.max(1, until - Date.now()), maxBuffer: MAX_READ,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    late ||= (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
    return result.error || result.status !== 0 ? null : result.stdout;
  };
  const own = new Map(changedFiles(evidence).slice(1).map(text => [fileName(text), text]));
  const files = filesOf(git, commit).filter(file => !sensitivePath(file.path));
  const words = new Set([...own.values()].flatMap(text => text.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++ ')).flatMap(line => line.match(WORD) ?? [])));
  const kinds = new Set([...own.keys()].map(ending));
  const nearest = (a: ProjectFile, b: ProjectFile) => Number(kinds.has(ending(b.path))) - Number(kinds.has(ending(a.path))) || a.size - b.size;
  const stems = [...new Set([...own.keys()].map(stem).filter(telling))].slice(0, 40);
  const sizes = new Map<string, number>();
  for (const file of files) sizes.set(ending(file.path), (sizes.get(ending(file.path)) ?? 0) + file.size);
  let search = MAX_SEARCH;
  const searched = [...sizes].filter(([kind]) => /^[\w-]+$/.test(kind)).sort(([a, x], [b, y]) => Number(kinds.has(b)) - Number(kinds.has(a)) || x - y)
    .filter(([kind, size]) => (search -= size) >= 0 || kinds.has(kind)).map(([kind]) => `:(icase)*.${kind}`);
  const users = new Set(stems.length && searched.length ? git(['grep', '-l', '-z', '-w', '-F', '-I', ...stems.flatMap(name => ['-e', name]), commit, '--', ...searched])?.toString('utf8')
    .split('\0').map(line => line.slice(commit.length + 1)) : []);
  const others = files.filter(file => !own.has(file.path));
  const named = others.filter(file => telling(stem(file.path)) && words.has(stem(file.path)));
  const wanted = [
    // The diff already holds every line of a new file.
    ...files.filter(file => own.has(file.path) && !/^new file mode /m.test(own.get(file.path)!.split('\n@@ ')[0]!)),
    ...named.sort(nearest), ...others.filter(file => users.has(file.path) && !named.includes(file)).sort(nearest),
  ];
  let room = MAX_AROUND;
  const picked = wanted.filter(({ size }) => size <= Math.min(MAX_FILE, room) && (room -= size, true));
  const found = picked.length ? git(['cat-file', '--batch'], picked.map(({ id }) => `${id}\n`).join('')) : null;
  const shown = new Set<string>();
  let at = 0;
  const texts = !found ? [] : picked.flatMap(file => {
    const start = found.indexOf(10, at) + 1;
    at = start + file.size + 1;
    const text = found.toString('utf8', start, start + file.size);
    if (text.includes('\0') || scanModelContext([{ field: 'Agentenauftrag', text }]).length) return [];
    shown.add(file.path);
    return [`===== ${file.path} (${own.has(file.path) ? 'changed, here as a whole' : 'not changed'})\n${text.trimEnd()}`];
  });
  const rest = [...wanted, ...others].map(file => file.path).filter(name => !shown.has(name) && !own.has(name));
  const names: string[] = [];
  let length = 0;
  for (const name of new Set(rest)) if ((length += name.length + 2) <= MAX_NAMES) names.push(name); else break;
  const more = new Set(rest).size - names.length;
  return [...texts, ...(late ? ['Not everything around the change could be read in time.'] : []), ...(names.length ? [`Also in the project, not shown: ${names.join(', ')}${more ? ` and ${more} more` : ''}`] : [])].join('\n\n');
}
