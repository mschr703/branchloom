import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

const at = '2026-11-24T04:00:00.000Z';
const workflow: Workflow = {
  id: 'workflow', projectId: 'project', name: 'Implement then review', cardIds: ['card'],
  steps: [
    { id: 'implement', columnId: 'implement', agentId: 'agent', model: 'implement-model', effort: 'medium', requireApproval: false },
    { id: 'review', columnId: 'review', agentId: 'agent', model: 'review-model', effort: 'high', requireApproval: false },
  ],
  state: 'paused', currentStep: 1, pauseReason: 'review', createdAt: at, updatedAt: at,
};
const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetic', path: 'C:\\synthetic', createdAt: at },
  columns: [
    { id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
    { id: 'implement', projectId: 'project', name: 'Executing', position: 1, autoStart: false, agentId: null, model: null, effort: null },
    { id: 'review', projectId: 'project', name: 'Code Review', position: 2, autoStart: false, agentId: null, model: null, effort: null },
  ],
  cards: [{ id: 'card', projectId: 'project', columnId: 'review', title: 'Synthetic card', description: '', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Local agent', kind: 'antigravity', command: 'agy', args: [], model: null, enabled: true }],
  sessions: [], workflows: [workflow], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};
const mutate = async <T,>(action: () => Promise<T>): Promise<T> => action();

describe('paused multi-step workflow view', () => {
  it('shows a completed handoff next to its remaining cards and labels the old error as historical', () => {
    const remaining = { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' };
    const recent: Workflow = { ...workflow, cardIds: [remaining.id], pauseReason: 'user',
      startError: { message: 'Karte „Desserts“: Übernimm zuerst das Ergebnis.', at },
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete', adoptedAt: '2026-11-24T05:00:00.000Z' },
        { cardId: remaining.id, state: 'pending', sessionId: null, inputs: { adoptedAt: '2026-11-24T05:00:00.000Z' } }] };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, remaining], workflows: [recent] }, mutate, onOpenWorktree: () => undefined }));
    expect(html).toContain('1 von 2 Karten bearbeitet');
    expect(html).toContain('Karten 2 · Schritte 2');
    expect(html).toContain('Ins Projekt übernommen');
    expect(html).toContain('<summary>Letzter Startversuch</summary>');
    expect(html).toContain('Übernimm zuerst das Ergebnis.');
    const article = html.slice(html.indexOf('id="workflow-workflow"')).split('</article>')[0]!;
    const buttons = article.slice(article.indexOf('class="workflow-actions"'));
    expect(buttons).toContain('Beim Fortsetzen prüft Branchloom');
    expect(buttons).not.toContain('Übernimm zuerst das Ergebnis.');
    const uncertain = { ...recent, stepCards: [recent.stepCards![0]!, { ...recent.stepCards![1]!, inputs: undefined }] };
    const pending = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, remaining], workflows: [uncertain] }, mutate, onOpenWorktree: () => undefined }));
    expect(pending).not.toContain('<summary>Letzter Startversuch</summary>');
    expect(pending).toContain('Übernimm zuerst das Ergebnis.');
    expect(html).not.toContain('wf-step-review');
    const more: Workflow = { ...recent, state: 'running', slotWait: 'project', pauseReason: undefined, startError: undefined,
      stepCards: [recent.stepCards![0]!, { cardId: remaining.id, state: 'running', sessionId: 'second' }] };
    const running = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, remaining], workflows: [more] }, mutate }));
    expect(running).toContain('state-badge running');
    expect(running).not.toContain('Wartet auf Platz');
  });

  it('keeps a wireframe approval visible after adopting an independent parallel card', () => {
    const other = { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' };
    const recent: Workflow = { ...workflow, cardIds: [other.id], pauseReason: 'user',
      startError: { message: 'Karte „Desserts“ wartet auf die aktuelle Wireframe-Freigabe.', at },
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete', adoptedAt: '2026-11-24T05:00:00.000Z' },
        { cardId: other.id, state: 'pending', sessionId: null }] };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, other], workflows: [recent] }, mutate }));
    expect(html).toContain('Ins Projekt übernommen');
    expect(html).not.toContain('<summary>Letzter Startversuch</summary>');
    const article = html.slice(html.indexOf('id="workflow-workflow"')).split('</article>')[0]!;
    const buttons = article.slice(article.indexOf('class="workflow-actions"'));
    expect(buttons).toContain('Wireframe-Freigabe');
    expect(buttons).not.toContain('Beim Fortsetzen prüft Branchloom');
  });

  it('recognises the last handoff in an eight-card step only for the matching prerequisite', () => {
    const cards = Array.from({ length: 8 }, (_, i) => ({ ...snapshot.cards[0]!, id: 'step-' + i, title: 'Teil ' + i }));
    const last = cards[7]!, seventh = cards[6]!;
    const early = '2026-11-24T03:00:00.000Z', later = '2026-11-24T05:00:00.000Z';
    const reason = 'Karte „Teil 7“: Sichere die offenen Änderungen von „Teil 6“ und übernimm sie ins Projekt.';
    const view = (received?: string | null, extra = early, message = reason) => {
      const current: Workflow = { ...workflow, cardIds: [last.id], pauseReason: 'user', startError: { message, at },
        stepCards: [...cards.slice(0, 6).map((card, i) => ({ cardId: card.id, state: 'complete' as const,
          sessionId: 'original-' + i, adoptedAt: i === 5 ? extra : early })),
          { cardId: seventh.id, state: 'complete', sessionId: 'original-6', revisedCardAdoptedAt: later },
          { cardId: last.id, state: 'pending', sessionId: null, inputs: received === undefined ? undefined : { adoptedAt: received } }] };
      return renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, cards, workflows: [current] }, mutate }));
    };
    const accepted = view(later);
    expect(accepted).toContain('7 von 8 Karten bearbeitet');
    expect(accepted).toContain('7 ins Projekt übernommen');
    expect(accepted).toContain('<summary>Letzter Startversuch</summary>');
    expect(accepted).toContain(reason);
    expect(view(later, later)).toContain('<summary>Letzter Startversuch</summary>');
    for (const other of [view(), view(early), view(null, later),
      view(later, early, 'Karte „Teil 7“ wartet auf die aktuelle Wireframe-Freigabe.')])
      expect(other).not.toContain('<summary>Letzter Startversuch</summary>');
  });

  it('keeps the right prerequisite visible after an unrelated card was taken into the project', () => {
    const link = { ...snapshot.cards[0]!, id: 'choices', title: 'Auswahl' };
    const next = { ...link, id: 'total', title: 'Summe' };
    const paused: Workflow = { ...workflow, cardIds: [link.id, next.id], pauseReason: 'user',
      startError: { message: 'Karte „Summe“: Übernimm zuerst das Ergebnis.', at },
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete', adoptedAt: '2026-11-24T05:00:00.000Z' },
        { cardId: link.id, state: 'complete', sessionId: 'second' }, { cardId: next.id, state: 'pending', sessionId: null }] };
    const session = { id: 'second', cardId: link.id, projectId: next.projectId, agentId: 'agent', state: 'exited',
      exitCode: 0, worktreePath: '/synthetic/selection', startedAt: at, endedAt: at } as ProjectSnapshot['sessions'][number];
    const render = (flow: Workflow) => renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, link, next], workflows: [flow], sessions: [session],
      cardWaits: { total: [{ cardId: link.id, title: link.title, source: 'manual', state: 'done', revision: 1 }] } },
      mutate, onOpenWorktree: () => undefined }));
    expect(render(paused)).toContain('Vorher Änderungen von „Auswahl“ prüfen');
    expect(render({ ...paused, state: 'running', startError: undefined })).not.toContain('Vorher Änderungen');
    expect(render({ ...paused, cardIds: [next.id], stepCards: paused.stepCards!.map(row =>
      row.cardId === link.id ? { ...row, adoptedAt: '2026-11-24T06:00:00.000Z' } : row) })).not.toContain('Vorher Änderungen');
  });

  it('puts the active local workflow before an unrelated automatic queue switch without duplicating cards', () => {
    const next = { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' };
    const recent: Workflow = { ...workflow, cardIds: ['card', next.id],
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete' }, { cardId: next.id, state: 'pending', sessionId: null }] };
    const other: Workflow = { ...workflow, id: 'history', state: 'done' };
    const page = (state: 'off' | 'paused') => renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards: [...snapshot.cards, next], workflows: [other, recent], queue: { ...snapshot.queue, state } }, mutate }));
    const saved = page('off'), liveQueue = page('paused');
    for (const html of [saved, liveQueue]) {
      expect(html.match(/id="workflow-workflow"/g)).toHaveLength(1);
      expect(html.match(/id="workflow-history"/g)).toHaveLength(1);
      expect(html).toContain('class="queue-summary"');
    }
    expect(saved.indexOf('id="workflow-workflow"')).toBeLessThan(saved.indexOf('class="queue-summary"'));
    expect(saved.indexOf('id="workflow-history"')).toBeGreaterThan(saved.indexOf('class="queue-summary"'));
    expect(liveQueue.indexOf('id="workflow-workflow"')).toBeGreaterThan(liveQueue.indexOf('class="queue-summary"'));
  });

  it('keeps the remaining tasks ahead of adopted cards when only five rows are shown', () => {
    const cards = Array.from({ length: 8 }, (_, position) => ({ ...snapshot.cards[0]!, id: 'item-' + position,
      title: 'Task ' + position, position }));
    const current: Workflow = { ...workflow, cardIds: cards.slice(5).map(card => card.id),
      stepCards: cards.map((card, index) => index < 5
        ? { cardId: card.id, sessionId: 'original-' + index, state: 'complete',
          ...(index === 0 ? { revisedCardAdoptedAt: at } : { adoptedAt: at }) }
        : { cardId: card.id, sessionId: null, state: 'pending' }) };
    const html = renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards, workflows: [current] }, mutate }));
    const first = html.split('class="wf-step-cards"')[1]!.split('<details>')[0]!;
    expect(first).toContain('5 von 8 Karten bearbeitet');
    expect(first).toContain('5 ins Projekt übernommen');
    expect(first).toContain('Task 5');
    expect(first).toContain('Task 6');
    expect(first).toContain('Task 7');
    expect(first.indexOf('Task 7')).toBeLessThan(first.indexOf('Task 0'));
    expect(first).toContain('Überarbeitete Karte im Projekt');
    expect(html).toContain('Weitere Karten (3)');
    expect(current.cardIds).toEqual(['item-5', 'item-6', 'item-7']);
  });

  it('distinguishes a stopped agent from a result actually adopted into this project', () => {
    const next = { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' };
    const recent: Workflow = { ...workflow, state: 'done', currentStep: 2, pauseReason: undefined, cardIds: [next.id],
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete', adoptedAt: at },
        { cardId: next.id, state: 'complete', sessionId: 'second' }] };
    const session = { id: 'second', cardId: next.id, projectId: next.projectId, agentId: 'agent', state: 'exited' as const,
      exitCode: 0, worktreePath: '/synthetic/selection', startedAt: at, endedAt: at, output: '' };
    const page = (flow: Workflow, finishedId: string) => renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards: [...snapshot.cards, next], workflows: [flow], sessions: [session],
        finishedRuns: { later: { sessionId: finishedId, at } } },
      mutate, onOpenWorktree: () => undefined, onShowProject: () => undefined }));
    const waiting = page(recent, 'second');
    expect(waiting).toContain('Prüfung offen');
    expect(waiting).toContain('2 von 2 Karten bearbeitet');
    expect(waiting).toContain('1 ins Projekt übernommen');
    expect(waiting).not.toContain('2 ins Projekt übernommen');
    expect(waiting).toContain('Prüfe die Änderungen und entscheide');
    expect(waiting).toContain('class="primary-button small wf-step-review"');
    expect(waiting).not.toContain('Alle Schritte abgeschlossen.');
    expect(waiting).not.toContain('class="wf-show-project');
    expect(page(recent, 'outdated')).not.toContain('Prüfung offen');
    const included = page({ ...recent, stepCards: recent.stepCards!.map(row => ({ ...row, adoptedAt: at })) }, 'second');
    expect(included).toContain('Alle Ergebnisse dieses Schritts sind im Projekt.');
    expect(included).toContain('2 ins Projekt übernommen');
    expect(included).toContain('Ergebnisse ansehen');
    expect(included).not.toContain('Prüfung offen');
    expect(included).not.toContain('wf-step-review');
    expect(included.indexOf('id="workflow-workflow"')).toBeLessThan(included.indexOf('class="queue-summary"'));
  });

  it('keeps the final review open for the exact pending follow-up in the same working copy', () => {
    const final = { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' };
    const done: Workflow = { ...workflow, state: 'done', currentStep: 2, pauseReason: undefined, cardIds: [final.id],
      stepCards: [{ cardId: 'card', sessionId: 'first', state: 'complete', adoptedAt: at },
        { cardId: final.id, sessionId: 'original', state: 'complete' }] };
    const original = { id: 'original', cardId: final.id, projectId: final.projectId, agentId: 'agent', state: 'exited' as const,
      exitCode: 0, worktreePath: '/synthetic/desserts', startedAt: at, endedAt: at, output: '' };
    const later = { ...original, id: 'repair', startedAt: '2026-11-24T04:02:00.000Z', endedAt: '2026-11-24T04:03:00.000Z' };
    const page = (latest = later, sessionId = later.id, endedAt = later.endedAt, flow = done) =>
      renderToStaticMarkup(createElement(WorkflowView, {
        snapshot: { ...snapshot, cards: [...snapshot.cards, final], workflows: [flow], sessions: [latest, original],
          finishedRuns: { later: { sessionId, at: endedAt } } },
        mutate, onOpenWorktree: () => undefined, onShowProject: () => undefined }));
    const waiting = page();
    expect(waiting).toContain('Prüfung offen');
    expect(waiting).toContain('1 ins Projekt übernommen');
    expect(waiting).toContain('Aktuellen Stand ansehen · Desserts');
    expect(waiting).toContain('class="primary-button small wf-step-current"');
    expect(waiting).not.toContain('wf-step-review');
    expect(waiting).not.toContain('Alle Schritte abgeschlossen.');
    expect(waiting.indexOf('id="workflow-workflow"')).toBeLessThan(waiting.indexOf('class="queue-summary"'));
    expect(page(later, original.id)).not.toContain('Prüfung offen');
    expect(page(later, later.id, at)).not.toContain('Prüfung offen');
    expect(page({ ...later, worktreePath: '/synthetic/other' })).not.toContain('Prüfung offen');
    expect(page({ ...later, exitCode: 1 })).not.toContain('Prüfung offen');
    const included = page(later, later.id, later.endedAt, { ...done, stepCards: [done.stepCards![0]!,
      { ...done.stepCards![1]!, revisedCardAdoptedAt: later.endedAt }] });
    expect(included).toContain('2 ins Projekt übernommen');
    expect(included).not.toContain('Prüfung offen');
    expect(included).not.toContain('wf-step-current');
    expect(done.stepCards![1]!.sessionId).toBe('original');
  });

  it('names the later work on the same card without offering it as the original review', () => {
    const step: Workflow = { ...workflow, cardIds: ['card', 'later'], pauseReason: 'user',
      stepCards: [{ cardId: 'card', sessionId: 'original', state: 'complete' }, { cardId: 'later', sessionId: null, state: 'pending' }] };
    const source = { id: 'original', projectId: workflow.projectId, cardId: 'card', agentId: 'agent', state: 'exited' as const,
      worktreePath: '/synthetic/names', exitCode: 0, startedAt: at, endedAt: at, output: '' };
    const updated = { ...source, id: 'updated', startedAt: '2026-11-24T04:02:00.000Z', endedAt: '2026-11-24T04:03:00.000Z' };
    const view = (latest: ProjectSnapshot['sessions'][number], flow = step) => renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards: [...snapshot.cards, { ...snapshot.cards[0]!, id: 'later', title: 'Desserts' }],
        workflows: [flow], sessions: [latest, source] },
      mutate, onOpenWorktree: () => undefined, onOpenSession: () => undefined,
    }));
    expect(view(updated)).toContain('Aktuellen Stand ansehen · Synthetic card');
    expect(view(updated)).not.toContain('wf-step-review');
    expect(view(updated)).not.toContain('Ins Projekt übernommen');
    const running = view({ ...updated, state: 'running', endedAt: null, exitCode: null });
    expect(running).toContain('Weiterer Lauf aktiv');
    expect(running).toContain('Lauf ansehen · Synthetic card');
    expect(running).not.toContain('wf-step-current');
    expect(view({ ...updated, state: 'failed', exitCode: 1 })).toContain('Weiterer Lauf fehlgeschlagen');
    expect(view({ ...updated, worktreePath: '/synthetic/other' })).not.toContain('wf-step-current');
    expect(view({ ...updated, startedAt: '2026-11-23T00:00:00.000Z' })).not.toContain('wf-step-current');
    const adopted = view(updated, { ...step, cardIds: ['later'],
      stepCards: [{ ...step.stepCards![0]!, revisedCardAdoptedAt: updated.endedAt }, step.stepCards![1]!] });
    expect(adopted).toContain('1 von 2 Karten bearbeitet');
    expect(adopted).toContain('Überarbeitete Karte im Projekt');
    expect(adopted).not.toContain('wf-step-current');
    expect(adopted).not.toContain('wf-step-review');
  });

  it('highlights a review that releases a waiting card rather than an unrelated parallel result', () => {
    const card = (id: string) => ({ ...snapshot.cards[0]!, id, title: id });
    const batch: Workflow = { ...workflow, cardIds: ['filter', 'choices', 'total', 'export'], pauseReason: 'user',
      startError: { message: 'Karte „total“: Sichere die offenen Änderungen von „choices“ und übernimm sie ins Projekt.', at },
      stepCards: [{ cardId: 'filter', sessionId: 'filter', state: 'complete' }, { cardId: 'choices', state: 'complete', sessionId: 'choices' },
        { cardId: 'total', state: 'pending', sessionId: null }, { cardId: 'export', state: 'pending', sessionId: null }] };
    const wait = (cardId: string, state: 'done' | 'open') => ({ cardId, title: cardId, state, revision: 1, source: 'manual' as const });
    const html = renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards: batch.cardIds.map(card), workflows: [batch],
        sessions: ['filter', 'choices'].map(id => ({ id, cardId: id, projectId: batch.projectId, agentId: 'agent', state: 'exited' as const,
          exitCode: 0, worktreePath: '/synthetic/' + id, startedAt: at, endedAt: at, output: '' })),
        cardWaits: { total: [wait('choices', 'done')], export: [wait('filter', 'done'), wait('total', 'open')] } },
      mutate, onOpenWorktree: () => undefined }));
    const first = html.match(/<button[^>]*class="primary-button small wf-step-review"[^>]*>/g);
    expect(first).toHaveLength(1);
    expect(first![0]).toContain('Änderungen prüfen · choices');
    expect(html).toContain('Änderungen prüfen · filter');
    expect(html).toContain('Fortsetzen');
  });

  it('explains the same pending checkout to every direct successor before the first adoption', () => {
    const ids = ['menu', 'filter', 'cart', 'total'];
    const step: Workflow = { ...workflow, cardIds: ids, pauseReason: 'user',
      startError: { message: 'Karte „filter“: Sichere die offenen Änderungen von „menu“ und übernimm sie ins Projekt.', at },
      stepCards: [{ cardId: 'menu', state: 'complete', sessionId: 'source' },
        ...ids.slice(1).map(cardId => ({ cardId, state: 'pending' as const, sessionId: null }))] };
    const wait = (cardId: string, state: 'open' | 'done') => ({ cardId, title: cardId, state, revision: 1, source: 'manual' as const });
    const project = { ...snapshot, cards: ids.map(id => ({ ...snapshot.cards[0]!, id, title: id })),
      workflows: [step], sessions: [{ id: 'source', cardId: 'menu', projectId: workflow.projectId, agentId: 'agent', state: 'exited' as const,
        exitCode: 0, worktreePath: '/synthetic/menu', startedAt: at, endedAt: at, output: '' }],
      cardWaits: { filter: [wait('menu', 'done')], cart: [wait('menu', 'done')], total: [wait('cart', 'open')] } };
    const render = (value: ProjectSnapshot) => renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: value, mutate, onOpenWorktree: () => undefined }));
    const html = render(project);
    expect(html.match(/Vorher Änderungen von „menu“ prüfen/g)).toHaveLength(2);
    expect(html).toContain('Wartet auf cart');
    expect(html.match(/class="primary-button small wf-step-review"/g)).toHaveLength(1);
    expect(render({ ...project, sessions: [{ ...project.sessions[0]!, id: 'newer' }, ...project.sessions] }))
      .not.toContain('Vorher Änderungen');
    expect(render({ ...project, workflows: [{ ...step, startError: undefined }] })).not.toContain('Vorher Änderungen');
  });

  it('separates the end of the exact process from the still pending step result', () => {
    const step: Workflow = { ...workflow, state: 'running', cardIds: ['card', 'next'],
      stepCards: [{ cardId: 'card', sessionId: 'source', state: 'running' }, { cardId: 'next', sessionId: null, state: 'pending' }] };
    const render = (id: string, state: 'running' | 'exited') => renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, cards: [...snapshot.cards, { ...snapshot.cards[0]!, id: 'next', title: 'Next' }],
        workflows: [step], sessions: [{ id, cardId: 'card', projectId: workflow.projectId, agentId: 'agent', state,
          exitCode: state === 'exited' ? 0 : null, startedAt: at, endedAt: state === 'exited' ? at : null, output: '' }] },
      mutate, onOpenSession: () => undefined }));
    expect(render('source', 'running')).not.toContain('Ergebnis wird erfasst');
    expect(render('old', 'exited')).not.toContain('Ergebnis wird erfasst');
    const html = render('source', 'exited');
    expect(html).toContain('Lauf beendet · Ergebnis wird erfasst');
    expect(html).toContain('0 von 2 Karten bearbeitet');
    expect(html).toContain('Lauf ansehen');
    expect(html).not.toContain('Änderungen prüfen');
  });

  it('marks the paused step by name and exposes an explicit resume action', () => {
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot, mutate }));
    expect(html).toContain('Executing');
    expect(html).toContain('Code Review');
    expect(html).toContain('review-model');
    expect(html).toContain('Hier pausiert');
    expect(html).toContain('Schritt erneut starten');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toMatch(/class="route-step paused" aria-current="step"/);
    const done = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, workflows: [{ ...workflow, state: 'done', currentStep: 2, pauseReason: undefined }] }, mutate }));
    expect(done).not.toContain('Hier pausiert');
    expect(done).not.toContain('aria-current="step"');
  });

  it('names the wait for a free slot instead of showing a run', () => {
    const waiting = { ...workflow, state: 'running' as const, pauseReason: undefined, slotWait: 'project' as const };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, workflows: [waiting] }, mutate }));
    expect(html).toContain('Wartet auf Platz');
    expect(html).toContain('Alle Plätze dieses Projekts sind belegt');
    expect(html).not.toContain('>Läuft<');
    expect(html).toContain('Pausieren');
  });

  it.each([
    'Das Programm für „Schreibprofil“ fehlt. Prüfe unter „Agenten“ den Programmpfad und versuche es erneut.',
    'Das Profil „Schreibprofil“ ist deaktiviert. Prüfe die Auswahl unter „Agenten“.',
    'Agent executable or supported Node shim not found: /example/unavailable',
  ])('points a program failure to Agents without showing a path or blaming Git (%s)', message => {
    const failed: Workflow = { ...workflow, pauseReason: 'user', startError: { message, at } };
    const html = renderToStaticMarkup(createElement(WorkflowView, {
      snapshot: { ...snapshot, workflows: [failed] }, mutate }));
    expect(html).toContain('unter „Agenten“');
    expect(html).not.toContain('Prüfe Git');
    expect(html).not.toContain('/example/unavailable');
    expect(html).not.toContain('Node shim');
  });

  it.each(['manual', 'review', 'user'] as const)('guides a %s pause to the unresolved conversation without blaming Git', (pauseReason) => {
    const paused = { ...workflow, pauseReason, startError: { message: 'In der Team-Absprache sind noch Fragen offen.', at } };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, workflows: [paused] }, mutate }));
    expect(html).toContain('Fragen offen');
    expect(html).toContain('Team-Memory');
    expect(html).not.toContain('Start vor dem Agentenlauf fehlgeschlagen');
    expect(html).not.toContain('Prüfe Git');
  });

  it('keeps older combined card blockers readable without obscuring the first useful step', () => {
    const message = 'Karte „Preise“: Übernimm zuerst das Ergebnis. Karte „Summe“: Die Preise fehlen noch.';
    const failed: Workflow = { ...workflow, cardIds: ['card', 'next'], pauseReason: 'user', startError: { message, at },
      stepCards: [{ cardId: 'card', sessionId: 'run', state: 'complete' }, { cardId: 'next', sessionId: null, state: 'pending' }] };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot,
      cards: [...snapshot.cards, { ...snapshot.cards[0]!, id: 'next', title: 'Preise' }], workflows: [failed] }, mutate }));
    expect(html).toContain('1 von 2 Karten bearbeitet');
    expect(html).toContain('<summary>Letzter Startversuch</summary>');
    expect(html).toContain(message);
    const article = html.slice(html.indexOf('id="workflow-workflow"')).split('</article>')[0]!;
    const buttons = article.slice(article.indexOf('class="workflow-actions"'));
    expect(buttons).toContain('Übernimm zuerst das Ergebnis.');
    expect(buttons).not.toContain('Die Preise fehlen noch.');
    expect(buttons).not.toContain('Prüfe Git');
  });

  it('keeps restart unavailable while the earlier process still holds a paused step', () => {
    const article = (flow: Workflow) => {
      const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, workflows: [flow] }, mutate }));
      return html.slice(html.indexOf('id="workflow-workflow"')).split('</article>')[0]!;
    };
    const pending = article({ ...workflow, waitingForExit: true });
    expect(pending).toContain('Der bisherige Lauf ist noch aktiv.');
    const restart = (html: string) => html.split('<button').find(part => part.split('</button>')[0]?.includes('Schritt erneut starten'));
    expect(restart(pending)?.split('>')[0]).toContain('disabled');
    const ready = article(workflow);
    expect(ready).not.toContain('Der bisherige Lauf ist noch aktiv.');
    expect(ready).toContain('Schritt erneut starten');
    expect(restart(ready)?.split('>')[0]).not.toContain('disabled');
  });

  it('shows a persisted prelaunch error on the paused workflow', () => {
    const failed = { ...workflow, pauseReason: 'user' as const, startError: { message: 'Kein Git-Repository gefunden.', at } };
    const html = renderToStaticMarkup(createElement(WorkflowView, { snapshot: { ...snapshot, workflows: [failed] }, mutate }));
    expect(html).toContain('Start vor dem Agentenlauf fehlgeschlagen: Kein Git-Repository gefunden');
    expect(html).not.toContain('gefunden..');
    expect(html).toContain('Prüfe Git und den Agenten, bevor du weitermachst.');
    expect(html).toContain('Fortsetzen');
  });
});
