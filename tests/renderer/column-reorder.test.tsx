import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BoardView, ColumnAgentSettings } from '../../src/renderer/components/BoardView';
import { ColumnFlowSettings } from '../../src/renderer/components/ColumnFlowSettings';
import type { Column, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00Z';
const mutate = async <T,>(action: () => Promise<T>): Promise<T> => action();
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [
    { id: 'second', projectId: 'p', name: 'Später', position: 1, agentId: null, model: null, effort: null, autoStart: false },
    { id: 'first', projectId: 'p', name: 'Zuerst', position: 0, agentId: null, model: null, effort: null, autoStart: false },
  ],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

function renderFlow(current: ProjectSnapshot, column: Column, deleteReason = ''): string {
  return renderToStaticMarkup(<ColumnFlowSettings column={column} snapshot={current} mutate={mutate} onSelectCard={() => undefined} deleteReason={deleteReason}><ColumnAgentSettings column={column} agents={current.agents} mutate={mutate} /></ColumnFlowSettings>);
}

describe('board column settings', () => {
  it('keeps the header trigger and add action visible while settings live in a dialog', () => {
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate }));
    expect(html.indexOf('Spalte Zuerst')).toBeLessThan(html.indexOf('Spalte Später'));
    expect(html).toContain('aria-label="Spalte Zuerst einstellen"');
    expect(html.indexOf('class="column-settings-trigger"')).toBeLessThan(html.indexOf('class="column-header-add"'));
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Karte in Zuerst hinzufügen"');
    expect(html).not.toContain('column-agent-details');
    const settings = renderFlow(snapshot, snapshot.columns[1]!);
    expect(settings).toContain('aria-label="Agent für Zuerst"');
    expect(settings).toContain('aria-label="Wenn eine Karte hier ankommt"');
  });

  it('marks the saved board tint, symbol and purpose in the column', () => {
    const tinted = { ...snapshot.columns[1]!, tint: 'coral' as const, symbol: 'review' as const, purpose: 'Somebody else looks at it.' };
    const current = { ...snapshot, columns: [snapshot.columns[0]!, tinted] };
    const board = renderToStaticMarkup(createElement(BoardView, { snapshot: current, mutate }));
    expect(board).toContain('data-tint="coral"');
    expect(board).toContain('lucide-eye');
    expect(board).toContain('<h3 title="Somebody else looks at it.">Zuerst</h3>');
  });

  it('explains a blocked deletion', () => {
    const todo = { ...snapshot.columns[1]!, name: 'To Do' };
    const paused = { ...snapshot, columns: [snapshot.columns[0]!, todo], queue: { ...snapshot.queue, state: 'paused' as const } };
    const html = renderFlow(paused, todo, 'Spalte enthält aktive oder archivierte Karten');
    expect(html).toContain('Spalte enthält aktive oder archivierte Karten');
    expect(html).toMatch(/<button[^>]*(?=[^>]*disabled="")(?=[^>]*aria-label="Spalte To Do löschen")[^>]*>/);
  });

  it('only lists real sessions of cards currently in the selected column', () => {
    const first = snapshot.columns[1]!;
    const second = snapshot.columns[0]!;
    const card = { id: 'card', projectId: 'p', columnId: first.id, title: 'Draft', description: '', priority: 'none' as const, labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null };
    const elsewhere = { ...card, id: 'other', columnId: second.id, title: 'Other' };
    const current = { ...snapshot, cards: [card, elsewhere], sessions: [
      { id: 'run', projectId: 'p', cardId: card.id, agentId: 'codex', state: 'running' as const, startedAt: stamp, endedAt: null, exitCode: null, output: '' },
      { id: 'other-run', projectId: 'p', cardId: elsewhere.id, agentId: 'codex', state: 'exited' as const, startedAt: stamp, endedAt: stamp, exitCode: 0, output: '' },
    ] };
    const flow = renderFlow(current, first, 'Spalte enthält aktive oder archivierte Karten');
    const html = flow.slice(flow.indexOf('aria-labelledby="column-sessions-title"'));
    expect(html).toContain('Sitzungen aktueller Karten');
    expect(html).toContain('Draft');
    expect(html).toContain('Läuft');
    expect(html).not.toContain('Other');
  });

  it('keeps search visible and groups priority, label, column and archive filters', () => {
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate }));
    expect(html).toContain('aria-label="Boarddarstellung"');
    expect(html).not.toContain('Ansicht<');
    expect(html.indexOf('aria-label="Boarddarstellung"')).toBeLessThan(html.indexOf('aria-label="Karten suchen"'));
    expect(html).toContain('aria-label="Karten suchen"');
    expect(html).toMatch(/<summary><svg[^]*?<\/svg>Filter<\/summary>/);
    expect(html.indexOf('aria-label="Karten suchen"')).toBeLessThan(html.indexOf('<details class="board-filter-options"'));
    expect(html.indexOf('<details class="board-filter-options"')).toBeLessThan(html.indexOf('aria-label="Priorität filtern"'));
    // The cards of this board carry no label, so there is nothing to choose.
    expect(html).not.toContain('aria-label="Label filtern"');
    expect(html).toContain('aria-label="Spalte filtern"');
    expect(html).toContain('aria-label="Archivstatus filtern"');
  });
});
