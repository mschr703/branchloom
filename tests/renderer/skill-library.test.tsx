// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SkillLibraryRequest, SkillLibraryResponse } from '../../src/shared/skill-library';
import { ExtensionCatalog } from '../../src/renderer/components/ExtensionCatalog';
import { madeUpCatalog, madeUpPack, madeUpSkill, skillDevice } from './skill-shelf-device';

async function mount(options: Parameters<typeof skillDevice>[0] = {}, project: { projectId: string } | null = { projectId: 'island' }) {
  const skillLibrary = skillDevice(options);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { skillLibrary, extensionCatalog: async () => [], reviewSkills: async () => ({ revision: 0, active: [] }),
    customRoles: async () => ({ revision: 0, available: [], agents: [], roles: [] }) });
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value() {} });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
  await act(async () => root.render(<ExtensionCatalog language="de" project={project ?? undefined} onClose={vi.fn()} />));
  const press = (name: string, within: ParentNode = host) => act(async () => {
    const found = [...within.querySelectorAll('button')].find(item => item.textContent?.trim() === name || item.querySelector('strong')?.textContent === name);
    if (!found) throw Error('Missing button: ' + name);
    found.click();
  });
  const type = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, press, type, titles: () => [...host.querySelectorAll('.skill-cell strong')].map(item => item.textContent),
    asked: (action: SkillLibraryRequest['action']) => skillLibrary.mock.calls.map(([request]) => request).filter(request => request.action === action) };
}

it('orders skills by area, shows a few of each and all of one', async () => {
  const many = Array.from({ length: 6 }, (_, index) => madeUpSkill('paint-' + 'abcdef'[index], 'design'));
  const { host, press, titles } = await mount({ catalog: madeUpCatalog({ skills: [...many, madeUpSkill('secrets', 'security')], packs: [madeUpPack({ skills: ['paint-a'] })] }) });
  expect([...host.querySelectorAll('.skill-library h3')].map(item => item.textContent)).toEqual(['Pakete', 'Design', 'Sicherheit', 'Aus GitHub']);
  expect(titles()).toEqual(['Paint A', 'Paint B', 'Paint C', 'Paint D', 'Secrets', 'example/collection']);
  await press('Alle 6 zeigen');
  expect(titles()).toHaveLength(6);
  await press('Sicherheit');
  expect(titles()).toEqual(['Secrets']);
});

it('finds a skill in every area and says when none matches', async () => {
  const { host, type, titles } = await mount();
  await type('input[type=search]', 'SECRETS');
  expect(titles()).toEqual(['Secrets']);
  await type('input[type=search]', 'gibt es nicht');
  expect(titles()).toEqual([]);
  expect(host.querySelector('.skill-library [role=status]')!.textContent).toBe('Kein Skill passt dazu.');
});

it('looks through any public repository and shows a skill of it before anything is installed', async () => {
  const { host, press, type, titles, asked } = await mount();
  await type('#skill-address', 'github.com/example/collection');
  await press('Skills suchen');
  expect(asked('browse')).toEqual([{ action: 'browse', address: 'github.com/example/collection' }]);
  expect(host.querySelector('#skill-listing')!.textContent).toBe('2 Skills in example/collection');
  expect(titles()).toEqual(['One', 'Two']);
  await press('One');
  expect(asked('preview')).toEqual([{ action: 'preview', scope: { projectId: 'island' }, source: { from: 'repository', repository: 'example/collection', revision: 'b'.repeat(40), path: 'one' } }]);
  expect(host.querySelector('.skill-review dl')!.textContent).toContain('LizenzKeine gefunden');
  expect(asked('install')).toEqual([]);
  await press('Installieren');
  expect(asked('install')).toHaveLength(1);
  // The found list is still there.
  expect(titles()).toEqual(['One', 'Two']);
  expect(host.querySelector('.skill-cell')!.textContent).toContain('Nur für dich');
});

