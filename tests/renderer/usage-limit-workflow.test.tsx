import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { activityItems } from '../../src/renderer/activity-data';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import { cardWorkflowSignal } from '../../src/renderer/board-workflow-signals';
import { BoardWorkflowMarkers } from '../../src/renderer/components/BoardWorkflowMarkers';
import { displayActivity } from '../../src/renderer/components/activity-language';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { workflowPauseDescription } from '../../src/renderer/components/workflow-pause';
import { decisionItems } from '../../src/renderer/decision-inbox';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import type { ProjectSnapshot, Session, Workflow } from '../../src/shared/types';
import { queueLimitPause, type LimitWait } from '../../src/shared/usage-limit';
import type { WorkflowRunEvidence } from '../../src/shared/workflow-evidence';

const today = (hour: number, minute = 0) => { const date = new Date(); date.setHours(hour, minute, 0, 0); return date.toISOString(); };
const at = today(0);
const planned: LimitWait = { program: 'Codex', reachedAt: today(0, 1), resetsAt: today(23, 57), resumeAt: today(23, 58), ask: null, detail: null, waitsForSlot: false };
const weekly: LimitWait = { ...planned, resumeAt: null, ask: 'weekly' };
const workflow = (limitWait?: LimitWait): Workflow => ({ id: 'flow', projectId: 'project', name: 'Bauen und prüfen', cardIds: ['card'],
  steps: [{ id: 'build', columnId: 'build', agentId: 'agent', requireApproval: false }, { id: 'review', columnId: 'review', agentId: 'agent', requireApproval: false }],
  state: 'paused', currentStep: 0, pauseReason: 'review', createdAt: at, updatedAt: at, ...(limitWait ? { limitWait } : {}) });
const run = (limitWait?: LimitWait): Session => ({ id: 'run', projectId: 'project', cardId: 'card', agentId: 'agent', state: limitWait ? 'stopped' : 'failed', startedAt: at, endedAt: today(0, 1),
  exitCode: 1, output: '', codexThreadId: 'thread', codexEphemeral: true, ...(limitWait ? { limitWait } : {}) });
