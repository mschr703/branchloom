import { approvedDescriptors, type Descriptor } from './extensions';
import type { SkillLanguage } from './review-skills';

/** Guides in text files that agents read when a task calls for them. The app never runs anything out of them. */
export const skillTopics = ['design', 'security', 'quality', 'code', 'roblox', 'other'] as const;
export type SkillTopic = typeof skillTopics[number];
export const skillLanguages: readonly SkillLanguage[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];
export type SkillText = Record<SkillLanguage, string>;

/** One fixed version. The digest covers the names and contents of all its files, so nobody can swap the text later. */
export interface PinnedSkill {
  title: string;
  repository: string;
  revision: string;
  /** Folder of the SKILL.md. Empty if it lies at the top. */
  path: string;
  files: string[];
  digest: string;
  /** Short name of the licence, or null if none was found. */
  license: string | null;
}
export interface CatalogSkill extends PinnedSkill { id: string; topic: SkillTopic; author: string; text: SkillText }
export interface SkillPack {
  id: string; topic: SkillTopic; title: SkillText; text: SkillText; skills: string[];
  /** Plugins that go well with it. Each one still needs its own permission. */
  plugins: string[];
  /** Programs the computer needs for it. The app names them and links to their maker, it never installs or runs one because a catalogue says so. */
  programs: PackProgram[];
}
export interface PackProgram { id: string; name: string; /** Page of the maker. */ url: string; required: boolean; text: SkillText }
/** A plugin only the next version of the app brings along. Program code never comes out of the catalogue. */
export interface UpcomingPlugin { id: string; version: string; name: string; text: SkillText }
export interface SkillCollection { repository: string; text: SkillText }
export interface SkillCatalog {
  format: 1;
  /** Grows with every change. The app never goes back to a lower one. */
  number: number;
  skills: CatalogSkill[];
  packs: SkillPack[];
  collections: SkillCollection[];
  plugins: UpcomingPlugin[];
  releases?: Descriptor[];
  /** Digests of skills and `id@version` of plugins that nobody should use any more. */
  withdrawn: { skills: string[]; plugins: string[] };
}

export const skillLimits = { files: 100, bytes: 640 * 1024, fileBytes: 256 * 1024, perProject: 40, listed: 400, catalogBytes: 1024 * 1024 } as const;
/** Licences that allow passing the text on. Everything else stays with whoever chose it. */
export const openLicenses: readonly string[] = ['MIT', 'MIT-0', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'MPL-2.0', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'Unlicense', 'GPL-3.0', 'AGPL-3.0'];
/** Found, but the text forbids copying or names terms of its own. */
export const RESTRICTED = 'restricted';
export const OWN_TERMS = 'own-terms';
export const mayShareSkill = ({ license }: Pick<PinnedSkill, 'license'>): boolean => license !== null && openLicenses.includes(license);

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const has = (value: unknown, fields: readonly string[]): value is Record<string, unknown> => record(value) && fields.every(field => Object.hasOwn(value, field));
/** A later catalogue may say more about an entry. This version keeps what it knows. */
const known = (value: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(fields.map(field => [field, value[field]]));
// Controls, direction marks and invisible characters could show a person something else than the agent reads.
const line = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most && value === value.trim()
  && !/[\0-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|\p{Cs}/u.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
export const validRepository = (value: unknown): value is string => typeof value === 'string' &&
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(value);
export const validRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** Windows keeps some names for devices and drops dots at the end. */
const segment = (part: string) => /^[A-Za-z0-9_.@-]{1,100}$/.test(part) && !/^\.{1,2}$/.test(part) && !part.endsWith('.')
  && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part);
export const validSkillPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 200 &&
  (value === '' || value.split('/').length <= 12 && value.split('/').every(segment));
export const readableFile = (path: string): boolean => /\.(?:md|txt)$/i.test(path);
const isLicense = (value: unknown): value is string | null => value === null || typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+-]{0,39}$/.test(value);

