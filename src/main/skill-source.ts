import { createHash } from 'node:crypto';
import { OWN_TERMS, readableFile, RESTRICTED, skillLimits, validRepository, validRevision, validSkillPath,
  type PinnedSkill, type RepositoryListing, type SkillFailure, type SkillFile } from '../shared/skill-library';

/** The reason in one word. The window has its own sentence for each. */
export class SkillError extends Error {
  constructor(readonly reason: SkillFailure) { super(`Skill: ${reason}`); this.name = 'SkillError'; }
}

const RAW = 'https://raw.githubusercontent.com/', API = 'https://api.github.com/repos/';
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

/** Names and contents together. A renamed, added or missing file changes it as well. */
export function skillDigest(files: readonly { path: string; bytes: Uint8Array }[]): string {
  const sum = createHash('sha256');
  for (const { path, bytes } of [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) sum.update(`${path}\0${sha(bytes)}\n`);
  return sum.digest('hex');
}

async function bytesOf(load: typeof fetch, url: string, limit: number, signal: AbortSignal, accept: string): Promise<Buffer> {
  let response: Response;
  try {
    response = await load(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: accept, 'User-Agent': 'Branchloom-Skills' } });
  } catch { throw new SkillError('network'); }
  const reader = response.body?.getReader();
  try {
    if (response.status === 404 || response.status === 422) throw new SkillError('not-found');
    // GitHub answers this way once an address without a sign-in has asked too often within an hour.
    if (response.status === 403 || response.status === 429) throw new SkillError('limit');
    if (response.status !== 200 || !reader) throw new SkillError('network');
    if (Number(response.headers.get('content-length')) > limit) throw new SkillError('too-large');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read().catch(() => { throw new SkillError('network'); });
      if (part.done) return Buffer.concat(chunks);
      size += part.value.byteLength;
      if (size > limit) throw new SkillError('too-large');
      chunks.push(part.value);
    }
  } finally { await reader?.cancel().catch(() => undefined); }
}

/** The person has to see what the agent reads. A family of emoji may keep the joiner between its parts. */
const joined = /(?<=[\p{Extended_Pictographic}\ufe0f\u{1f3fb}-\u{1f3ff}])\u200d(?=\p{Extended_Pictographic})/gu;
const hidden = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u2069]|[\u{e0000}-\u{e007f}]/u;
/** Every byte stays, also the mark that Windows editors put in front. Otherwise the text no longer fits its digest. */
function readText(bytes: Uint8Array): string {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new SkillError('unsafe'); }
  if (hidden.test(text.replace(joined, ''))) throw new SkillError('unsafe');
  return text;
}

export async function loadCatalogFile(load: typeof fetch, url: string): Promise<unknown> {
  const text = readText(await bytesOf(load, url, skillLimits.catalogBytes, AbortSignal.timeout(8_000), 'text/plain'));
  try { return JSON.parse(text.replace(/^\ufeff/, '')); } catch { throw new SkillError('unsafe'); }
}

type Place = Pick<PinnedSkill, 'repository' | 'revision' | 'path'>;
const address = ({ repository, revision, path }: Place, file: string) => RAW + [repository, revision, ...(path ? [path] : []), file].join('/')
  .split('/').map(encodeURIComponent).join('/');

/** Loads every file at the fixed revision. Nothing is kept if a single one is missing, too long or not plain text. */
export async function loadSkillFiles(load: typeof fetch, place: Place, names: readonly string[]): Promise<{ files: SkillFile[]; digest: string; bytes: number }> {
  if (!validRepository(place.repository) || !validRevision(place.revision) || !validSkillPath(place.path) || !names.length ||
    names.some(name => !name || !validSkillPath(name) || !readableFile(name))) throw new SkillError('unsafe');
  if (names.length > skillLimits.files) throw new SkillError('too-large');
  const signal = AbortSignal.timeout(45_000);
  const loaded: { path: string; bytes: Buffer }[] = [], waiting = [...names];
  let size = 0;
  const work = async () => {
    for (let name = waiting.shift(); name !== undefined; name = waiting.shift()) {
      const bytes = await bytesOf(load, address(place, name), skillLimits.fileBytes, signal, 'text/plain');
      size += bytes.byteLength;
      if (size > skillLimits.bytes) throw new SkillError('too-large');
      loaded.push({ path: name, bytes });
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(6, names.length) }, work)); }
  catch (error) { waiting.length = 0; throw error; }
  return { files: names.map(path => ({ path, text: readText(loaded.find(file => file.path === path)!.bytes) })), digest: skillDigest(loaded), bytes: size };
}

