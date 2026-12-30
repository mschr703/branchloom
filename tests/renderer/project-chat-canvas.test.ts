import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { languageLocale, type LanguagePreference } from '../../src/renderer/language';
import { nextChatCanvasPosition, prepareChatCanvasNode, savePreparedChatCanvasNode } from '../../src/renderer/project-chat-canvas';
import type { ProjectChatReply, ProjectChatSuggestion } from '../../src/shared/project-chat';
import type { StudioAPI, WhiteboardNode, WhiteboardSnapshot } from '../../src/shared/types';

const suggestion: ProjectChatSuggestion = { kind: 'canvas', title: 'System map', body: 'Review the saved queue boundary.', steps: ['List inputs', 'Check approval'] };
const shown = (at: string, language: LanguagePreference = 'de') => new Date(at).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
const cited = (...sources: Partial<ProjectChatReply['sources'][number]>[]): ProjectChatReply => ({ ...reply('project'),
  sources: sources.map((source) => ({ ...reply('project').sources[0]!, ...source })) });
function reply(projectId: string): ProjectChatReply {
  return {
    answer: 'The queue has a saved boundary.',
    suggestion,
    sources: [{ kind: 'task', sourceId: 'card\n1', title: 'Queue', snippet: 'Stored queue', updatedAt: '2026-11-25T07:00:00.000Z', gitRef: null, path: null, cardId: 'card-1', sessionId: null }],
    index: { projectId, state: 'ready', indexedAt: '2026-11-25T07:01:00.000Z', gitRef: null,
      counts: { task: 1, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null },
  };
}

describe('explicit project-chat canvas handoff', () => {
  it('only persists a node after the user-triggered write and keeps it after reopening SQLite', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-canvas-'));
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const dbPath = join(root, 'studio.sqlite');
    const store = new StudioStore(dbPath);
    try {
      const project = store.createProject({ name: 'Synthetic', path: repo });
      const prepared = prepareChatCanvasNode(project.id, reply(project.id), suggestion);
      expect(prepared.description).toContain(`Belege (Stand ${shown('2026-11-25T07:01:00.000Z')}):`);
      expect(prepared.description).toContain('\n- Aufgabe · Queue (#card 1)\n');
      expect(whiteboardSnapshot(store, project.id).nodes).toEqual([]);
      const node = createWhiteboardNode(store, { projectId: project.id, ...prepared,
        ...nextChatCanvasPosition(whiteboardSnapshot(store, project.id).nodes) });
      expect(node).toMatchObject({ title: 'System map', x: 40, y: 40, reference: null });
      store.close();
      const reopened = new StudioStore(dbPath);
      try { expect(whiteboardSnapshot(reopened, project.id).nodes).toMatchObject([{ id: node.id, description: prepared.description }]); }
      finally { reopened.close(); }
    } finally {
      try { store.close(); } catch { /* Already closed after the persistence check. */ }
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a sketch of another project before a save can be offered', () => {
    expect(() => prepareChatCanvasNode('another-project', reply('project'), suggestion)).toThrow('gehört nicht zu diesem Projekt');
    expect(() => prepareChatCanvasNode('project', null, suggestion)).toThrow('gehört nicht zu diesem Projekt');
    expect(() => prepareChatCanvasNode('project', reply('project'), { ...suggestion, kind: 'task' })).toThrow('gehört nicht zu diesem Projekt');
  });

  it('keeps a sketch without sources and says so in the saved note', () => {
    const { description } = prepareChatCanvasNode('project', { ...reply('project'), sources: [] }, suggestion);
    expect(description).toContain('Im Gespräch ohne Projektquelle entstanden.');
    expect(description).not.toContain('Belege');
    const undated = prepareChatCanvasNode('project', { ...reply('project'), index: { ...reply('project').index, indexedAt: null } }, suggestion);
    expect(undated.description).toContain('Im Gespräch angezeigte Belege:\n- Aufgabe · Queue (#card 1)');
  });

  it('names the sources as the chat does, but not the private titles of ideas and decisions', () => {
    const { description } = prepareChatCanvasNode('project', cited(
      { sourceId: '143a6f52-2062-4286-ade6-4ebaaa407c6e', title: 'Build the\nbooking page' },
      { kind: 'conversation', sourceId: 'da327d99-4697-4081-9419-e317799cd5e5', title: 'Build the booking page' },
      { kind: 'commit', sourceId: 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12', title: 'Keep the chosen day' },
      { kind: 'code', sourceId: 'src/booking.ts#1', title: 'src/booking.ts:1-40' },
      { kind: 'idea', sourceId: '5b7c9d11-2062-4286-ade6-4ebaaa407c6e', title: 'Sell vouchers later' },
      { kind: 'decision', sourceId: '9e8f7a66-2062-4286-ade6-4ebaaa407c6e', title: 'No refunds for now' }), suggestion);
    expect(description).toContain(['', '- Aufgabe · Build the booking page (#143a6f52)', '- Agentenlauf · Build the booking page (#da327d99)',
      '- Commit · Keep the chosen day (ab12cd34)', '- Code · src/booking.ts:1-40', '- Idee (#5b7c9d11)', '- Entscheidung (#9e8f7a66)', ''].join('\n'));
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('writes the note in %s when the app does', (language) => {
    const sourced = prepareChatCanvasNode('project', reply('project'), suggestion, language).description;
    const unsourced = prepareChatCanvasNode('project', cited(), suggestion, language).description;
    expect(sourced + unsourced).not.toMatch(/Schritte|Belege|Stand|Aufgabe|Quelle|Gespräch|T07:01/);
    expect(sourced).toContain(shown('2026-11-25T07:01:00.000Z', language));
    expect(sourced).toContain(' · Queue (#card 1)');
  });

  it('leaves the room to the text of the person and counts the sources that no longer fit', () => {
    const many = cited(...Array.from({ length: 20 }, (_, index) => ({ sourceId: String(index).padStart(8, '0'), title: `Card ${index}` })));
    const note = (length: number) => prepareChatCanvasNode('project', many, { ...suggestion, body: 'x'.repeat(length), steps: [] }).description;
    const listed = (text: string) => text.match(/^- Aufgabe · Card \d+ \(#\d{8}\)$/gm)?.length ?? 0;
    expect(listed(note(100))).toBe(20);
    expect(note(100)).not.toContain('weitere');
    const long = note(1_600);
    expect(long.length).toBeLessThanOrEqual(2_000);
    expect(long.startsWith('x'.repeat(1_600) + '\n\n')).toBe(true);
    expect(listed(long)).toBeGreaterThan(0);
    expect(long).toContain(`\n- und ${20 - listed(long)} weitere\n`);
    expect(note(1_840)).toContain(':\n- 20 Quellen\n');
    expect(note(1_840).length).toBeLessThanOrEqual(2_000);
  });

  it('rejects invalid title and excessive whiteboard content without truncating it', () => {
    expect(() => prepareChatCanvasNode('project', reply('project'), { ...suggestion, title: 'a'.repeat(121) })).toThrow('120 Zeichen');
    expect(() => prepareChatCanvasNode('project', reply('project'), { ...suggestion, body: 'x'.repeat(2000) })).toThrow('zu lang');
    expect(nextChatCanvasPosition([{ x: 40, y: 40 }, { x: 360, y: 40 }])).toEqual({ x: 680, y: 40 });
  });

  it('does not write when the active project changes while its whiteboard is loading', async () => {
    let finishRead!: (board: WhiteboardSnapshot) => void;
    let active = true;
    const api = {
      whiteboard: vi.fn(() => new Promise<WhiteboardSnapshot>((resolve) => { finishRead = resolve; })),
      createWhiteboardNode: vi.fn(async (_input: Parameters<StudioAPI['createWhiteboardNode']>[0]) => ({} as WhiteboardNode)),
    };
    const pending = savePreparedChatCanvasNode(api, 'old-project', 'Title', 'Description', () => active);
    active = false;
    finishRead({ nodes: [], edges: [] });
    await expect(pending).rejects.toThrow('Projekt wurde gewechselt');
    expect(api.createWhiteboardNode).not.toHaveBeenCalled();
  });
});
