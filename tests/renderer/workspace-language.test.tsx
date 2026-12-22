import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { noteCounts } from '../../src/renderer/workspace-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { MemoryView } from '../../src/renderer/components/MemoryView';
import { WhiteboardTools } from '../../src/renderer/components/WhiteboardTools';

const createdAt = '2026-03-03T00:00:00Z';
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Test', path: 'example', createdAt },
  columns: [], cards: [], agents: [], sessions: [], workflows: [],
  notes: ['Notiz $&', 'Bearbeiten'].map((title, i) => ({
    id: String(i), projectId: 'p', title, body: 'Aufgabe', tags: ['Entwurf'],
    links: i ? [] : ['1'], createdAt, updatedAt: createdAt,
  })),
};

describe('workspace language', () => {
  it('uses the correct forms for counts', () => {
    expect(noteCounts('ru', 21, 12)).toBe('21 заметка · 12 ссылок');
    expect(noteCounts('ru', 2, 1)).toBe('2 заметки · 1 ссылка');
    expect(noteCounts('fr', 1, 0)).toBe('1 note · 0 lien');
    expect(noteCounts('zh-CN', 12, 4)).toBe('12 条笔记 · 4 个链接');
  });

  it.each([
    ['de', 'Notizgraph', 'Notiz Notiz $&amp; öffnen', 'Notiz hinzufügen', 'Verbinden', 'Auf eine andere Box ziehen oder zwei Boxen anklicken.'],
    ['en', 'Note graph', 'Open note Notiz $&amp;', 'Add note', 'Connect', 'Drag to another box or click two boxes.'],
    ['fr', 'Graphe des notes', 'Ouvrir la note Notiz $&amp;', 'Ajouter une note', 'Relier', 'Glissez vers un autre bloc ou cliquez sur deux blocs.'],
    ['zh-CN', '笔记图谱', '打开笔记 Notiz $&amp;', '添加笔记', '连接', '拖到另一个内容框，或依次单击两个内容框。'],
    ['ru', 'Граф заметок', 'Открыть заметку Notiz $&amp;', 'Добавить заметку', 'Связать', 'Перетащите на другой блок или нажмите на два блока.'],
  ] as const)('uses %s for the controls while preserving authored content', (language, graph, open, note, connect, hint) => {
    const html = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <MemoryView snapshot={snapshot} mutate={async action => action()} />
      <WhiteboardTools team dragType="text/plain" disabled={false} open={false}
        onOpenChange={() => {}} onShape={() => {}} connecting={false} connectDisabled={false} onConnect={() => {}}>
        <span />
      </WhiteboardTools>
    </UiLanguageContext.Provider>);
    expect(html).toContain(graph);
    expect(html).toContain(`aria-label="${open}"`);
    expect(html).toContain(`aria-label="${note}"`);
    const connectButton = html.match(/<button\b[^>]*aria-keyshortcuts="V"[^>]*>/)?.[0];
    expect(connectButton).toContain(`aria-label="${connect}"`);
    expect(connectButton).toContain(`title="${connect} (V) · ${hint}"`);
    expect(connectButton).toContain('aria-pressed="false"');
    expect(html).toContain('>Bearbeiten</strong>');
    expect(html).toContain('>Aufgabe</span>');
    expect(html).toContain('#Entwurf');
  });
});
