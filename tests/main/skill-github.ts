import { createHash } from 'node:crypto';
import { vi } from 'vitest';
import { skillDigest } from '../../src/main/skill-source';
import type { CatalogSkill, PinnedSkill, SkillCatalog, SkillText } from '../../src/shared/skill-library';

export const words = (text: string): SkillText => ({ de: text, en: text, fr: text, 'zh-CN': text, ru: text });
export const guide = (name: string, description: string, body = 'Check it with the keyboard.') => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`;
export const MIT = 'MIT License\n\nCopyright (c) 2026 Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software, to deal in the Software without restriction.\n\nThe above copyright notice and this permission notice shall be included in all copies.\n';
export const CATALOG = 'https://example.test/library.json';
type Files = Record<string, string | Buffer>;

/** Public repositories and the catalogue as GitHub would answer. Every name in here is invented. */
export function github() {
  const repositories = new Map<string, { revisions: Map<string, Files>; head: string }>();
  let catalog: string | number | null = null, down: 'network' | number | null = null;
  const publish = (repository: string, files: Files) => {
    const known = repositories.get(repository) ?? { revisions: new Map<string, Files>(), head: '' };
    known.head = createHash('sha1').update(repository + known.revisions.size).digest('hex');
    known.revisions.set(known.head, files);
    repositories.set(repository, known);
    return known.head;
  };
  const answer = (body: string | Buffer | number) => typeof body === 'number' ? new Response('{}', { status: body }) : new Response(typeof body === 'string' ? body : new Uint8Array(body));
  const load = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (down === 'network') throw new TypeError('fetch failed');
    if (down) return answer(down);
    if (url === CATALOG) return answer(catalog ?? 404);
    const api = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/(commits|git\/trees)\/([^?]+)/.exec(url);
    const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(url);
    const [, name, second, third] = api ?? raw ?? [];
    const repository = repositories.get(name ?? '');
    if (!repository) return answer(404);
    if (api && second === 'commits') return answer(['HEAD', 'main', repository.head].includes(third!) ? repository.head : 422);
    if (api) {
      const files = repository.revisions.get(third!);
      return answer(files ? JSON.stringify({ truncated: false, tree: Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', size: text.length })) }) : 404);
    }
    return answer(repository.revisions.get(second!)?.[decodeURIComponent(third!)] ?? 404);
  });
  const pin = (repository: string, path: string, more: Partial<PinnedSkill> = {}): PinnedSkill => {
    const { head, revisions } = repositories.get(repository)!, files = revisions.get(head)!;
    const names = Object.keys(files).filter(file => file.startsWith(`${path}/`) && /\.(?:md|txt)$/.test(file)).map(file => file.slice(path.length + 1)).sort();
    return { title: path.split('/').at(-1)!, repository, revision: head, path, files: names, license: 'MIT',
      digest: skillDigest(names.map(name => ({ path: name, bytes: Buffer.from(files[`${path}/${name}`]!) }))), ...more };
  };
  return { load: load as unknown as typeof fetch, calls: load, publish, pin,
    entry: (repository: string, path: string, more: Partial<CatalogSkill> = {}): CatalogSkill => ({ id: path.split('/').at(-1)!, topic: 'design', author: 'Example', text: words('Works with the keyboard.'), ...pin(repository, path), ...more }),
    offer: (value: SkillCatalog | string | null) => { catalog = typeof value === 'string' || value === null ? value : JSON.stringify(value); },
    fail: (how: 'network' | number | null) => { down = how; } };
}
export const catalogOf = (number: number, skills: CatalogSkill[], more: Partial<SkillCatalog> = {}): SkillCatalog =>
  ({ format: 1, number, skills, packs: [], collections: [], plugins: [], withdrawn: { skills: [], plugins: [] }, ...more });
