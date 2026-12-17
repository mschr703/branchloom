// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { BrowserView, BrowserDiagnostics } from '../../src/renderer/components/BrowserView';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import type { Card } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TaskWireframeEditor', () => ({ TaskWireframeEditor: () => null }));

it.each([
  ['de', 'Entwürfe und Aufnahmen', 'Designregeln', 'Karte auswählen…', 'Vorschau öffnen', 'Teamdesign', 'Webvorschau', 'Neuer Tab', 'Webadresse'],
  ['en', 'Drafts and captures', 'Design rules', 'Choose a card…', 'Open preview', 'Team design', 'Web preview', 'New tab', 'Web address'],
  ['fr', 'Maquettes et captures', 'Règles de conception', 'Choisir une carte…', 'Ouvrir l’aperçu', 'Conception en équipe', 'Aperçu web', 'Nouvel onglet', 'Adresse web'],
  ['zh-CN', '设计稿与截图', '设计规则', '选择卡片…', '打开预览', '团队设计', '网页预览', '新建标签页', '网址'],
  ['ru', 'Макеты и снимки', 'Правила дизайна', 'Выберите карточку…', 'Открыть предпросмотр', 'Дизайн команды', 'Просмотр сайта', 'Новая вкладка', 'Веб-адрес'],
] as const)('shows localized design entry points and web controls in %s without changing card or page data',
  (language, overview, rules, choose, open, team, preview, tab, address) => {
    const card = { id: 'card', title: 'Ridge {0}', projectId: 'p', archivedAt: null } as Card;
    const host = document.createElement('main');
    host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <DesignInspectionView projectId="p" active={false} queueState="off" cards={[card]} columns={[]}
        onOpenCard={vi.fn()} onCreated={vi.fn()} />
      <SharedDesignView workspaceId="ws" projectId="p" expectedMemberId="member" />
      <BrowserView active={false} onOpenSettings={vi.fn()} />
      <BrowserDiagnostics diagnostics={[{ id: 'd', kind: 'console', message: 'Ridge {0}', capturedAt: '2026-03-01T10:00:00Z',
        pageUrl: 'http://localhost:5173/map', line: 9, sourceUrl: 'http://localhost:5173/map.js' }]}
        selectedId="d" snapshot={null} columnId="" reproduction="Open map" saving={false}
        onSelect={vi.fn()} onColumn={vi.fn()} onReproduction={vi.fn()} onCreate={vi.fn()} />
    </UiLanguageContext.Provider>);
    expect(host.querySelector('.design-workspace-modes')?.textContent).toContain(overview);
    expect(host.querySelector('[data-design-view="rules"]')?.textContent).toBe(rules);
    expect(host.querySelector('.design-overview-qa option')?.textContent).toBe(choose);
    expect(host.querySelector('.design-overview-qa option[value="card"]')?.textContent).toContain(card.title);
    expect(host.querySelector('.design-inspection-toolbar button[type="submit"]')?.textContent).toBe(open);
    expect(host.querySelector('.shared-design')?.getAttribute('aria-label')).toBe(team);
    expect(host.querySelector('.browser-empty h2')?.textContent).toBe(preview);
    expect(host.querySelector('.browser-tab-add')?.getAttribute('aria-label')).toBe(tab);
    expect(host.querySelector('label[for="browser-url"]')?.textContent).toBe(address);
    expect(host.querySelector('.browser-diagnostic-source')?.textContent).toContain('http://localhost:5173/map.js:9');
    expect(host.querySelector('.browser-diagnostics textarea')?.textContent).toBe('Open map');
  });
