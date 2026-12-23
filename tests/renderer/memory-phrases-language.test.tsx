// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cardMemoryLabels, type CardMemoryItem } from '../../src/shared/card-memory';
import type { MemoryGitSource } from '../../src/shared/memory-git-source';
import type { ProjectMemoryHit } from '../../src/shared/project-memory-index';
import type { MemoryNote, ProjectSnapshot } from '../../src/shared/types';
import { clearShown, leftInGerman, openAll, pieces, press, show } from './shown-language';

vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' }, Background: () => null, Controls: () => null,
  ReactFlow: ({ nodes, onNodeClick, children }: { nodes: { id: string; data: { label: ReactNode } }[]; onNodeClick: (event: unknown, node: { id: string }) => void; children: ReactNode }) =>
    <div>{nodes.map(node => <button key={node.id} type="button" data-node={node.id} onClick={event => onNodeClick(event, node)}>{node.data.label}</button>)}{children}</div>,
}));

import { CardMemoryPicker } from '../../src/renderer/components/CardMemoryPicker';
import { MemoryGitSourcePanel } from '../../src/renderer/components/MemoryGitSourcePanel';
import { MemoryVaultImportDialog } from '../../src/renderer/components/MemoryVaultImportDialog';
import { MemoryView } from '../../src/renderer/components/MemoryView';
import { ProjectKnowledgeIndex } from '../../src/renderer/components/ProjectKnowledgeIndex';
import { ProjectKnowledgeMap } from '../../src/renderer/components/ProjectKnowledgeMap';
import { memoryText } from '../../src/renderer/components/memory-phrases-language';

const at = '2026-03-04T09:00:00.000Z';
const hash = (letter: string) => letter.repeat(40);
// Members wrote these words, not the interface.
const own = { task: 'Größe wählen', note: 'Überblick', body: 'Die Liste ist fertig geprüft.', tag: 'Öffentlich', commit: 'Überschrift kürzen', path: 'src/größe.ts', excerpt: 'Der Auszug enthält Wörter.', missing: 'Später klären' };
const members = Object.values(own);
const note = (id: string, title: string, body: string, tags: string[] = []): MemoryNote => ({ id, projectId: 'p', title, body, tags, links: [], createdAt: at, updatedAt: at });
const notes = [note('one', own.note, `${own.body} [[${own.missing}]] [[Doppelt]]`, [own.tag]), note('two', 'Doppelt', ''), note('three', 'Doppelt', ''),
  note('run-note', 'Run note', `Branchloom · Agentenlauf\nSitzung: run\n\n${own.body}`, ['agentenlauf'])];
