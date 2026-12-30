// @vitest-environment jsdom
import { createElement, useState } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { NotificationSettingsPlace } from '../../src/renderer/components/NotificationSettings';
import { ReleaseUpdateNotice } from '../../src/renderer/components/ReleaseUpdateNotice';
import { releaseCopy } from '../../src/renderer/components/release-language';
import { App } from '../../src/renderer/App';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { ProjectSwitcher } from '../../src/renderer/components/ProjectSwitcher';
import { viewName, WorkspaceNavigation } from '../../src/renderer/components/WorkspaceNavigation';
import { LANGUAGE_STORAGE_KEY, readLanguagePreference, writeLanguagePreference, type LanguagePreference } from '../../src/renderer/language';

describe('application language', () => {
  it('restores English, falls back to German, and tolerates blocked storage', () => {
    expect(readLanguagePreference({ getItem: () => 'en' })).toBe('en');
    expect(readLanguagePreference({ getItem: () => 'unknown' })).toBe('de');
    expect(readLanguagePreference({ getItem: () => { throw new Error('blocked'); } })).toBe('de');
    const saved: [string, string][] = [];
    writeLanguagePreference({ setItem: (key, value) => saved.push([key, value]) }, 'en');
    expect(saved).toEqual([[LANGUAGE_STORAGE_KEY, 'en']]);
    expect(() => writeLanguagePreference({ setItem: () => { throw new Error('blocked'); } }, 'de')).not.toThrow();
  });

  it('exposes Settings without a project and labels navigation in English', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    try {
      const app = renderToStaticMarkup(createElement(App));
      expect(app).toContain('aria-label="Settings"');
      expect(app).toContain('<h1>Start</h1>');
      const navigation = renderToStaticMarkup(<WorkspaceNavigation activeView="board" language="en" decisionCount={2} onView={() => undefined} status={{ activeCards: 4, runningSessions: 1 }} />);
      expect(navigation).toContain('aria-label="Ideas"');
      expect(navigation).toContain('aria-label="Decisions: 2 open"');
      expect(navigation).toContain('aria-label="Open agent sessions: 1 active"');
      expect(navigation).toContain('1</strong> active run');
      expect(viewName('settings', 'en')).toBe('Settings');
      const switcher = renderToStaticMarkup(<ProjectSwitcher language="en" projects={[{ id: 'project', name: 'Fixture', path: '/fixture', createdAt: '' }]} projectId="project" organization={{ groups: [], assignments: {}, sort: 'name' }} onSelect={() => undefined} onOrganizationChange={() => undefined} onError={() => undefined} />);
      expect(switcher).toContain('aria-label="Select project: Fixture"');
    } finally { localStorage.removeItem(LANGUAGE_STORAGE_KEY); }
  });

  it('opens Settings from the first-run header and persists an English selection', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const originalApi = Object.getOwnPropertyDescriptor(window, 'studio');
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      projects: async () => [],
      projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
      onBrowserSearchShortcut: () => () => undefined,
    } });
    const host = document.createElement('div'); document.body.append(host);
    let root = createRoot(host);
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    try {
      await act(async () => { root.render(<App />); });
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('Was willst du bauen?');
      expect(host.textContent).toContain('Einladung einlösen');
      await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen"]')!.click(); });
      expect(host.textContent).toContain('Weitere Projektansichten werden noch übersetzt.');
      await act(async () => { host.querySelector<HTMLInputElement>('input[value="en"]')!.click(); });
      expect(document.documentElement.lang).toBe('en');
      expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
      expect(host.querySelector('h1')?.textContent).toBe('Settings');
      expect(host.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')).not.toBeNull();
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await act(async () => { root.render(<App />); });
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('What do you want to build?');
      expect(host.textContent).toContain('Start locally');
      expect(host.textContent).toContain('Redeem invitation');
      expect(host.textContent).toContain('review its changes');
      expect(document.documentElement.lang).toBe('en');
    } finally {
      await act(async () => { root.unmount(); }); host.remove(); localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      if (originalApi) Object.defineProperty(window, 'studio', originalApi); else Reflect.deleteProperty(window, 'studio');
    }
  });

  it.each([
    ['fr', 'Paramètres', 'Démarrer en local', 'Thème', 'Créer un lien Tailscale', 'Téléchargement terminé'],
    ['zh-CN', '设置', '在本机开始', '主题', '创建 Tailscale 链接', '下载完成'],
    ['ru', 'Настройки', 'Начать локально', 'Тема', 'Создать ссылку Tailscale', 'Загрузка завершена'],
  ] as const)('switches to %s before connecting a project and restores it on restart', async (language, heading, folder, theme, link, update) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', {
      projects: async () => [],
      projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
      onBrowserSearchShortcut: () => () => undefined,
    });
    const host = document.createElement('div'); document.body.append(host);
    const previousLanguage = document.documentElement.lang;
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    let root = createRoot(host);
    try {
      await act(async () => root.render(<App />));
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen"]')!.click());
      const options = [...host.querySelectorAll<HTMLInputElement>('input[name="app-language"]')];
      expect(options.map(input => [input.value, input.closest('label')?.textContent?.trim()])).toEqual([
        ['de', 'Deutsch'], ['en', 'English'], ['fr', 'Français'], ['zh-CN', '简体中文'], ['ru', 'Русский'],
      ]);
      await act(async () => options.find(input => input.value === language)!.click());
      expect(document.documentElement.lang).toBe(language);
      expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe(language);
      expect(host.querySelector('h1')?.textContent).toBe(heading);
      expect(host.querySelector('#app-theme-heading')?.textContent).toBe(theme);
      expect(options.filter(input => input.checked).map(input => input.value)).toEqual([language]);
      await act(async () => root.unmount());
      root = createRoot(host);
      await act(async () => root.render(<App />));
      expect(host.querySelector('.first-run-actions .primary-button')?.textContent).toBe(folder);
      expect(document.documentElement.lang).toBe(language);

      const project = { id: 'fixture', name: 'Board $&', path: 'fixture', createdAt: '' };
      const settings = renderToStaticMarkup(<ProjectSettingsView language={language} project={project} />);
      expect(settings).toContain(link);
      expect(settings).toContain('Board $&amp;');
      expect(settings).not.toMatch(/Voller CLI-Zugriff|Browser-Automation für Agenten|Review-Ziel speichern/);
      const notice = (message: string) => renderToStaticMarkup(<ReleaseUpdateNotice language={language} onState={() => undefined}
        state={{ phase: 'blocked', currentVersion: '1.0.0', availableVersion: '1.1.0', percent: null, message }} />);
      expect(notice(releaseCopy.de.closeWork)).toContain(update);
      for (const german of [releaseCopy.de.closeWork, releaseCopy.de.unsaved]) expect(notice(german)).not.toContain(german);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      document.documentElement.lang = previousLanguage;
      vi.unstubAllGlobals();
    }
  });

  it('updates open notification controls and a pending error without repeating the request', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const globalInboxItems = vi.fn().mockRejectedValue(new Error('synthetic failure'));
    vi.stubGlobal('studio', { globalInboxItems });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const render = (language: LanguagePreference) => act(async () => root.render(
      <><NotificationCenter language={language} onOpenItem={() => undefined} onOpenInbox={() => undefined} /><NotificationSettingsPlace /></>));
    try {
      await render('de');
      await act(async () => host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
      for (const [language, heading, settings, error] of [
        ['en', 'Notifications', 'Team calendar reminders', 'Notifications could not be loaded.'],
        ['fr', 'Notifications', 'Rappels du calendrier d’équipe', 'Impossible de charger les notifications.'],
        ['zh-CN', '通知', '团队日历提醒', '无法加载通知。'],
        ['ru', 'Уведомления', 'Напоминания календаря команды', 'Не удалось загрузить уведомления.'],
      ] as const) {
        await render(language);
        expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(heading);
        expect(host.querySelector('.notification-calendar-settings h4')?.textContent).toBe(settings);
        expect(host.querySelector('[role="alert"]')?.textContent).toBe(error);
        expect(host.querySelector('.notification-calendar-settings select')?.textContent).not.toContain('1 Std.');
      }
      expect(globalInboxItems).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('switches the language in Settings while preserving the selected option', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    function Fixture() {
      const [language, setLanguage] = useState<LanguagePreference>('de');
      return <ProjectSettingsView language={language} onLanguageChange={setLanguage} />;
    }
    try {
      await act(async () => { root.render(<Fixture />); });
      expect(host.textContent).toContain('Weitere Projektansichten werden noch übersetzt.');
      const english = host.querySelector<HTMLInputElement>('input[value="en"]')!;
      await act(async () => { english.click(); });
      expect(english.checked).toBe(true);
      expect(host.textContent).toContain('Other project views are still being translated.');
      expect(host.querySelector<HTMLInputElement>('input[value="de"]')?.checked).toBe(false);
    } finally { await act(async () => { root.unmount(); }); host.remove(); }
  });
});
