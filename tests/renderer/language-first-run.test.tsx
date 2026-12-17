// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { ProjectSwitcher } from '../../src/renderer/components/ProjectSwitcher';
import { LANGUAGE_STORAGE_KEY, type LanguagePreference } from '../../src/renderer/language';

it.each([
  ['fr', 'Comment souhaitez-vous commencer ?', 'Paramètres', 'Dossier de code existant'],
  ['zh-CN', '你想如何开始？', '设置', '现有代码文件夹'],
  ['ru', 'С чего хотите начать?', 'Настройки', 'Существующая папка с кодом'],
])('opens the project form in the saved language %s', async (language, title, settings, folder) => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const previous = document.documentElement.lang;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    onBrowserSearchShortcut: () => () => undefined,
  });
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  try {
    await act(async () => { root.render(<App />); });
    expect(document.documentElement.lang).toBe(language);
    expect(host.querySelector('.first-run h2')?.textContent).toBe(title);
    expect(host.querySelector(`.topbar button[aria-label="${settings}"]`)).toBeTruthy();
    await act(async () => { host.querySelector<HTMLButtonElement>('.first-run-actions .primary-button')!.click(); });
    expect(host.querySelector('label[for="new-project-folder"]')?.textContent).toBe(folder);
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    document.documentElement.lang = previous;
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    vi.unstubAllGlobals();
  }
});

it('relabelling the open switcher preserves a group draft and the original shared project identity', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const shared = { workspaceId: 'w', projectId: 'p', workspaceName: 'Ideenraum', projectName: 'Einstellungen', archived: true };
  const select = vi.fn();
  const render = (language: LanguagePreference) => act(async () => {
    root.render(<ProjectSwitcher language={language} projects={[{ id: 'p', name: 'Board', path: '/fixture', createdAt: '' }]}
      sharedProjects={[shared]} projectId="p" organization={{ groups: [], assignments: {}, sort: 'name' }}
      onSelect={() => undefined} onSelectShared={select} onOrganizationChange={() => undefined} onError={() => undefined} />);
  });
  const click = (selector: string) => act(async () => { document.querySelector<HTMLButtonElement>(selector)!.click(); });
  try {
    await render('fr');
    await click('.project-switcher-trigger');
    expect(document.querySelector('[role=dialog]')?.getAttribute('aria-label')).toBe('Choisir un projet');
    await click('.project-switcher-toolbar button');
    const field = document.querySelector<HTMLInputElement>('.project-switcher-organize input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Meine Gruppe');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await render('zh-CN');
    expect(document.querySelector('.project-switcher-organize input')).toBe(field);
    expect(field.value).toBe('Meine Gruppe');
    expect(field.getAttribute('aria-label')).toBe('新建分组');
    await render('ru');
    expect(document.querySelector('.project-switcher-toolbar')?.textContent).toContain('2 проекта');
    expect(document.querySelector('[data-workspace-id] button')?.getAttribute('aria-label')).toBe('Выбрать «Einstellungen · Ideenraum · В архиве»');
    await click('[data-workspace-id] button');
    expect(select).toHaveBeenCalledExactlyOnceWith(shared);
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
  }
});
