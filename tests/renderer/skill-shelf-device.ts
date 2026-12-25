import { vi } from 'vitest';
import { pinned, skillKey, type CatalogSkill, type PinnedSkill, type ProjectSkill, type SkillCatalog, type SkillFailure, type SkillLibraryRequest,
  type SkillLibraryResponse, type SkillPack, type SkillPreview, type SkillText, type SkillTopic } from '../../src/shared/skill-library';

const words = (de: string, en: string): SkillText => ({ de, en, fr: 'fr ' + en, 'zh-CN': 'zh ' + en, ru: 'ru ' + en });
export const madeUpSkill = (id: string, topic: SkillTopic, change: Partial<CatalogSkill> = {}): CatalogSkill => ({ id, topic, title: id.replace(/(?:^|-)(.)/g, (_, letter: string) => ' ' + letter.toUpperCase()).trim(),
  author: 'Example', license: 'MIT', repository: 'example/skills', revision: 'a'.repeat(40), path: 'skills/' + id, files: ['SKILL.md'], digest: id.padEnd(64, '0').replace(/[^0-9a-f]/g, 'e'),
  text: words('Kurz: ' + id, 'About ' + id), ...change });
export const madeUpPack = (change: Partial<SkillPack> = {}): SkillPack => ({ id: 'site', topic: 'design', title: words('Webseite', 'Website'), text: words('Alles für eine Webseite.', 'All for a website.'), skills: ['colour', 'copy'], plugins: [], programs: [], ...change });
export const madeUpCatalog = (change: Partial<SkillCatalog> = {}): SkillCatalog => ({ format: 1, number: 3, skills: [madeUpSkill('colour', 'design'), madeUpSkill('copy', 'design'),
  madeUpSkill('secrets', 'security')], packs: [madeUpPack()], collections: [{ repository: 'example/collection', text: words('Eine Sammlung.', 'A collection.') }], plugins: [], withdrawn: { skills: [], plugins: [] }, ...change });

/** The part of the app that loads and keeps skills, with made-up texts and without a network. */
export function skillDevice(options: { catalog?: SkillCatalog; own?: ProjectSkill[]; failed?: boolean; answer?: (request: SkillLibraryRequest) => SkillLibraryResponse | Promise<SkillLibraryResponse> | undefined;
  preview?: (skill: PinnedSkill) => Partial<SkillPreview> } = {}) {
  const catalog = options.catalog ?? madeUpCatalog(), tickets = new Map<string, PinnedSkill>();
  let own = options.own ?? [];
  const view = (skill: PinnedSkill): SkillLibraryResponse => {
    const ticket = 'ticket-' + (tickets.size + 1), more = options.preview?.(skill) ?? {};
    tickets.set(ticket, more.skill ?? skill);
    return { preview: { ticket, skill: pinned(skill), name: skill.title, description: 'What it says about itself', files: [{ path: 'SKILL.md', text: 'Read this about ' + skill.title }], left: [], bytes: 10, ...more } };
  };
  const failure = (error: SkillFailure): SkillLibraryResponse => ({ error });
  return vi.fn(async (request: SkillLibraryRequest): Promise<SkillLibraryResponse> => {
    const special = await options.answer?.(request);
    if (special) return special;
    switch (request.action) {
      case 'catalog': return { catalog: { catalog, source: 'built-in', checkedAt: null, failed: options.failed ?? false } };
      case 'own': return { skills: own };
      case 'open': return { opened: true };
      case 'browse': return { listing: { repository: 'example/collection', revision: 'b'.repeat(40), license: null, truncated: false, skills: [{ path: 'one', title: 'One' }, { path: 'deep/two', title: 'Two' }] } };
      case 'preview': {
        const { source } = request;
        if (source.from === 'repository') return view({ ...madeUpSkill('one', 'other'), title: 'One', repository: source.repository, revision: source.revision, path: source.path, license: null });
        const found = source.from === 'catalog' ? catalog.skills.find(skill => skill.id === source.id) : [...own, ...catalog.skills].find(skill => skillKey(skill) === source.key);
        return found ? view(found) : failure('not-found');
      }
      case 'install': {
        const added = request.tickets.map(ticket => ({ ...tickets.get(ticket)!, description: 'What it says about itself', state: 'ready' as const }));
        own = [...own.filter(skill => !added.some(item => skillKey(item) === skillKey(skill))), ...added];
        return { skills: own };
      }
      case 'remove': own = own.filter(skill => skillKey(skill) !== request.key); return { skills: own };
    }
  });
}