const card = { id: 'task', projectId: 'p', columnId: 'todo', title: own.task, description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const run = { id: 'run', projectId: 'p', cardId: 'task', agentId: 'agent', state: 'exited', output: 'Saved work', startedAt: at, endedAt: at, exitCode: 0 };
const snapshot = { project: { id: 'p', name: 'Garden', path: 'sample', createdAt: at }, cards: [card], sessions: [run, ...['stopped', 'failed', 'exited'].map((state, index) => ({ ...run, id: `run-${index}`, state }))],
  agents: [], columns: [], workflows: [], notes } as unknown as ProjectSnapshot;
const file = { path: own.path, sourceId: 'file-one', title: own.path };
const mapSources = { gitRef: hash('a'), headCommit: { sourceId: hash('a'), title: own.commit, updatedAt: at }, codeFiles: [file, { ...file, path: 'src/b.ts', sourceId: 'file-two' }], totalCodeFiles: 9 };
const hit = (kind: ProjectMemoryHit['kind'], extra: object = {}) => ({ kind, sourceId: kind === 'commit' ? hash('a') : kind, title: own.task, snippet: '', updatedAt: at, gitRef: null, path: null, cardId: null, sessionId: null, ...extra }) as unknown as ProjectMemoryHit;
const status = { projectId: 'p', localTaskComparison: false, state: 'partial', indexedAt: at, gitRef: hash('a'), counts: { task: 1, conversation: 2, commit: 3, code: 4 }, codeFilesSeen: 9, codeFilesIndexed: 4,
  warning: 'Nicht alle getrackten Quelldateien wurden indexiert; Suche und Treffer zeigen nur den erfassten Teil.' };
const gitSource: MemoryGitSource = { noteId: 'one', hash: hash('a'), subject: own.commit, committedAt: at, attachedAt: at, state: 'in-history', fileReview: 'changed' };
const failing = (text: string) => () => Promise.reject(new Error(`Error invoking remote method 'x': Error: ${text}`));
const noop = () => {};
const mutate = async <T,>(action: () => Promise<T>) => action();
const base = {
  cardContextReferences: async (cardId: string) => ['file', 'folder', 'folder'].map((kind, index) => ({ id: `ref-${index}`, cardId, projectId: 'p', kind, target: [own.path, 'docs', 'plans'][index], addedAt: at, available: index > 0 })),
  projectMemoryMapSources: async () => mapSources, readProjectMemorySource: async () => null,
  refreshProjectMemoryIndex: async () => status, searchProjectMemoryIndex: async () => ({ status, hits: [hit('task', { cardId: 'task' }), hit('conversation', { sessionId: 'run' }), hit('commit', { gitRef: hash('a') }), hit('code', { path: own.path, gitRef: hash('a') })] }),
  memoryGitSource: async () => gitSource, memoryGitCandidates: async () => [{ hash: hash('b'), subject: own.commit, committedAt: at }],
};
const item = (id: string, extra: Partial<CardMemoryItem>): CardMemoryItem => ({ id, kind: 'note', title: own.note, excerpt: own.excerpt, reason: 'Notiz verweist auf diese Karte', updatedAt: at, fingerprint: id, truncated: false, ...extra });
const suggestions = [
  item('a', { kind: 'dependency', title: own.task, reason: 'Direkte Voraussetzung dieser Karte', warning: 'Historische QA vom 2026-03-04 (UTC): nicht bestanden. Aktualität nicht geprüft.', truncated: true }),
  item('b', { kind: 'decision', reason: 'Beantwortete Agentenfrage dieser Karte', warning: 'Frühere Nutzerantwort. Die Umsetzung ist ungeprüft.' }),
  item('c', { reason: `Verknüpft in „${own.note}“`, updatedAt: 'x' }), item('d', { reason: '4 gemeinsame Begriffe mit Karte oder Auftrag', excerpt: own.excerpt.repeat(400) })];
const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const picker = async (language: Language, answer: () => Promise<unknown>) => {
  const host = await show(language, { ...base, previewCardMemory: answer }, <CardMemoryPicker request={{ projectId: 'p', cardId: 'task', agentId: 'agent', prompt: '' }} onChange={noop} />);
  await wait(280);
  await openAll(host);
  return host;
};
type Language = 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';
const map = (language: Language, extra: object = {}) => show(language, base, <ProjectKnowledgeMap snapshot={snapshot} onOpenCard={noop} onOpenSession={noop} onOpenNote={noop} {...extra} />);
const memory = (language: Language, content: ProjectSnapshot = snapshot, studio: object = base) => show(language, studio, <MemoryView snapshot={content} mutate={mutate as never} openNote={{ id: 'one', token: 1 }} />);

const areas: Record<string, (language: Language) => Promise<HTMLElement>> = {
  'the knowledge map': map,
  'the whole map with a file': async language => { const host = await map(language); await press(host, '.knowledge-map-layers button:first-child'); await press(host, '.knowledge-map-scope button:last-of-type'); await press(host, `[data-node="source:file:${own.path}"]`); return host; },
  'a context folder on the map': async language => { const host = await map(language); await press(host, '[data-node="source:folder:docs"]'); return host; },
  'a run on the map': async language => { const host = await map(language); await press(host, '[data-node="conversation:run"]'); return host; },
  'a note on the map': async language => { const host = await map(language); await press(host, '[data-node="conversation:run"]'); await press(host, '[data-node="note:run-note"]'); return host; },
  'a commit on the map': async language => { const host = await map(language); await press(host, '.knowledge-map-layers button:last-child'); await press(host, `[data-node="commit:${hash('a')}"]`); return host; },
  'a result the map cannot show': language => map(language, { reveal: { ...hit('conversation'), token: 1 } }),
  'a map that cannot be read': language => show(language, { ...base, cardContextReferences: failing('x'), projectMemoryMapSources: failing('Git ist nicht installiert oder nicht erreichbar.') }, <ProjectKnowledgeMap snapshot={{ ...snapshot, cards: [], sessions: [] }} />),
  'the project sources': async language => { const host = await show(language, base, <ProjectKnowledgeIndex snapshot={snapshot} onOpenCard={noop} onOpenSession={noop} />); await press(host, '.knowledge-index-view-tabs button:last-child'); await wait(20); await press(host, '.knowledge-index-result:nth-child(2)'); return host; },
  'a source that is gone': async language => { const host = await show(language, base, <ProjectKnowledgeIndex snapshot={snapshot} />); await press(host, '.knowledge-index-view-tabs button:last-child'); await wait(20); await press(host, '.knowledge-index-result:nth-child(3)'); return host; },
  'the note with its Git source': async language => { const host = await memory(language); await press(host, '.memory-git-source-head button:nth-child(2)'); return host; },
  'an empty note area': language => memory(language, { ...snapshot, notes: [] }),
  'an export that fails': async language => { const host = await memory(language, snapshot, { ...base, exportMemoryVault: failing('Bitte einen Exportordner auswählen.') }); for (const button of host.querySelectorAll('button')) if (/Notizen exportieren|all notes|toutes les notes|所有笔记|все заметки/.test(button.textContent!)) await act(async () => button.click()); return host; },
  'the vault import': language => show(language, base, <MemoryVaultImportDialog preview={{ token: 't', directoryName: 'vault', eligible: 1, files: [{ key: 'a.md', title: own.note, eligible: true, reason: null }, { key: 'b.md', title: own.note, eligible: false, reason: 'Titel bereits vorhanden oder im Vault doppelt' }] } as never} selected={new Set(['a.md'])} busy={false} onToggle={noop} onAll={noop} onClose={noop} onImport={noop} />),
  'the sources for a run': async language => { const host = await picker(language, async () => ({ items: suggestions, limited: true, blocked: 2 })); for (const index of [0, 1, 2]) await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click()); await openAll(host); host.querySelectorAll('.card-memory-preview pre').forEach(pre => { pre.textContent = ''; }); return host; },
  'no source for a run': language => picker(language, async () => ({ items: [], limited: false, blocked: 0 })),
  'sources that cannot be loaded': language => picker(language, failing('x')),
};

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= noop; HTMLDialogElement.prototype.close ??= noop; });
afterEach(clearShown);