const open: ReadonlyArray<[string, RegExp]> = [
  ['MIT', /permission is hereby granted, free of charge, to any person obtaining a copy.*the above copyright notice and this permission notice/],
  ['MIT-0', /permission is hereby granted, free of charge, to any person obtaining a copy/],
  ['Apache-2.0', /apache license,? version 2\.0/],
  ['BSD-3-Clause', /redistribution and use in source and binary forms.*(?:neither the name|names of its contributors)/],
  ['BSD-2-Clause', /redistribution and use in source and binary forms/],
  ['ISC', /permission to use, copy, modify, and\/?(?:or)? ?distribute this software for any purpose with or without fee is hereby granted, provided/],
  ['0BSD', /permission to use, copy, modify, and\/?(?:or)? ?distribute this software for any purpose with or without fee is hereby granted/],
  ['MPL-2.0', /mozilla public license,? version 2\.0/],
  ['AGPL-3.0', /gnu affero general public license,? version 3/],
  ['GPL-3.0', /gnu general public license,? version 3/],
  ['Unlicense', /this is free and unencumbered software released into the public domain/],
  ['CC0-1.0', /cc0 1\.0 universal/],
  ['CC-BY-SA-4.0', /^.{0,200}attribution-sharealike 4\.0 international/],
  ['CC-BY-4.0', /^.{0,200}attribution 4\.0 international/],
];
/** Only the usual wordings count. A text with conditions of its own has to be read by a person. */
export function namedLicense(text: string): string {
  const words = text.toLowerCase().replace(/[^\S ]+/g, ' ').replace(/ +/g, ' ').trim();
  if (/commons clause|additional (?:restrictions|terms)/.test(words)) return OWN_TERMS;
  const known = open.find(([, pattern]) => pattern.test(words))?.[0];
  return known ?? (/all rights reserved/.test(words) ? RESTRICTED : OWN_TERMS);
}