const snapshot = (limitWait?: LimitWait, queueReason: string | null = null): ProjectSnapshot => ({
  project: { id: 'project', name: 'Beispielprojekt', path: 'C:\\beispiel', createdAt: at },
  columns: ['todo', 'build', 'review'].map((id, position) => ({ id, projectId: 'project', name: id, position, autoStart: false, agentId: null, model: null, effort: null })),
  cards: [{ id: 'card', projectId: 'project', columnId: 'build', title: 'Gleisplan', description: '', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [run(limitWait)], workflows: [workflow(limitWait)], notes: [],
  queue: { projectId: 'project', state: queueReason ? 'paused' : 'off', templateWorkflowId: null, activeWorkflowId: queueReason ? 'flow' : null, pauseReason: queueReason, completedCount: 0, updatedAt: at },
});
const mutate = async <T,>(action: () => Promise<T>): Promise<T> => action();

it('says when the workflow goes on and offers to go on now instead of repeating the step', () => {
  expect(workflowPauseDescription(workflow(planned))).toMatch(/^Geht um 23:58 Uhr weiter\. Codex hat sein Nutzungslimit erreicht\./);
  expect(workflowPauseDescription(workflow(planned), 'zh-CN')).toMatch(/继续。Codex/);
  expect(workflowPauseDescription(workflow(weekly))).toMatch(/^Nutzungslimit erreicht, wartet auf dich\. Das Wochenlimit ist erreicht\./);
  const html = renderToStaticMarkup(<WorkflowView snapshot={snapshot(planned)} mutate={mutate} />);
  expect(html).toContain('Geht um 23:58 Uhr weiter');
  expect(html).toContain('Jetzt fortsetzen');
  expect(html).not.toContain('Schritt erneut starten');
  expect(renderToStaticMarkup(<WorkflowView snapshot={snapshot()} mutate={mutate} />)).toContain('Schritt erneut starten');
});

it('offers no start of the queue while its card waits, because the queue goes on together with the card', () => {
  const buttons = (limitWait?: LimitWait) => renderToStaticMarkup(<WorkflowView snapshot={snapshot(limitWait, queueLimitPause('Codex'))} mutate={mutate} />);
  expect(buttons(planned)).not.toContain('Queue fortsetzen');
  expect(buttons(planned)).toContain('Ausschalten');
  expect(buttons()).toContain('Queue fortsetzen');
});

it('says why it did not go on in every language', () => {
  for (const reason of [queueLimitPause('Codex'), 'Die aktive Karte wartet auf das Ende des Nutzungslimits. Setze zuerst diese Karte fort.',
    'Codex hat sein Nutzungslimit erreicht. Die Zusage, den Agenten zur Endzeit zu stoppen, endet mit dieser Pause. Starte die Warteschlange deshalb selbst neu.',
    'Codex hat sein Nutzungslimit erreicht. Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.',
    'Die Karte arbeitet weiter, die Warteschlange nicht: Der Ablauf wurde inzwischen geändert.', 'Der Ablauf wurde inzwischen geändert.', 'Der Arbeitsordner der Karte hat sich geändert.',
    'Die Warteschlange dieser Karte wurde inzwischen angehalten oder ausgeschaltet.', 'Eine andere Karte dieses Schritts braucht zuerst deine Entscheidung.'])
    expect(new Set(LANGUAGE_OPTIONS.map(({ value }) => shownFailure(value, reason))).size, reason).toBe(LANGUAGE_OPTIONS.length);
  expect(shownFailure('en', 'Die Karte arbeitet weiter, die Warteschlange nicht: Der Ablauf wurde inzwischen geändert.'))
    .toBe('The card goes on, but the queue does not: The workflow was changed meanwhile.');
});

it('lists the workflow as waiting and not as needing a review', () => {
  const [item] = activityItems(snapshot(planned), Date.parse(today(1)), 'workflow');
  expect(item).toMatchObject({ status: 'paused', statusLabel: 'Wartet', detail: 'Nutzungslimit erreicht' });
  expect(displayActivity(item!, 'en')).toMatchObject({ statusLabel: 'Waiting', detail: 'Usage limit reached' });
  expect(activityItems(snapshot(), Date.parse(today(1)), 'workflow')[0]).toMatchObject({ status: 'attention', statusLabel: 'Prüfung nötig' });
});

it('asks only about the card, not also about its workflow and its queue', () => {
  expect(decisionItems(snapshot(planned, queueLimitPause('Codex')))).toEqual([]);
  expect(decisionItems(snapshot(weekly, queueLimitPause('Codex'))).map(item => item.id)).toEqual(['card:card:run']);
  expect(decisionItems(snapshot(planned, 'Vom Nutzer pausiert.')).map(item => item.id)).toEqual(['queue']);
  expect(decisionItems(snapshot(undefined, queueLimitPause('Codex'))).map(item => item.id)).toEqual(['queue', 'workflow:flow']);
});

it('marks the step on the tile without calling for a review', () => {
  const evidence: WorkflowRunEvidence = { projectId: 'project', workflowId: 'flow', moreAvailable: false,
    rows: [{ stepIndex: 0, cardId: 'card', cardTitle: 'Gleisplan', state: 'needs_review', session: null, missingSession: false }] };
  const signal = cardWorkflowSignal('card', [workflow(planned)], { flow: evidence })!;
  expect(signal.states).toEqual(['limit', 'not-recorded']);
  expect(signal.summary).toContain('Schritt 1 Nutzungslimit erreicht');
  const html = renderToStaticMarkup(<BoardWorkflowMarkers cardId="card" signal={signal} />);
  expect(html).not.toContain('Review nötig');
  expect(html.match(/is-current/g)).toHaveLength(1);
  expect(cardWorkflowSignal('card', [workflow()], { flow: evidence })!.states[0]).toBe('needs_review');
});

it('reports the run as an open point only while it needs a decision', () => {
  expect(agentRunReports(snapshot(planned), 'de')[0]).toMatchObject({ state: 'stopped', label: 'Nutzungslimit erreicht' });
  expect(agentRunReports(snapshot(weekly), 'de')[0]).toMatchObject({ state: 'attention', label: 'Nutzungslimit erreicht' });
  expect(agentRunReports(snapshot(), 'de')[0]).toMatchObject({ state: 'attention', label: 'Lauf fehlgeschlagen' });
});

it('asks once when the queue could not wait for the limit', () => {
  const reason = 'Codex hat sein Nutzungslimit erreicht. Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.';
  const blocked: LimitWait = { ...planned, resumeAt: null, ask: 'blocked', detail: 'Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.' };
  const items = decisionItems(snapshot(blocked, reason), 'de');
  expect(items.map(item => item.kind)).toEqual(['card']);
  expect(items[0]!.nextAction).toMatch(/^Branchloom macht hier nicht von selbst weiter\. Die Endzeit der Warteschlange liegt vor dem Ende des Limits\./);
  expect(decisionItems(snapshot(undefined, reason), 'de').map(item => item.kind)).toContain('queue');
});
