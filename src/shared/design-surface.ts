/** One path of a finished change. Binary files report no lines. */
export interface ChangedPath { path: string; status: 'added' | 'modified' | 'deleted'; added: number; removed: number }

/** What one project counts as design besides the common endings. Leaving out wins over everything else. */
export interface SurfaceRules { also: string[]; except: string[] }
export const DEFAULT_SURFACE: SurfaceRules = { also: [], except: [] };

export interface SurfaceLimits { files: number; lines: number }
export const DEFAULT_SURFACE_LIMITS: SurfaceLimits = { files: 3, lines: 120 };

export interface SurfaceSize {
  size: 'none' | 'small' | 'larger';
  files: number;
  lines: number;
  /** New 3D models. A single one already counts as larger work. */
  models: number;
  /** The largest changes first. */
  paths: string[];
}

export type DesignMode = 'off' | 'suggest' | 'larger' | 'any';
export interface DesignCase {
  mode: DesignMode;
  /** Null when Git could not show the change. */
  surface: SurfaceSize | null;
  /** A person said on this card that no design review is wanted. */
  declined: boolean;
  /** A person put the design reviewer on this card. */
  assigned: boolean;
  labelled: boolean;
}
export interface DesignDecision {
  action: 'none' | 'image' | 'suggest' | 'review';
  reason: 'off' | 'declined' | 'unreadable' | 'assigned' | 'label' | 'no-surface' | 'small' | 'larger' | 'any';
}

const MAX_RULES = 30;
const MAX_RULE_LENGTH = 200;

const surfaceEndings = new Set(['css', 'scss', 'sass', 'less', 'styl', 'html', 'htm', 'vue', 'svelte', 'astro', 'tsx', 'jsx', 'hbs', 'ejs', 'pug', 'erb', 'twig',
  'xaml', 'axaml', 'qml', 'storyboard', 'xib', 'uxml', 'uss', 'tscn', 'shader', 'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'ico', 'ttf', 'otf', 'woff', 'woff2']);
const modelEndings = new Set(['glb', 'gltf', 'fbx', 'obj', 'blend', 'rbxm', 'rbxmx', 'usdz', 'stl', 'dae', '3ds']);
/** These languages mix logic and screens, so only the folder tells which one it is. */
const mixedEndings = new Set(['lua', 'luau', 'dart', 'swift', 'kt', 'cs', 'gd']);
const surfaceFolders = new Set(['ui', 'gui', 'hud', 'screens', 'views', 'widgets', 'menus', 'pages', 'components']);
const ignoredFolders = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'test', 'tests', '__tests__', '__snapshots__', 'spec']);

const cleanPath = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '');

/** Walks back to the last star only, so its time stays bounded by both lengths. */
function matchesText(text: string, pattern: string): boolean {
  let at = 0, want = 0, star = -1, from = 0;
  while (at < text.length) {
    if (pattern[want] === '*') { star = want++; from = at; }
    else if (want < pattern.length && pattern[want] === text[at]) { want++; at++; }
    else if (star >= 0) { want = star + 1; at = ++from; }
    else return false;
  }
  while (pattern[want] === '*') want++;
  return want === pattern.length;
}

function matchesParts(parts: string[], pattern: string[]): boolean {
  let at = 0, want = 0, star = -1, from = 0;
  while (at < parts.length) {
    if (pattern[want] === '**') { star = want++; from = at; }
    else if (want < pattern.length && matchesText(parts[at]!, pattern[want]!)) { want++; at++; }
    else if (star >= 0) { want = star + 1; at = ++from; }
    else return false;
  }
  while (pattern[want] === '**') want++;
  return want === pattern.length;
}

/** The same reading as in a Git ignore file: a rule with a folder in front starts at the project, a bare name fits anywhere. */
function follows(path: string, rule: string): boolean {
  const parts = path.split('/');
  if (/^\.[^/*]+$/.test(rule)) return path.endsWith(rule);
  const folder = rule.endsWith('/');
  const pattern = (folder ? rule.slice(0, -1) : rule).split('/');
  if (folder) return matchesParts(parts, [...(pattern.length === 1 ? ['**'] : []), ...pattern, '*', '**']);
  return matchesParts(parts, [...(pattern.length === 1 ? ['**'] : []), ...pattern]);
}

/** Tells design from other work by the path alone. No model decides here. */
export function surfaceKind(input: string, rules: SurfaceRules): 'surface' | 'model' | null {
  const original = cleanPath(input);
  const path = original.toLowerCase();
  const listed = (list: string[]) => list.some(rule => follows(path, rule.toLowerCase()));
  if (listed(rules.except)) return null;
  const parts = path.split('/');
  const name = parts.pop()!;
  const ending = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  if (listed(rules.also)) return modelEndings.has(ending) ? 'model' : 'surface';
  if (parts.some(part => ignoredFolders.has(part)) || /\.(?:test|spec)\.[a-z]+$/.test(name)) return null;
  if (modelEndings.has(ending)) return 'model';
  if (surfaceEndings.has(ending)) return 'surface';
  return mixedEndings.has(ending) && parts.some(part => surfaceFolders.has(part)) ? 'surface' : null;
}

export function checkedSurfaceRules(value: SurfaceRules): SurfaceRules {
  const refuse = () => new Error(`Designdateien: Bis zu ${MAX_RULES} Ordner, Endungen oder Muster mit höchstens ${MAX_RULE_LENGTH} Zeichen angeben.`);
  const checked = (list: unknown): string[] => {
    if (!Array.isArray(list) || list.length > MAX_RULES || list.some(rule => typeof rule !== 'string')) throw refuse();
    const clean = [...new Set((list as string[]).map(rule => cleanPath(rule.trim())).filter(Boolean))];
    // A rule for everything would send every change into a design review, or none at all.
    if (clean.some(rule => rule.length > MAX_RULE_LENGTH || /[\x00-\x1f\x7f]/.test(rule) || rule.split('/').includes('..') || !/[^*/.]/.test(rule))) throw refuse();
    return clean;
  };
  return { also: checked(value?.also), except: checked(value?.except) };
}

export function surfaceSize(files: ChangedPath[], rules: SurfaceRules, limits: SurfaceLimits): SurfaceSize {
  const found = files.flatMap(file => {
    const kind = surfaceKind(file.path, rules);
    return kind ? [{ ...file, kind, lines: file.added + file.removed }] : [];
  });
  const lines = found.reduce((sum, file) => sum + file.lines, 0);
  const models = found.filter(file => file.kind === 'model' && file.status === 'added').length;
  const larger = models > 0 || (found.length >= limits.files && lines >= limits.lines);
  return { size: !found.length ? 'none' : larger ? 'larger' : 'small', files: found.length, lines, models,
    paths: found.sort((a, b) => b.lines - a.lines).map(file => file.path) };
}

/** Decided after the work, from what really changed. A wish of a person counts more than the size, and switching it off counts most. */
export function designDecision({ mode, surface, declined, assigned, labelled }: DesignCase): DesignDecision {
  if (declined) return { action: 'none', reason: 'declined' };
  if (mode === 'off') return { action: 'none', reason: 'off' };
  if (!surface) return { action: 'none', reason: 'unreadable' };
  if (assigned) return { action: 'review', reason: 'assigned' };
  if (labelled) return { action: 'review', reason: 'label' };
  if (surface.size === 'none') return { action: 'none', reason: 'no-surface' };
  if (surface.size === 'larger') return { action: mode === 'suggest' ? 'suggest' : 'review', reason: 'larger' };
  return mode === 'any' ? { action: 'review', reason: 'any' } : { action: 'image', reason: 'small' };
}