/** Name, description and licence from the head of a SKILL.md. */
export function skillHead(markdown: string): { name: string; description: string; license: string | null } {
  const rows = markdown.replace(/^\ufeff/, '').split(/\r?\n/), head: Record<string, string> = {};
  if (rows[0]?.trim() === '---') for (let index = 1; index < rows.length && rows[index]!.trim() !== '---'; index += 1) {
    const match = /^(name|description|license):\s*(.*)$/.exec(rows[index]!);
    if (!match) continue;
    const parts = /^[>|][+-]?$/.test(match[2]!.trim()) ? [] : [match[2]!];
    while (/^\s+\S/.test(rows[index + 1] ?? '')) parts.push(rows[++index]!);
    const value = parts.map(part => part.trim()).filter(Boolean).join(' ');
    const quoted = /^(["'])(.*)\1$/s.exec(value);
    head[match[1]!] ??= (quoted ? quoted[1] === '"' ? quoted[2]!.replace(/\\"/g, '"') : quoted[2]!.replace(/''/g, "'") : value).trim();
  }
  const short = head.license && /^[A-Za-z0-9][A-Za-z0-9.+-]{1,39}$/.test(head.license) ? head.license : null;
  return { name: head.name ?? '', description: (head.description ?? '').slice(0, 1_024), license: short && (open.find(([name]) => name.toLowerCase() === short.toLowerCase())?.[0] ?? null) };
}

const isLicenseFile = (name: string) => /^(?:un)?licen[cs]e(?:[.-][\w.-]+)?$|^copying(?:\.\w+)?$/i.test(name);
const words = (path: string) => path.split('/').at(-1)!.replace(/[-_]+/g, ' ').replace(/\b\p{L}/gu, letter => letter.toUpperCase()).trim().slice(0, 64);

interface Tree { repository: string; revision: string; files: { path: string; size: number }[]; truncated: boolean }

/** A public repository at one fixed revision. It asks GitHub twice and then answers from memory. */
export class SkillRepositories {
  private readonly trees = new Map<string, Tree>();
  constructor(private readonly load: typeof fetch) {}

  private parse(value: unknown): { repository: string; ref: string; path: string } {
    if (typeof value !== 'string' || value.length > 500) throw new SkillError('address');
    const text = value.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    const match = /^([^/]+\/[^/]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.+))?)?$/.exec(text);
    const repository = match?.[1] ?? '', ref = match?.[2] ?? 'HEAD', path = (match?.[3] ?? '').replace(/(?:^|\/)SKILL\.md$/, '');
    if (!validRepository(repository) || !validSkillPath(path) || !/^[A-Za-z0-9_.-]{1,100}$/.test(ref)) throw new SkillError('address');
    return { repository, ref, path };
  }

  private async tree(repository: string, revision: string, signal: AbortSignal): Promise<Tree> {
    const key = `${repository.toLowerCase()}@${revision}`, known = this.trees.get(key);
    if (known) return known;
    const text = (await bytesOf(this.load, `${API}${repository}/git/trees/${revision}?recursive=1`, 12 * 1024 * 1024, signal, 'application/vnd.github+json')).toString('utf8');
    let value: { tree?: unknown; truncated?: unknown };
    try { value = JSON.parse(text) as typeof value; } catch { throw new SkillError('network'); }
    if (!Array.isArray(value?.tree)) throw new SkillError('network');
    const files = (value.tree as Array<{ path?: unknown; type?: unknown; mode?: unknown; size?: unknown }>)
      // A link could point anywhere, so it does not count as a file.
      .filter(item => item?.type === 'blob' && item.mode !== '120000' && typeof item.path === 'string')
      .map(item => ({ path: item.path as string, size: Number(item.size) || 0 }));
    const tree = { repository, revision, files, truncated: value.truncated === true };
    this.trees.set(key, tree);
    if (this.trees.size > 8) this.trees.delete(this.trees.keys().next().value!);
    return tree;
  }

  private async license({ repository, revision, files }: Tree, path: string, signal: AbortSignal): Promise<string | null> {
    for (let folder: string | null = path; folder !== null; folder = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : folder ? '' : null) {
      const inside = folder ? `${folder}/` : '';
      const file = files.find(item => item.path.startsWith(inside) && isLicenseFile(item.path.slice(inside.length)));
      if (file) return namedLicense((await bytesOf(this.load, address({ repository, revision, path: '' }, file.path), 128 * 1024, signal, 'text/plain')).toString('utf8'));
    }
    return null;
  }

  async browse(value: unknown): Promise<RepositoryListing> {
    const { repository, ref, path } = this.parse(value), signal = AbortSignal.timeout(20_000);
    const revision = validRevision(ref) ? ref : (await bytesOf(this.load, `${API}${repository}/commits/${ref}`, 100, signal, 'application/vnd.github.sha')).toString('utf8').trim();
    if (!validRevision(revision)) throw new SkillError('network');
    const tree = await this.tree(repository, revision, signal);
    const found = tree.files.filter(file => /(?:^|\/)SKILL\.md$/.test(file.path)).map(file => file.path.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
      .filter(folder => validSkillPath(folder) && (!path || folder === path || folder.startsWith(`${path}/`)));
    return { repository, revision, license: await this.license(tree, '', signal), truncated: tree.truncated || found.length > skillLimits.listed,
      skills: found.slice(0, skillLimits.listed).map(folder => ({ path: folder, title: words(folder || repository) })) };
  }

  /** Every readable file below the folder, without the folders of other skills in it. */
  async skill(repository: string, revision: string, path: string): Promise<{ skill: PinnedSkill; files: SkillFile[]; left: string[]; bytes: number }> {
    if (!validRepository(repository) || !validRevision(revision) || !validSkillPath(path)) throw new SkillError('address');
    const signal = AbortSignal.timeout(20_000), tree = await this.tree(repository, revision, signal), inside = path ? `${path}/` : '';
    const others = tree.files.filter(file => file.path.startsWith(inside) && file.path.endsWith('/SKILL.md') && file.path !== `${inside}SKILL.md`)
      .map(file => file.path.slice(0, -'SKILL.md'.length));
    // At the top of a repository lies its whole project. Only the guide itself and its references belong to the skill.
    const own = tree.files.filter(file => file.path.startsWith(inside) && !others.some(folder => file.path.startsWith(folder)))
      .map(file => file.path.slice(inside.length)).filter(name => path || name === 'SKILL.md' || /^(?:references?|docs|rules|examples|assets|scripts)\//.test(name));
    if (!own.includes('SKILL.md')) throw new SkillError('not-found');
    const texts = own.filter(name => !isLicenseFile(name.split('/').at(-1)!)), names = texts.filter(name => readableFile(name) && validSkillPath(name)).sort();
    if (names.length > skillLimits.files) throw new SkillError('too-large');
    const { files, digest, bytes } = await loadSkillFiles(this.load, { repository, revision, path }, names);
    const head = skillHead(files.find(file => file.path === 'SKILL.md')!.text);
    const license = await this.license(tree, path, signal) ?? head.license;
    return { skill: { title: words(path || repository), repository, revision, path, files: names, digest, license }, files,
      left: texts.filter(name => !names.includes(name)), bytes };
  }
}
