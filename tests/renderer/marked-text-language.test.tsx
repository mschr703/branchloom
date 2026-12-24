// @vitest-environment jsdom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { LocalKnowledgeSearch } from '../../src/renderer/components/LocalKnowledgeSearch';
import { LocalSemanticSearch } from '../../src/renderer/components/LocalSemanticSearch';
import { ProjectKnowledgeIndex } from '../../src/renderer/components/ProjectKnowledgeIndex';
import { SharedCardSummary } from '../../src/renderer/components/RemoteTeamBoardView';
import { TeamPlannerTableView } from '../../src/renderer/components/TeamPlannerTableView';
import { shownExcerpt, shownText } from '../../src/renderer/marked-text-language';
import type { ProjectSnapshot } from '../../src/shared/types';
import { clearShown, press, show } from './shown-language';

vi.mock('../../src/renderer/components/ProjectKnowledgeMap', () => ({ ProjectKnowledgeMap: () => null }));

const stamp = '2026-03-01T10:00:00Z';
const card = { id: 'abcdef12', projectId: 'p', columnId: 'c', title: '[Sensitive title hidden]', description: '', priority: 'none', labels: [], position: 0,
  createdAt: stamp, updatedAt: stamp, archivedAt: null, plannedDueDate: null, nextStep: '[Sensitive planning text hidden]', planningArea: null,
  assigneeMemberId: null, revision: 1, runningSince: null, memberRun: null } as unknown as CollaborativeTeamBoard['cards'][number];

const hidden = [
  ['de', '[Vertraulicher Titel ausgeblendet]', '[Vertraulicher Plantext ausgeblendet]'],
  ['en', '[Sensitive title hidden]', '[Sensitive planning text hidden]'],
  ['fr', '[Titre confidentiel masqué]', '[Texte de plan confidentiel masqué]'],
  ['zh-CN', '[机密标题已隐藏]', '[机密计划内容已隐藏]'],
  ['ru', '[Конфиденциальный заголовок скрыт]', '[Конфиденциальный текст плана скрыт]'],
] as const;

describe('a protected title', () => {
  it.each(hidden)('is named in %s on the shared board and in its table', (language, title, step) => {
    const board = renderToStaticMarkup(<SharedCardSummary card={card} members={null} observedAt={stamp} language={language} />);
    const table = renderToStaticMarkup(<TeamPlannerTableView language={language} members={[]} groupBy="stage" onOpenCard={vi.fn()}
      board={{ columns: [{ id: 'c', name: 'Beds', startsAgent: false }], cards: [card], observedAt: stamp } as unknown as CollaborativeTeamBoard} />);
    for (const html of [board, table]) { expect(html).toContain(title); expect(html).toContain(step); if (language !== 'en') expect(html).not.toContain('Sensitive'); }
  });

  it('leaves every other text alone', () => {
    for (const [language] of hidden) for (const text of ['Hochbeet bauen', 'About [Sensitive title hidden]', '', 'toString']) expect(shownText(language, text)).toBe(text);
  });
});

const excerpts = [
  ['de', 'Priorität: Hoch', 'Labels: garden, Beet'], ['en', 'Priority: High', 'Labels: garden, Beet'], ['fr', 'Priorité : Haute', 'Étiquettes : garden, Beet'],
  ['zh-CN', '优先级：高', '标签：garden, Beet'], ['ru', 'Приоритет: Высокий', 'Метки: garden, Beet'],
] as const;
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');
const hit = { kind: 'task', sourceId: 't', title: 'Hochbeet', snippet: 'Bretter holen Priorität: high Labels: garden, Beet', updatedAt: stamp, gitRef: null, path: null, cardId: 't', sessionId: null } as const;

describe('the excerpt of a card', () => {
  it.each(excerpts)('names priority and labels in %s and keeps what people wrote', (language, priority, labels) => {
    expect(plain(shownExcerpt(language, hit))).toBe(`Bretter holen ${priority} ${labels}`);
    expect(plain(shownExcerpt(language, { kind: 'task', snippet: 'Priorität: high' }))).toBe(priority);
    // Without the priority the line could be the last sentence of the description.
    for (const snippet of ['Labels: garden', 'Priorität: high zuerst', 'Priorität: egal', '']) expect(shownExcerpt(language, { kind: 'task', snippet })).toBe(snippet);
    expect(shownExcerpt(language, { ...hit, kind: 'code' })).toBe(hit.snippet);
  });

  const status = { projectId: 'p', localTaskComparison: true, indexedAt: stamp, counts: {} };
  const studio = { refreshProjectMemoryIndex: async () => status, searchProjectMemoryIndex: async () => ({ status, hits: [hit] }) };
  const snapshot = { project: { id: 'p' }, sessions: [], cards: [] } as unknown as ProjectSnapshot;
  afterEach(clearShown);

  it.each(excerpts)('shows it in %s in the local search', async (language, priority) => {
    const host = await show(language, studio, <LocalKnowledgeSearch projectId="p" revision="1" onReveal={vi.fn()} />);
    const field = host.querySelector<HTMLInputElement>('input[type=search]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Bretter');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(done => setTimeout(done, 220));
    });
    expect(plain(host.textContent!)).toContain(`Bretter holen ${priority}`);
  });

  it.each(excerpts)('shows it in %s among the similar cards', async (language, priority) => {
    const models = async () => [{ name: 'embed-fixture', size: 1e9, license: null, digest: 'a'.repeat(64) }];
    const host = await show(language, { ...studio, localKnowledgeSearchModels: models }, <LocalSemanticSearch projectId="p" query="Bretter" short={false} onRevoked={vi.fn()} onResults={vi.fn()} />);
    expect(plain(host.textContent!)).toContain(`Bretter holen ${priority}`);
  });

  it.each(excerpts)('shows it in %s in the list of sources and next to it', async (language, priority) => {
    const host = await show(language, studio, <ProjectKnowledgeIndex snapshot={snapshot} />);
    await press(host, '.knowledge-index-head button:last-of-type');
    await act(async () => { await new Promise(done => setTimeout(done, 220)); });
    await press(host, '.knowledge-index-result');
    for (const place of ['.knowledge-index-result', '.knowledge-index-detail']) expect(plain(host.querySelector(place)!.textContent!)).toContain(`Bretter holen ${priority}`);
  });
});