it('ignores a late response from the previous catalogue even if the revision kept the same digest', async () => {
  const before = madeUpCatalog(), after = madeUpCatalog({ number: before.number + 1,
    skills: before.skills.map(skill => skill.id === 'colour' ? { ...skill, revision: 'f'.repeat(40) } : skill) });
  const refresh = Promise.withResolvers<SkillLibraryResponse>(), late = Promise.withResolvers<SkillLibraryResponse>();
  const fresh = skillDevice({ catalog: after, preview: () => ({ ticket: 'new', files: [{ path: 'SKILL.md', text: 'Current guide' }] }) });
  let first = true;
  const { host, press, asked } = await mount({ catalog: before, answer: request => {
    if (request.action === 'catalog' && request.refresh) return refresh.promise;
    if (request.action === 'install') return { skills: [] };
    if (request.action === 'preview') {
      if (!first) return fresh(request);
      first = false;
      return late.promise;
    }
  } });
  await press('Colour');
  expect(asked('preview')).toHaveLength(1);
  await act(async () => refresh.resolve({ catalog: { catalog: after, source: 'online', checkedAt: 2, failed: false } }));
  expect(asked('preview')).toHaveLength(2);
  expect(host.querySelector('.skill-review')?.textContent).toContain('Current guide');
  await act(async () => late.resolve(await skillDevice({ catalog: before })(asked('preview')[0]!)));
  expect(host.querySelector('.skill-review')?.textContent).toContain('Current guide');
  expect(host.querySelector('.skill-review')?.textContent).not.toContain('Read this about Colour');
  await press('Installieren');
  expect(asked('install')).toEqual([{ action: 'install', scope: { projectId: 'island' }, tickets: ['new'] }]);
});

it('does not offer an unexpected catalogue revision for installation', async () => {
  const { host, press, asked } = await mount({ preview: skill => ({ skill: { ...skill, digest: 'd'.repeat(64) } }) });
  await press('Colour');
  expect(host.querySelector('.skill-review [role=alert]')).toBeTruthy();
  expect(host.querySelector('.skill-review article, .skill-review footer button')).toBeNull();
  expect(asked('install')).toHaveLength(0);
});

it('explains a wrong address and keeps what was typed', async () => {
  const { host, press, type } = await mount({ answer: request => request.action === 'browse' ? { error: 'address' } : undefined });
  await type('#skill-address', 'nirgends');
  await press('Skills suchen');
  expect(host.querySelector('.skill-library [role=alert]')!.textContent).toContain('Das ist keine Adresse eines öffentlichen GitHub-Repositorys.');
  expect(host.querySelector<HTMLInputElement>('#skill-address')!.value).toBe('nirgends');
});

it('still shows the known list without a network', async () => {
  const { host, titles, press, asked } = await mount({ failed: true });
  expect(titles()).toContain('Colour');
  expect(host.querySelector('.skill-library [role=status]')!.textContent).toContain('Du siehst den letzten Stand.');
  const before = asked('catalog').length;
  await press('Noch einmal');
  expect(asked('catalog').length).toBe(before + 1);
});

it('names the programs a pack needs and only links to their maker', async () => {
  const text = { de: 'Baut 3D-Modelle.', en: 'x', fr: 'x', 'zh-CN': 'x', ru: 'x' };
  const { host, press, asked } = await mount({ catalog: madeUpCatalog({ packs: [madeUpPack({ programs: [{ id: 'blender', name: 'Blender', url: 'https://www.blender.org/download/', required: true, text },
    { id: 'extra', name: 'Extra', url: 'https://example.com/extra', required: false, text }] })] }) });
  expect(host.querySelector('.skill-packs small')!.textContent).toBe('2 Skills · Braucht Blender');
  await press('Webseite');
  expect(host.querySelector('#skill-programs')!.parentElement!.textContent).toContain('Branchloom installiert sie nicht.');
  expect([...host.querySelectorAll('.skill-programs li')].map(item => item.textContent)).toEqual(['BlenderBaut 3D-Modelle.', 'ExtraBaut 3D-Modelle. (kann fehlen)']);
  await press('Blender');
  expect(asked('open')).toEqual([{ action: 'open', page: { program: 'https://www.blender.org/download/' } }]);
});

it('marks a pack as installed once nothing of it is missing', async () => {
  const { host, press } = await mount();
  const state = () => host.querySelector('.skill-packs em')?.textContent;
  await press('Colour');
  await press('Installieren');
  expect(state()).toBeUndefined();
  await press('Webseite');
  await press('Installieren');
  expect(state()).toBe('Installiert');
});

it('shows skills without a project but does not offer to install them', async () => {
  const { host, press } = await mount({}, null);
  await press('Colour');
  expect(host.querySelector('.skill-review footer')!.textContent).toBe('Öffne zuerst ein Projekt.');
});