/** What names one skill, whatever its version. */
export const skillKey = ({ repository, path }: Pick<PinnedSkill, 'repository' | 'path'>): string => `${repository.toLowerCase()}/${path}`;

export function validPinnedSkill(value: Record<string, unknown>): boolean {
  const { files } = value;
  return line(value.title, 64) && validRepository(value.repository) && validRevision(value.revision) && validSkillPath(value.path) &&
    digest(value.digest) && isLicense(value.license) && Array.isArray(files) && files.length > 0 && files.length <= skillLimits.files &&
    files.every(file => file !== '' && validSkillPath(file) && readableFile(file)) && files.includes('SKILL.md') &&
    new Set(files.map(file => (file as string).toLowerCase())).size === files.length;
}
export const samePinnedSkill = (a: PinnedSkill, b: PinnedSkill): boolean => skillKey(a) === skillKey(b) && a.digest === b.digest &&
  a.revision === b.revision && a.title === b.title && a.license === b.license && a.files.length === b.files.length && a.files.every((file, index) => file === b.files[index]);
export const pinned = ({ title, repository, revision, path, files, digest: sum, license }: PinnedSkill): PinnedSkill =>
  ({ title, repository, revision, path, files: [...files], digest: sum, license });

const texts = (value: unknown, most: number): value is SkillText => has(value, skillLanguages) && skillLanguages.every(language => line(value[language], most));
const topic = (value: unknown): value is SkillTopic => skillTopics.some(item => item === value);
const list = (value: unknown, most: number): value is unknown[] => Array.isArray(value) && value.length <= most;

const skillFields = ['id', 'topic', 'title', 'author', 'license', 'repository', 'revision', 'path', 'files', 'digest', 'text'];
const packFields = ['id', 'topic', 'title', 'text', 'skills', 'plugins', 'programs'];
const programFields = ['id', 'name', 'url', 'required', 'text'];
const page = (value: unknown): value is string => {
  if (!line(value, 300) || !URL.canParse(value)) return false;
  const { protocol, username, password, port, hostname } = new URL(value);
  return protocol === 'https:' && !username && !password && !port && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(hostname);
};
const program = (value: unknown): value is PackProgram => has(value, programFields) && id(value.id) && line(value.name, 64) && page(value.url) &&
  typeof value.required === 'boolean' && texts(value.text, 200);
const pluginVersion = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

/**
 * Reads a catalogue from outside. A single entry this version does not understand, or one that is not in order, is left out
 * and counted. Without a proper frame nothing of it counts.
 */
export function readSkillCatalog(value: unknown): { catalog: SkillCatalog; skipped: number } | null {
  if (!record(value) || value.format !== 1 || !Number.isSafeInteger(value.number) || (value.number as number) < 1 ||
    !list(value.skills, 500) || !list(value.packs, 50) || !list(value.collections, 50) || !list(value.plugins, 50) || !has(value.withdrawn, ['skills', 'plugins']) ||
    !list(value.withdrawn.skills, 500) || !value.withdrawn.skills.every(digest) || !list(value.withdrawn.plugins, 200) ||
    !value.withdrawn.plugins.every(item => typeof item === 'string' && id(item.split('@')[0]) && pluginVersion.test(item.split('@').slice(1).join('@')))) return null;
  let skipped = 0;
  /** Every entry with a name of its own that passes, with the fields this version knows. */
  const read = <T>(entries: unknown[], fields: readonly string[], name: (item: Record<string, unknown>) => string[], fits: (item: Record<string, unknown>) => boolean): T[] => {
    const seen = new Set<string>();
    return entries.flatMap(item => {
      if (!has(item, fields) || !fits(item) || name(item).some(part => seen.has(part))) { skipped += 1; return []; }
      for (const part of name(item)) seen.add(part);
      return [known(item, fields) as T];
    });
  };
  const skills = read<CatalogSkill>(value.skills, skillFields, item => [item.id as string, skillKey(item as unknown as PinnedSkill)], item =>
    id(item.id) && topic(item.topic) && line(item.author, 64) && texts(item.text, 200) && validPinnedSkill(item) && mayShareSkill(item as unknown as PinnedSkill));
  const ids = new Set(skills.map(skill => skill.id));
  const packs = read<SkillPack>(value.packs, packFields, item => [item.id as string], item =>
    id(item.id) && topic(item.topic) && texts(item.title, 64) && texts(item.text, 240) && list(item.skills, skillLimits.perProject) && item.skills.length > 0 &&
    new Set(item.skills).size === item.skills.length && item.skills.every(skill => ids.has(skill as string)) && list(item.plugins, 10) && item.plugins.every(id) && list(item.programs, 10) && item.programs.every(program))
    .map(pack => ({ ...pack, programs: pack.programs.map(item => known({ ...item }, programFields) as unknown as PackProgram) }));
  const collections = read<SkillCollection>(value.collections, ['repository', 'text'], item => [String(item.repository).toLowerCase()], item =>
    validRepository(item.repository) && texts(item.text, 200));
  const plugins = read<UpcomingPlugin>(value.plugins, ['id', 'version', 'name', 'text'], item => [item.id as string], item =>
    id(item.id) && typeof item.version === 'string' && pluginVersion.test(item.version) && line(item.name, 64) && texts(item.text, 200));
  return { catalog: { format: 1, number: value.number as number, skills, packs, collections, plugins,
    ...(list(value.releases, 50) && { releases: approvedDescriptors(value.releases) }),
    withdrawn: { skills: value.withdrawn.skills as string[], plugins: value.withdrawn.plugins as string[] } }, skipped };
}

