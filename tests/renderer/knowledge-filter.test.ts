import { describe, expect, it } from 'vitest';
import type { Card, MemoryNote, ProjectSnapshot, Session } from '../../src/shared/types';
import { sessionMemoryDraft } from '../../src/renderer/activity-transcript';
import { emptyKnowledgeFilter, filterKnowledgeProject, type KnowledgeFilter } from '../../src/renderer/knowledge-filter';
import { knowledgeMapPageForCard, projectKnowledgeMapPage, visibleKnowledgeSessionNotes } from '../../src/renderer/project-knowledge-map';

const day = '2026-03-29';
const noon = new Date(day + 'T12:00:00').toISOString();
const older = '2025-01-03T10:00:00Z';
const period = { ...emptyKnowledgeFilter, from: day, to: day };

function card(id: string, updatedAt = noon): Card {
  return { id, title: id, projectId: 'p', columnId: 'todo', description: '', priority: 'none', labels: [],
    position: 0, wireframeRequired: false, createdAt: older, updatedAt, archivedAt: null, assigneeMemberId: null };
}
function run(id: string, cardId: string, state: Session['state'] = 'exited', endedAt = noon): Session {
  return { id, cardId, projectId: 'p', agentId: 'agent', state, output: 'Example output', startedAt: older, endedAt, exitCode: null };
}
function note(source: Session, updatedAt = noon): MemoryNote {
  return { id: 'note-' + source.id, projectId: 'p', ...sessionMemoryDraft(source, source.cardId, 'Agent'), createdAt: older, updatedAt };
}
function project(cards: Card[], sessions: Session[] = [], notes: MemoryNote[] = []): ProjectSnapshot {
  return { project: { id: 'p', name: 'Example', path: 'example', createdAt: older }, cards, sessions, notes,
    agents: [], columns: [], workflows: [],
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: 'p', state: 'active', requestedAt: null, running: [] } };
}
const ids = (items: { id: string }[]) => items.map(item => item.id);
function sources(snapshot: ProjectSnapshot, filter: KnowledgeFilter, cardIds?: ReadonlySet<string>) {
  const { cards, sessions, notes } = filterKnowledgeProject(snapshot, filter, cardIds);
  return [ids(cards), ids(sessions), ids(notes)];
}

