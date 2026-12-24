import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { BrainstormDisclosure } from '../../src/renderer/components/BrainstormConversation';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Example', path: 'example', createdAt: '' },
  columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

it.each([
  ['en', 'New note', 'Explore ideas', 'Save note'],
  ['fr', 'Nouvelle note', 'Approfondir', 'Enregistrer la note'],
  ['zh-CN', '新建笔记', '深入探讨', '保存笔记'],
  ['ru', 'Новая заметка', 'Развить идею', 'Сохранить заметку'],
] as const)('shows localized capture and discussion in %s and keeps the team disclosure separate', (language, note, chat, save) => {
  const local = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <IdeasView snapshot={snapshot} onOpenCard={() => undefined} mutate={async () => null} />
  </UiLanguageContext.Provider>);
  expect(local).toContain(note);
  expect(local).toContain(chat);
  expect(local).toContain(save);
  expect(local).toContain('README');
  const shared = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <BrainstormDisclosure team />
  </UiLanguageContext.Provider>);
  expect(shared).not.toContain('README');
  expect(shared).toContain('300');
  expect(shared).not.toContain('Welche Daten gehen an den Agenten?');
});