export interface SkillScope { projectId: string; team?: { workspaceId: string; expectedMemberId: string } }
export type SkillSourceRequest = { from: 'catalog'; id: string } | { from: 'repository'; repository: string; revision: string; path: string }
  /** The version a project already uses, for example to look at it again. */
  | { from: 'project'; key: string };
export interface SkillFile { path: string; text: string }
/** What a person sees before they decide. Only this exact text can be installed with the ticket. */
export interface SkillPreview {
  ticket: string;
  skill: PinnedSkill;
  name: string;
  description: string;
  files: SkillFile[];
  /** Programs and other files of the skill that stay behind. */
  left: string[];
  bytes: number;
  /** The files that differ from the version this project uses. */
  changed?: { path: string; before: string | null; after: string | null }[];
}
/** `ready`: the text lies on this device. `missing`: it could not be loaded yet. `withdrawn`: the catalogue took it back. */
export type SkillState = 'ready' | 'missing' | 'withdrawn';
export interface ProjectSkill extends PinnedSkill { description: string; state: SkillState }
export interface RepositoryListing { repository: string; revision: string; license: string | null; skills: { path: string; title: string }[]; truncated: boolean }
export interface CatalogView { catalog: SkillCatalog; /** `online`: read from the public collection. */ source: 'built-in' | 'online'; checkedAt: number | null; failed: boolean }

export type SkillLibraryRequest =
  | { action: 'catalog'; refresh: boolean }
  | { action: 'browse'; address: string }
  | { action: 'preview'; scope: SkillScope | null; source: SkillSourceRequest }
  | { action: 'own'; scope: SkillScope }
  | { action: 'install'; scope: SkillScope; tickets: string[] }
  | { action: 'remove'; scope: SkillScope; key: string }
  /** Opens the page in the browser of the computer. Only pages this file can name: a fixed version on GitHub or a program from the catalogue. */
  | { action: 'open'; page: SkillPage };
export type SkillPage = Pick<PinnedSkill, 'repository' | 'path'> & { revision: string | null } | { program: string };
export type SkillFailure = 'address' | 'network' | 'limit' | 'not-found' | 'changed' | 'unsafe' | 'too-large' | 'withdrawn' | 'restricted' | 'full' | 'denied' | 'failed';
export type SkillLibraryResponse = { catalog: CatalogView } | { listing: RepositoryListing } | { preview: SkillPreview } | { skills: ProjectSkill[] } | { opened: true } | { error: SkillFailure };