describe('knowledge graph filters', () => {
  it('keeps the original graph and only same-project sources with a complete chain of evidence', () => {
    const saved = run('saved', 'a', 'exited', older);
    const runs = [saved, run('active', 'a', 'running'), { ...run('blank', 'a'), output: ' \n ' },
      run('missing', 'none'), run('orphan', 'foreign'), { ...run('foreign', 'a'), projectId: 'q' }];
    const snapshot = project([card('a', older), card('b'), { ...card('foreign'), projectId: 'q' }], runs,
      [...runs.map(item => note(item)), { ...note(saved), id: 'plain', tags: [] },
        { ...note(saved), id: 'unverified', body: 'Sitzung: saved' }, { ...note(saved), id: 'outside', projectId: 'q' }]);
    const before = structuredClone(snapshot);
    const filtered = filterKnowledgeProject(snapshot, emptyKnowledgeFilter);
    expect(projectKnowledgeMapPage(filtered)).toEqual(projectKnowledgeMapPage(snapshot));
    expect(ids(filtered.notes)).toEqual(['note-saved']);
    expect(ids(filtered.sessions)).toEqual(['saved']);
    expect(ids(filtered.cards)).toEqual(['a', 'b']);
    expect(snapshot).toEqual(before);
  });

  it.each(['2026-03-29', '2026-10-25', '2024-02-29'])('uses inclusive local boundaries on %s', date => {
    const first = new Date(date + 'T00:00:00').getTime();
    const last = new Date(date + 'T23:59:59.999').getTime();
    const snapshot = project([first - 1, first, last, last + 1].map((time, i) => card(String(i), new Date(time).toISOString())));
    expect(sources(snapshot, { ...period, from: date, to: date })[0]).toEqual(['1', '2']);
    expect(sources(snapshot, { ...emptyKnowledgeFilter, from: date })[0]).toEqual(['1', '2', '3']);
    expect(sources(snapshot, { ...emptyKnowledgeFilter, to: date })[0]).toEqual(['0', '1', '2']);
  });

  it.each([['2026-02-29', ''], ['', '2026-04-31'], ['2026-3-01', ''], ['invalid', ''], ['2026-04-01', day]])(
    'returns no anchors for invalid bounds %s to %s', (from, to) => {
      const saved = run('saved', 'a');
      expect(sources(project([card('a')], [saved], [note(saved)]), { ...period, from, to })).toEqual([[], [], []]);
    });

  it('dates each source independently and preserves only the parents of a matching source', () => {
    const old = run('old', 'a', 'failed', older);
    const ended = run('ended', 'b');
    const fallback = { ...run('fallback', 'b', 'stopped'), startedAt: noon, endedAt: null };
    const snapshot = project([card('a', older), card('b', older), card('c'), card('d', older)],
      [old, ended, fallback, run('unrelated', 'a', 'exited', older), run('undated', 'd', 'exited', 'bad-date')],
      [note(old), note(ended, older)]);
    expect(sources(snapshot, period)).toEqual([['a', 'b', 'c'], ['old', 'ended', 'fallback'], ['note-old']]);
    expect(sources(snapshot, { ...period, kind: 'tasks' })).toEqual([['c'], [], []]);
    expect(sources(snapshot, { ...period, kind: 'runs' })).toEqual([['b'], ['ended', 'fallback'], []]);
    expect(sources(snapshot, { ...period, kind: 'notes' })).toEqual([['a'], ['old'], ['note-old']]);
    expect(sources(snapshot, { ...period, kind: 'notes', state: 'exited' })).toEqual([[], [], []]);
    expect(sources(snapshot, { ...period, state: 'failed' })).toEqual([['a'], ['old'], ['note-old']]);
    expect(sources(snapshot, { ...period, state: 'stopped' })).toEqual([['b'], ['fallback'], []]);
  });

  it('intersects status, source type and card IDs without restoring unrelated cards', () => {
    const failed = run('failed', 'a', 'failed');
    const passed = run('passed', 'b');
    const snapshot = project([card('a'), card('b'), card('c')], [failed, passed], [note(failed), note(passed)]);
    expect(sources(snapshot, period, new Set())).toEqual([[], [], []]);
    expect(sources(snapshot, period, new Set(['b']))).toEqual([['b'], ['passed'], ['note-passed']]);
    expect(sources(snapshot, { ...period, state: 'exited' }, new Set(['a']))).toEqual([[], [], []]);
    expect(sources(snapshot, { ...period, kind: 'tasks', state: 'failed' })).toEqual([['a'], [], []]);
  });

  it('filters note dates before choosing the newest visible copy for a run', () => {
    const saved = run('saved', 'a', 'exited', older);
    const matching = note(saved);
    const newer = { ...matching, id: 'later', updatedAt: '2027-01-03T10:00:00Z' };
    const snapshot = project([card('a')], [saved], [newer, matching]);
    const filtered = filterKnowledgeProject(snapshot, { ...period, kind: 'notes' });
    const page = projectKnowledgeMapPage(filtered);
    expect(visibleKnowledgeSessionNotes(page.groups, filtered.notes, 'p')).toEqual({
      links: [{ note: matching, sessionId: 'saved' }], hidden: 0,
    });
  });

  it('locates an older note before limiting the graph to four cards and two runs per card', () => {
    const cards = Array.from({ length: 9 }, (_, i) => card('card-' + i));
    const saved = run('saved', 'card-8', 'failed', older);
    const snapshot = project(cards, [...cards.map((item, i) => run('run-' + i, item.id)), run('extra', 'card-8'), saved], [note(saved)]);
    expect(knowledgeMapPageForCard(snapshot, 'card-8')).toBe(2);
    expect(projectKnowledgeMapPage(snapshot, 2).hiddenSessions).toBe(1);
    const filtered = filterKnowledgeProject(snapshot, { ...period, kind: 'notes' });
    const page = projectKnowledgeMapPage(filtered, 2);
    expect(page).toMatchObject({ page: 0, pages: 1, totalCards: 1, totalSessions: 1, hiddenSessions: 0 });
    expect(visibleKnowledgeSessionNotes(page.groups, filtered.notes, 'p').links).toEqual([{ note: note(saved), sessionId: 'saved' }]);
  });
});
