/** The npm script of the project, as it stands in its folder right now. `fingerprint` covers its pre and post scripts as well. */
export interface TestCommand { name: string; steps: string[]; fingerprint: string }
/**
 * Whether the test runs by itself after code changes. 'changed': the approval was for another command.
 * `command` is null when no script is chosen, or the project no longer has it.
 */
export interface TestApproval { state: 'off' | 'on' | 'changed'; script: string | null; command: TestCommand | null; scripts: string[];
  /** The "test" script as long as nobody chose a command. */ offer?: TestCommand }

/** Why a test has no result: the card has another command than the approved one, there was no copy of its work, or it was ended. */
export type TestProblem = 'command' | 'copy' | 'stopped' | 'interrupted' | 'changed';
export interface CardTest {
  id: string;
  /** 'auto' followed finished work without a click. */
  origin: 'person' | 'auto';
  script: string;
  state: 'running' | 'passed' | 'failed' | 'none';
  problem: TestProblem | null;
  /** It took too long and was ended. That counts as failed. */
  timeout: boolean;
  exitCode: number | null;
  /** The last part of what the test wrote. */
  output: string;
  startedAt: string;
  finishedAt: string | null;
  /** False once the work of the card looks different. Null when that cannot be read. */
  current: boolean | null;
}

/** Texts, pictures, sounds and models. No test looks at them, so changing only these runs none. */
const still = new Set(['md', 'mdx', 'txt', 'rst', 'adoc', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'ico', 'bmp', 'psd', 'ttf', 'otf', 'woff', 'woff2',
  'mp3', 'wav', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'glb', 'gltf', 'fbx', 'obj', 'blend', 'rbxm', 'rbxmx', 'usdz', 'stl', 'dae', '3ds']);
const stillNames = /^(?:licen[cs]e|notice|authors|changelog|\.gitignore|\.gitattributes|\.editorconfig)$/i;

export function changesCode(files: { path: string }[]): boolean {
  return files.some(({ path }) => {
    const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    return !stillNames.test(name) && !(name.includes('.') && still.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase()));
  });
}

const logic = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'swift', 'm', 'mm', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'fs',
  'vb', 'php', 'lua', 'luau', 'gd', 'dart', 'ex', 'exs', 'erl', 'clj', 'hs', 'ml', 'pl', 'r', 'jl', 'sh', 'ps1', 'sql']);
const generated = /(?:^|\/)(?:node_modules|dist|build|out|vendor|coverage|target|bin|obj)\/|\.min\.[a-z]+$|\.(?:generated|g)\.[a-z]+$|\.d\.[mc]?ts$/i;
const parts = (path: string) => { const all = path.replaceAll('\\', '/').split('/'); return { folders: all.slice(0, -1), name: all.at(-1)! }; };
const hasLogic = (path: string) => logic.has(path.slice(path.lastIndexOf('.') + 1).toLowerCase());

/** By the names that test tools look for. */
export function isTestFile(path: string): boolean {
  const { folders, name } = parts(path);
  return hasLogic(name) && (folders.some(folder => /^(?:tests?|__tests__|specs?|e2e|cypress)$|\.tests?$/i.test(folder))
    || /[._-](?:test|spec|cy)\.[a-z]+$|^test_/i.test(name) || /[a-z0-9]Tests?\.[a-z]+$/.test(name));
}

/** So much new code without any test is worth asking about. In the history of Branchloom itself no change above three lines came without one. */
export const MISSING_TEST_LINES = 40;
export function newCodeLines(files: { path: string; added: number }[]): number {
  return files.filter(({ path }) => hasLogic(path) && !isTestFile(path) && !generated.test(path.replaceAll('\\', '/'))).reduce((sum, file) => sum + file.added, 0);
}
