import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DecisionInbox, ReviewInboxList } from '../../src/renderer/components/DecisionInbox';
import { decisionItems, filterDecisionItems } from '../../src/renderer/decision-inbox';
import { decisionNavigationStatus } from '../../src/renderer/decision-navigation';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

const date = '2026-01-01T10:00:00.000Z';
const approval: Workflow = {
  id: 'approval', projectId: 'project', name: 'Freigabe prüfen', cardIds: ['card'],
  steps: [{ id: 'step', columnId: 'planning', agentId: 'agent', requireApproval: true }],
  state: 'paused', pauseReason: 'approval', currentStep: 0, createdAt: date, updatedAt: date,
};
const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetisches Projekt', path: 'C:\\synthetic', createdAt: date },
  columns: [{ id: 'planning', projectId: 'project', name: 'Planning', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'project', columnId: 'planning', title: 'Karte prüfen', description: '', priority: 'none', labels: [], position: 0, createdAt: date, updatedAt: date, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Synthetischer Agent', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [approval], notes: [],
  queue: { projectId: 'project', state: 'paused', templateWorkflowId: approval.id, activeWorkflowId: approval.id, pauseReason: 'Workflow wartet auf Freigabe.', completedCount: 0, updatedAt: date },
};

describe('decision inbox', () => {
  it('shows the next check in place of a superseded adoption request without hiding current failures', () => {
    const adoptedAt = '2026-01-01T10:01:00.000Z';
    const startError = { at: date, message: 'Karte „Salat“: Übernimm zuerst die Einkaufsliste.' };
    const flow: Workflow = { ...approval, pauseReason: 'user', startError, stepCards: [
      { cardId: 'list', sessionId: 'first', state: 'complete', adoptedAt },
      { cardId: 'card', sessionId: null, state: 'pending', solePrerequisiteId: 'list' },
    ] };
    const project = (workflow: Workflow) => ({ ...snapshot, workflows: [workflow],
      queue: { ...snapshot.queue, state: 'off' as const, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null } });
    const row = (workflow: Workflow) => decisionItems(project(workflow)).find(item => item.kind === 'workflow')!;
    expect(row(flow)).toMatchObject({ reason: '', nextAction: expect.stringContaining('Beim Fortsetzen prüft Branchloom') });
    const html = renderToStaticMarkup(createElement(DecisionInbox, {
      snapshot: project(flow), onOpenWorkflow: () => undefined, onOpenQueue: () => undefined, mutate: vi.fn(),
    }));
    expect(html.match(/Beim Fortsetzen prüft Branchloom/g)).toHaveLength(1);
    expect(html).not.toContain('Einkaufsliste');
    expect(decisionItems(project(flow), 'en')[0]!.nextAction).toContain('Resuming rechecks');
    expect(row({ ...flow, stepCards: [flow.stepCards![0]!,
      { cardId: 'card', sessionId: null, state: 'pending' }] }).reason).toContain('Einkaufsliste');
    expect(row({ ...flow, startError: { ...startError, at: adoptedAt } }).reason).toContain('Einkaufsliste');
    expect(row({ ...flow, startError: { at: date, message: 'Kein Git-Repository gefunden.' } }).reason).toContain('Git');
    expect(row({ ...flow, pauseReason: 'review' }).reason).toContain('Einkaufsliste');
    expect(row({ ...flow, waitingForExit: true }).nextAction).not.toContain('Beim Fortsetzen');
  });

  it('offers a voluntary all-project scope while keeping the current project selected by default', () => {
    const html = renderToStaticMarkup(createElement(DecisionInbox, {
      snapshot, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined,
      onOpenGlobalItem: () => undefined,
    }));
    expect(html).toContain('aria-label="Projektumfang"');
    expect(html).toContain('aria-pressed="true">Dieses Projekt');
    expect(html).toContain('aria-pressed="false">Alle Projekte');
    expect(html).toContain('Freigabe prüfen');
    expect(html).not.toContain('Entscheidungen aller Projekte');
  });
  it('lists a card that waits for the approval of its start or of going on', () => {
    const items = decisionItems({ ...snapshot, workflows: [], queue: { ...snapshot.queue, state: 'off' }, phaseWaits: {
      card: { kind: 'leave', columnId: 'planning', since: date, sessionId: 'run' } } });
    expect(items).toMatchObject([{ id: 'card:card', kind: 'card', category: 'approval', title: 'Karte prüfen', context: 'Planning', cardId: 'card', updatedAt: date }]);
    expect(items[0]!.nextAction).toContain('Weitergehen');
    expect(decisionItems({ ...snapshot, workflows: [], queue: { ...snapshot.queue, state: 'off' }, phaseWaits: {
      card: { kind: 'start', columnId: 'planning', since: date, entry: 'e', agentId: 'agent' } } })[0]).toMatchObject({ context: 'Planning · Synthetischer Agent', nextAction: expect.stringContaining('Start') });
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: { ...snapshot, workflows: [], queue: { ...snapshot.queue, state: 'off' }, phaseWaits: {
      card: { kind: 'leave', columnId: 'planning', since: date, sessionId: 'run' } } }, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined } as never));
    expect(html).toContain('Freigabe an der Karte');
    expect(html).toContain('Karte öffnen');
  });
  it('lists new cards of the manager and what it still misses, each once', () => {
    const quiet = { ...snapshot, queue: { ...snapshot.queue, state: 'off' as const } };
    const made = decisionItems({ ...quiet, workflows: [], managerCards: { card: { because: 'Kasse', at: date, held: true } } });
    expect(made).toEqual([expect.objectContaining({ kind: 'managerCard', category: 'approval', title: 'Karte prüfen', cardId: 'card', context: 'Vom Manager angelegt, aufgefallen bei „Kasse“.', updatedAt: date })]);
    expect(decisionItems({ ...quiet, workflows: [], managerCards: { card: { because: null, at: date, held: false } } })).toEqual([]);
    // The queue also asks to look at this card. What is missing says more.
    const done: Workflow = { ...approval, id: 'done', pauseReason: 'manual', currentStep: 1, steps: [approval.steps[0]!, { id: 'last', columnId: 'planning', agentId: null }] };
    expect(decisionItems({ ...quiet, workflows: [done] })).toMatchObject([{ kind: 'look' }]);
    const missing = { ...quiet, workflows: [done], managerGaps: { card: { reason: 'Der Knopf fehlt.', at: date } } };
    expect(decisionItems(missing)).toEqual([expect.objectContaining({ kind: 'managerCard', category: 'review', nextAction: 'Der Manager vermisst noch etwas. Der Knopf fehlt.' })]);
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: missing, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined } as never));
    expect(html).toContain('Vom Manager');
    expect(html).toContain('Karte öffnen');
  });
  it('lists a run at its usage limit only while it needs a decision', () => {
    const at = (ask: 'weekly' | null) => decisionItems({ ...snapshot, workflows: [], queue: { ...snapshot.queue, state: 'off' }, sessions: [{ id: 'run', projectId: 'project', cardId: 'card', agentId: 'agent',
      state: 'stopped', startedAt: date, endedAt: date, exitCode: null, output: '', limitWait: { program: 'Codex', reachedAt: date, resetsAt: null, resumeAt: ask ? null : date, ask, detail: null, waitsForSlot: false } }] });
    expect(at(null)).toEqual([]);
    expect(at('weekly')).toEqual([expect.objectContaining({ id: 'card:card:run', kind: 'card', category: 'approval', title: 'Karte prüfen', cardId: 'card', updatedAt: date,
      context: 'Nutzungslimit erreicht · Synthetischer Agent', nextAction: 'Das Wochenlimit ist erreicht. Branchloom macht erst weiter, wenn du zustimmst.' })]);
  });
  it('shows only persisted paused states and excludes skipped workflows', () => {
    const items = decisionItems({
      ...snapshot,
      workflows: [
        approval,
        { ...approval, id: 'manual', name: 'Handarbeit', pauseReason: 'manual' },
        { ...approval, id: 'review', name: 'Prüfen', pauseReason: 'review' },
        { ...approval, id: 'skipped', queueSkip: { reason: 'bewusst übersprungen', at: date } },
        { ...approval, id: 'running', state: 'running' },
        { ...approval, id: 'done', state: 'done' },
        { ...approval, id: 'draft', state: 'draft' },
      ],
    });
    expect(items.map((item) => item.id)).toEqual(['queue', 'workflow:approval', 'workflow:manual', 'workflow:review']);
    expect(items.find((item) => item.id === 'workflow:approval')).toMatchObject({ title: 'Schrittfreigabe: Freigabe prüfen', category: 'approval', context: 'Schritt 1 von 1 · Planning · Synthetischer Agent · Karten: Karte prüfen', updatedAt: date });
    expect(items.find((item) => item.id === 'workflow:review')?.reason).toContain('externe Aktionen wiederholen');
    expect(items.find((item) => item.id === 'workflow:review')?.nextAction).toContain('Agentenergebnis');
    expect(items[0]).toMatchObject({ reason: 'Workflow wartet auf Freigabe.', context: 'Aktiver Ablauf: Freigabe prüfen' });
    expect(items[0].nextAction).toContain('Sieh dir zuerst den angehaltenen Ablauf an');
  });

  it('names finished cards by their title and shows them as one short list', () => {
    const steps = [approval.steps[0]!, { ...approval.steps[0]!, id: 'look', agentId: null, requireApproval: false }];
    const done = (id: string) => ({ ...approval, id, name: `Automatik: ${id}`, steps, currentStep: 1, pauseReason: 'manual' as const });
    const quiet = { ...snapshot, queue: { ...snapshot.queue, state: 'off' as const } };
    expect(decisionItems({ ...quiet, workflows: [done('a')] })).toEqual([expect.objectContaining({ id: 'look:a', kind: 'look', category: 'review', title: 'Karte prüfen', cardId: 'card', context: 'Planning' })]);
    // Nobody has worked on it yet, so nothing is finished.
    expect(decisionItems({ ...quiet, workflows: [{ ...done('a'), currentStep: 0, steps: [steps[1]!] }] })[0]).toMatchObject({ kind: 'workflow', category: 'manual' });
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: { ...quiet, workflows: 'abcdefg'.split('').map(done) }, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined } as never));
    expect(html).toContain('Fertig, wartet auf dich <span>7</span>');
    expect(html.match(/<li /g)).toHaveLength(5);
    expect(html).toContain('2 weitere zeigen');
    expect(html).not.toContain('decision-list');
  });

  it('lists an own finished run beside the finished cards of the queue, the newest first, and counts it', () => {
    const steps = [approval.steps[0]!, { ...approval.steps[0]!, id: 'look', agentId: null, requireApproval: false }];
    const done = { ...approval, id: 'route', steps, currentStep: 1, pauseReason: 'manual' as const };
    const own = { ...snapshot, queue: { ...snapshot.queue, state: 'off' as const }, workflows: [done], cards: [...snapshot.cards, { ...snapshot.cards[0]!, id: 'gate', title: 'Tor bauen' }],
      finishedRuns: { gate: { sessionId: 'run', at: '2026-01-01T11:00:00.000Z' }, gone: { sessionId: 'old', at: date } } };
    expect(decisionItems(own)).toEqual([
      expect.objectContaining({ id: 'look:run', kind: 'look', category: 'review', title: 'Tor bauen', cardId: 'gate', sessionId: 'run', workflowId: null, context: 'Planning', updatedAt: '2026-01-01T11:00:00.000Z' }),
      expect.objectContaining({ id: 'look:route', title: 'Karte prüfen' })]);
    expect(decisionNavigationStatus(own, 'project', { projectId: 'project', reviewCount: 0, questionCount: 0, hasMore: false })?.count).toBe(2);
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: own, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined } as never));
    expect(html).toContain('Fertig, wartet auf dich <span>2</span>');
    expect(html.indexOf('Tor bauen')).toBeLessThan(html.indexOf('Karte prüfen'));
  });

  it('filters by saved reason and searchable card context without changing decisions', () => {
    const items = decisionItems({ ...snapshot, workflows: [approval, { ...approval, id: 'review', pauseReason: 'review', name: 'Anderer Ablauf' }] });
    expect(filterDecisionItems(items, 'approval', '').map((item) => item.id)).toEqual(['workflow:approval']);
    expect(filterDecisionItems(items, 'all', 'KARTE PRÜFEN').map((item) => item.id)).toEqual(['workflow:approval', 'workflow:review']);
    expect(filterDecisionItems(items, 'manual', 'Karte')).toEqual([]);
    expect(filterDecisionItems(items, 'all', '   ')).toEqual(items);
  });

  it('reports missing saved agent honestly rather than inventing one', () => {
    const items = decisionItems({ ...snapshot, agents: [], queue: { ...snapshot.queue, state: 'off' } });
    expect(items[0].context).toContain('Agent nicht mehr vorhanden');
  });

  it('distinguishes breakpoints, design requirements and recorded failures without inferring approval', () => {
    const source: ProjectSnapshot = { ...snapshot, queue: { ...snapshot.queue, state: 'off' },
      workflows: [
        { ...approval, id: 'design', pauseReason: 'wireframe' },
        { ...approval, id: 'break', pauseReason: 'haltpoint' },
        { ...approval, id: 'failure', pauseReason: 'review', startError: { message: 'Test <script> $&', at: date } },
      ] };
    const items = decisionItems(source, 'en');
    expect(filterDecisionItems(items, 'paused', 'wireframe').map(item => item.workflowId)).toEqual(['design']);
    expect(filterDecisionItems(items, 'paused', 'breakpoint').map(item => item.workflowId)).toEqual(['break']);
    expect(filterDecisionItems(items, 'review', '<script>')[0]?.reason).toContain('external actions');
    expect(filterDecisionItems(items, 'approval', '')).toEqual([]);
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: source, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined }));
    expect(html).toContain('Test &lt;script&gt; $&amp;');
    expect(html).not.toContain('Schritt freigeben');
  });

  it('shows one page-level search and reason filter when the inbox grows', () => {
    const workflows = Array.from({ length: 5 }, (_, index) => ({ ...approval, id: `pause-${index}`, name: `Prüfung ${index}` }));
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: { ...snapshot, workflows, queue: { ...snapshot.queue, state: 'off' } }, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined }));
    expect(html.match(/Entscheidung suchen/g)).toHaveLength(1);
    expect(html).toContain('aria-pressed="false"><bdi>Prüfung</bdi>');
    expect(html).toContain('Prüfung 4');
  });

  it('has an honest empty state for an active queue and finished work', () => {
    const quiet = { ...snapshot, queue: { ...snapshot.queue, state: 'running' as const }, workflows: [{ ...approval, state: 'done' as const }] };
    expect(decisionItems(quiet)).toEqual([]);
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: quiet, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined }));
    expect(html).toContain('Entscheidungen werden geladen');
    expect(html).not.toContain('Nichts zu entscheiden');
    expect(html).not.toContain('Freigabe prüfen');
  });

  it('renders real queue reasons as escaped text and offers navigation without executing actions', () => {
    const reason = '<script>unsafe</script>';
    const html = renderToStaticMarkup(createElement(DecisionInbox, { snapshot: { ...snapshot, queue: { ...snapshot.queue, pauseReason: reason } }, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined }));
    expect(html).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Zum Board');
    expect(html).toContain('Zum Workflow');
    expect(html).toContain('Aktiven Workflow öffnen');
    expect(html).toContain('Sieh dir zuerst den angehaltenen Ablauf an.');
    expect(html).toContain('Aktualisiert');
    expect(html).not.toContain('Schritt freigeben');
    expect(html).not.toContain('Queue fortsetzen');
  });

  it('renders saved review sources as escaped text with navigation and acknowledgement, without approval controls', () => {
    const html = renderToStaticMarkup(createElement(ReviewInboxList, {
      items: [
        { id: 'plan-comment', kind: 'plan', projectId: 'project', sourceId: 'plan', sourceTitle: 'Plan <script>', location: 'Planzeile 1', body: 'Prüfe <img>', createdAt: date },
        { id: 'diff-comment', kind: 'diff', projectId: 'project', sourceId: 'card', sourceTitle: 'Karte prüfen', location: 'Diff src/test.ts:7', body: 'Fehlerfall prüfen', createdAt: date },
      ], hasMore: true, busy: null, loadingMore: false,
      onOpenPlan: () => undefined, onOpenDiffComment: () => undefined, onOpenQaReport: () => undefined, onOpenCard: () => undefined, onAcknowledge: () => undefined, onLoadMore: () => undefined,
    }));
    expect(html).toContain('Plan öffnen');
    expect(html).toContain('Kommentar öffnen');
    expect(html).toContain('Als geprüft markieren');
    expect(html).toContain('Ältere Einträge laden');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('Schritt freigeben');
  });

  it('shows a failed Browser-QA report as a source-linked review without an approval action', () => {
    const html = renderToStaticMarkup(createElement(ReviewInboxList, {
      items: [{ id: 'qa-report', kind: 'qa', projectId: 'project', sourceId: 'card', sourceTitle: 'Karte',
        location: 'Route: http://127.0.0.1:5173/path', body: 'Fehler gefunden: 1. Synthetic <console>', createdAt: date, qaStatus: 'failed' }],
      hasMore: false, busy: null, loadingMore: false,
      onOpenPlan: () => undefined, onOpenDiffComment: () => undefined, onOpenQaReport: () => undefined, onOpenCard: () => undefined,
      onAcknowledge: () => undefined, onLoadMore: () => undefined,
    }));
    expect(html).toContain('Browser-QA · Fehler');
    expect(html).toContain('Bericht öffnen');
    expect(html).toContain('Route: http://127.0.0.1:5173/path');
    expect(html).toContain('Synthetic &lt;console&gt;');
    expect(html).not.toContain('<console>');
    expect(html).not.toContain('Schritt freigeben');
  });

  it('labels guest feedback and escapes untrusted text without offering workflow approval', () => {
    const html = renderToStaticMarkup(createElement(ReviewInboxList, {
      items: [{ id: 'guest-comment', kind: 'guest', projectId: 'project', sourceId: 'card', sourceTitle: 'Settings page',
        location: 'Gastfeedback von <script>', body: 'Check <img> state', createdAt: date }],
      hasMore: false, busy: null, loadingMore: false,
      onOpenPlan: () => undefined, onOpenDiffComment: () => undefined, onOpenQaReport: () => undefined, onOpenCard: () => undefined,
      onAcknowledge: () => undefined, onLoadMore: () => undefined,
    }));
    expect(html).toContain('Gastfeedback');
    expect(html).toContain('Karte öffnen');
    expect(html).toContain('Als gelesen markieren');
    expect(html).toContain('Check &lt;img&gt; state');
    expect(html).not.toContain('<img>');
    expect(html).not.toContain('Schritt freigeben');
  });

  it('shows a persisted interruption with inspect and explicit review actions', () => {
    const interrupted = {
      sessionId: 'interrupted', projectId: snapshot.project.id, cardId: 'card',
      cardTitle: 'Karte prüfen', agentName: 'Synthetischer Agent', interruptedAt: date,
      worktreePath: 'C:\\synthetic\\worktree',
    };
    const source = { ...snapshot, workflows: [], queue: { ...snapshot.queue, state: 'off' as const }, interruptedSessions: [interrupted] };
    const items = decisionItems(source);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'session:interrupted', kind: 'session', category: 'review', sessionId: 'interrupted', cardId: 'card' });
    expect(items[0].reason).toContain('nicht automatisch wiederholt');
    expect(filterDecisionItems(items, 'review', 'Karte prüfen')).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(DecisionInbox, {
      snapshot: source, onOpenWorkflow: () => undefined, onOpenQueue: () => undefined,
      onOpenSession: () => undefined, onOpenCard: () => undefined, onAcknowledgeSession: () => undefined,
    }));
    expect(html).toContain('Verlauf prüfen');
    expect(html).toContain('Karte öffnen');
    expect(html).toContain('Prüfung abgeschlossen');
    expect(html).not.toContain('Queue fortsetzen');
  });
});