it.each(Object.keys(areas).flatMap(area => (['en', 'fr', 'zh-CN', 'ru'] as const).map(language => [area, language] as const)))('%s speaks %s', async (area, language) => {
  const host = await areas[area]!(language);
  expect(pieces(host).length).toBeGreaterThan(3);
  expect(leftInGerman(host, language, memoryText, [...members, 'Doppelt'])).toEqual([]);
});

it.each((['missing-files', 'unchanged', 'unavailable'] as const).map(fileReview => ({ ...gitSource, fileReview }))
  .concat((['outside-history', 'missing', 'repository-changed', 'unavailable'] as const).map(state => ({ ...gitSource, state, fileReview: 'unavailable' as const })) as never[]))('reports a source that is $state and $fileReview in English', async source => {
  const host = await show('en', { ...base, memoryGitSource: async () => source }, <MemoryGitSourcePanel projectId="p" noteId="one" />);
  expect(leftInGerman(host, 'en', memoryText, members)).toEqual([]);
});

it('keeps the German wording and every word of the members', async () => {
  const text = (await areas['the sources for a run']!('de')).textContent!;
  for (const words of ['3 ausgewählt', 'Bis zu 3 Auszüge für diesen Lauf hinzufügen.', 'Direkte Voraussetzung dieser Karte', 'Auszug gekürzt', own.excerpt]) expect(text).toContain(words);
  await clearShown();
  const english = (await areas['the sources for a run']!('en')).textContent!;
  for (const words of ['3 selected', 'Direct prerequisite of this card', `Linked in “${own.note}”`, own.excerpt]) expect(english).toContain(words);
});

it('names a linked task, run and folder in the language of the interface', async () => {
  const host = await map('en');
  for (const words of ['2 runs · 2 sources', 'Linked to 1 task', '2 older runs hidden', '1 more file link hidden']) expect(host.textContent).toContain(words);
  expect(host.querySelector('.knowledge-map-related')!.textContent).toContain('Saved run of this task');
  await press(host, '[data-node="conversation:run"]');
  expect(host.querySelector('.knowledge-map-inspector')!.textContent).toMatch(/Belongs to “Größe wählen”.*State: ended\./);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('names every kind of source and why a reference is suggested in %s', language => {
  for (const kind of Object.values(cardMemoryLabels)) expect(Object.hasOwn(memoryText.book, kind)).toBe(true);
  for (const text of ['Referenz und Karte haben ein gemeinsames Schlagwort', 'Gleicher Planungsbereich', 'Gemeinsame Begriffe mit Karte oder Auftrag', 'Für das Projekt freigegebene Erklärung. Kein Auftrag.'])
    expect(memoryText.message(language, text)).not.toBe(text);
});
