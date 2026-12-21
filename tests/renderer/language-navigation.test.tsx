import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ProjectPackageDialog } from '../../src/renderer/components/ProjectPackageDialog';
import { ProjectViewTabs } from '../../src/renderer/components/ProjectViewTabs';
import { ProjectHistoryNavigation } from '../../src/renderer/components/ProjectHistoryNavigation';
import { SharedProjectNavigation, WorkspaceNavigation } from '../../src/renderer/components/WorkspaceNavigation';
import { currentLanguage, LANGUAGE_OPTIONS, LANGUAGE_STORAGE_KEY, languageLocale, persistLanguage, readLanguagePreference, writeLanguagePreference } from '../../src/renderer/language';
import { sharedViewName, viewName, views } from '../../src/renderer/project-views';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const choices = [
  ['de', 'de-DE', 'Hauptnavigation', 'Ideenraum', 'Verlauf', 'Ordner auswählen', 'nicht verschlüsselt'],
  ['en', 'en-US', 'Main navigation', 'Ideas', 'History', 'Choose folder', 'unencrypted'],
  ['fr', 'fr-FR', 'Navigation principale', 'Idées', 'Historique', 'Choisir un dossier', 'pas chiffré'],
  ['zh-CN', 'zh-CN', '主导航', '创意', '历史记录', '选择文件夹', '未加密'],
  ['ru', 'ru-RU', 'Основная навигация', 'Идеи', 'История', 'Выбрать папку', 'не зашифрован'],
] as const;

it('uses German without a window or valid storage and ignores failed writes', () => {
  expect(typeof window).toBe('undefined');
  expect(currentLanguage()).toBe('de');
  expect(() => persistLanguage('ru')).not.toThrow();
  expect(readLanguagePreference(null)).toBe('de');
  expect(readLanguagePreference({ getItem: () => 'en-US' })).toBe('de');
  expect(readLanguagePreference({ getItem: () => { throw new Error('blocked'); } })).toBe('de');
  expect(() => writeLanguagePreference({ setItem: () => { throw new Error('blocked'); } }, 'zh-CN')).not.toThrow();
  expect(LANGUAGE_OPTIONS.map(option => option.value)).toEqual(choices.map(([value]) => value));
});

it.each(choices)('round-trips %s and renders local and shared destinations without browser storage',
  (language, locale, navigation, ideas, sharedActivity, folder, warning) => {
    const saved = new Map<string, string>();
    writeLanguagePreference({ setItem: (key, value) => saved.set(key, value) }, language);
    expect(saved.get(LANGUAGE_STORAGE_KEY)).toBe(language);
    expect(readLanguagePreference({ getItem: key => saved.get(key) ?? null })).toBe(language);
    expect(languageLocale(language)).toBe(locale);

    const local = renderToStaticMarkup(<WorkspaceNavigation activeView="ideas" language={language} decisionCount={2}
      decisionHasMore onView={() => undefined} status={{ activeCards: 22, runningSessions: 1 }} />);
    const shared = renderToStaticMarkup(<SharedProjectNavigation activeView="activity" language={language} onView={() => undefined} />);
    expect(local).toContain(`aria-label="${navigation}"`);
    expect(local).toContain(`aria-label="${ideas}"`);
    expect(shared).toContain(`aria-label="${sharedActivity}"`);
    const history = renderToStaticMarkup(<ProjectHistoryNavigation view="milestones" language={language} onView={() => undefined} />);
    expect(history).toContain(`aria-label="${sharedActivity}"`);
    expect(history).toContain('>' + viewName('activity', language) + '</button>');
    expect(history).toContain('aria-current="page">' + viewName('milestones', language) + '</button>');
    for (const { id } of views) {
      expect(local).toContain('>' + viewName(id, language) + '</span>');
      expect(shared).toContain('>' + sharedViewName(id, language) + '</span>');
    }
    const html = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <ProjectViewTabs active="ideas" onNavigate={() => undefined} />
      <ProjectPackageDialog preview={{ name: 'Board & Ideen', fingerprint: 'test', columns: 3, cards: 12, notes: 8, workflows: 4 }}
        target={{ name: 'Board & Ideen', path: '/test' }} onClose={() => undefined} onError={() => undefined}
        onImport={() => undefined} onTarget={() => undefined} />
    </UiLanguageContext.Provider>);
    expect(html).toContain(`aria-current="page">${ideas}`);
    expect(html).toContain('Board &amp; Ideen');
    expect(html).toContain(folder);
    expect(html).toContain(warning);
  });
