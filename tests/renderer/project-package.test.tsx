import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProjectPackageDialog } from '../../src/renderer/components/ProjectPackageDialog';
import { UiLanguageContext } from '../../src/renderer/ui-language';

describe('project package preview', () => {
  it.each([
    ['de', 'Älteres Paket', 'Kartenverbindungen 7', 'Schrittaufträge'],
    ['en', 'older package', 'Card links 7', 'instructions'],
    ['fr', 'ancien paquet', 'Liens entre cartes 7', 'consignes'],
    ['zh-CN', '旧版项目包', '7 个卡片关联', '步骤说明'],
    ['ru', 'старом пакете', 'Связи карточек 7', 'инструкции'],
  ] as const)('explains old packages and new card links before import in %s', (language, old, counts, review) => {
    const view = (version: 1 | 2 | 3, templates = 2) => renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <ProjectPackageDialog preview={{ name: 'Demo', fingerprint: 'test', version, columns: 4, cards: 12, notes: 1,
        workflows: 0, ...(version === 3 && { templates, links: 7 }) }}
        target={{ name: 'New project', path: '' }} onTarget={() => undefined} onClose={() => undefined}
        onImport={() => undefined} onError={() => undefined} />
    </UiLanguageContext.Provider>);
    expect(view(1)).toContain(old);
    expect(view(2)).toContain(old);
    expect(view(3)).not.toContain(old);
    expect(view(3)).toContain(counts);
    expect(view(3)).toContain(review);
    expect(view(3, 0)).toContain(counts);
    expect(view(3, 0)).not.toContain(review);
  });

  it('shows counts, a separate destination and the disabled automation boundary before import', () => {
    const html = renderToStaticMarkup(createElement(ProjectPackageDialog, {
      preview: { fingerprint: 'synthetic', name: 'Demo', columns: 4, cards: 12, notes: 3, workflows: 2 },
      target: { name: 'Demo (Import)', path: '' },
      onTarget: () => undefined,
      onClose: () => undefined,
      onImport: () => undefined,
      onError: () => undefined,
    }));
    expect(html).toContain('4 Spalten · 12 Karten · 3 Notizen · 2 Workflows');
    expect(html).toContain('Es enthält keinen App-Code');
    expect(html).toContain('Agenten, Autostart und Warteschlange bleiben ausgeschaltet');
    expect(html).toContain('Sitzungsprotokolle, Browserdaten und Projektdateien sind nicht enthalten');
    expect(html).toContain('Vorhandener Codeordner');
    expect(html).toContain('Ordner auswählen');
    expect(html).toContain('Als neues Projekt importieren');
    expect(html).toContain('required=""');
  });
});
