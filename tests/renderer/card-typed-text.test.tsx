// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({ SessionTerminal: () => null }));
import { CardPanel } from '../../src/renderer/components/CardPanel';
import type { AgentSession, Card, ProjectSnapshot } from '../../src/shared/types';

const at = '2026-01-02T10:00:00Z', DISCARD = 'Ungespeicherte Änderungen an dieser Karte verwerfen?';
const card: Card = { id: 'card', projectId: 'p', columnId: 'todo', title: 'Brücke bauen', description: 'Aus Holz', labels: [], priority: 'none', position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const run = { id: 'run', projectId: 'p', cardId: 'card', agentId: 'first', state: 'exited', startedAt: at, endedAt: at, cwd: 'fixture', baseRef: null, prompt: '', exitCode: 0, output: '' } as unknown as AgentSession;
const snapshot = {
  project: { id: 'p', name: 'Sample', path: 'fixture', createdAt: at }, workflows: [], notes: [], sessions: [run],
  columns: [{ id: 'todo', projectId: 'p', name: 'Planning', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card, { ...card, id: 'earlier', title: 'Ufer planen' }],
  agents: ['first', 'second'].map(id => ({ id, kind: 'custom', name: id, command: 'sample', args: [], model: null, enabled: true, role: 'review' })),
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const gate = { cardId: 'card', canStart: true, dependencies: [] as object[], blockers: [], running: [], runningCount: 0, capacity: 4 };
const team = { teamProjectLink: async () => ({ workspaceId: 'team' }), hostedCardAssigneeOptions: async () => ({ revision: 4, assigneeMemberId: null, members: [] }) };

let host: HTMLElement, root: Root, studio: Record<string, unknown>;
let mayLeave: ((next?: string) => boolean) | undefined;
const onClose = vi.fn(), onOpenCard = vi.fn((id: string) => { mayLeave?.(id); }), ask = vi.fn((_question?: string) => false);
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', ask);
  for (const call of [onClose, onOpenCard, ask]) call.mockClear();
  const empty = async () => [], loading = () => new Promise<never>(() => {});
  studio = { cardRunGate: async () => gate, teamBoardCardComments: empty, bugScenarios: empty, listReviewComments: empty, cardQaReports: empty, cardCriteria: empty, cardContextReferences: empty,
    teamProjectLink: async () => null, hostedTeamMemberRunForCard: async () => null, cardPullRequest: async () => null, cardSplitLinks: async () => ({ parent: null, children: [] }) };
  vi.stubGlobal('studio', new Proxy(studio, { get: (known, key: string) => known[key] ?? (key.startsWith('on') ? () => () => {} : loading) }));
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const missing = (what: string): never => { throw Error(`Not here: ${what}`); };
const show = (shown = card) => act(async () => root.render(<CardPanel card={shown} snapshot={snapshot} mutate={async action => action().catch(() => null)} onClose={onClose} onOpenCard={onOpenCard}
  registerRevisionGuard={guard => { mayLeave = guard; return () => { mayLeave = undefined; }; }} />));
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector) ?? missing(selector);
const press = (name: string, within?: string) => act(async () => {
  ([...(within ? find(within) : host).querySelectorAll('button')].find(item => item.textContent?.trim() === name) ?? missing(name)).click();
});
const type = (selector: string, value: string) => act(async () => {
  const field = find<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const unfold = (selector: string) => act(async () => { Object.assign(find<HTMLDetailsElement>(selector), { open: true }).dispatchEvent(new Event('toggle')); });
const send = (selector: string) => act(async () => { find<HTMLFormElement>(selector).requestSubmit(); });
const close = () => act(async () => { find('.drawer-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });

const passages = [{ id: 'last', title: 'Letzter Kartenlauf', source: 'Lesende lokale Git-Abfrage', sourceAt: at, text: 'Zwei Pfeiler', selected: true, truncated: false, redacted: false, fingerprint: 'f' }];
const criterion = { id: 'c', cardId: 'card', text: 'Hält', evidence: [] };
const handoff = { sessionId: 'run', projectId: 'p', cardId: 'card', agentName: 'first', startedAt: at, endedAt: at, state: 'exited', finished: true, notes: { new: 'Zwei Pfeiler', use: '', checked: '', open: '' }, editedAt: null, git: null };
const memberRun = { id: 'member-run', projectId: 'p', cardId: 'card', state: 'running', createdAt: at, updatedAt: at, expiresAt: at, cardTitle: card.title, changedPaths: [] };
const conflict = { id: '1', base: 'a', manual: 'b', agent: 'c', choice: null, customText: null, chosenAt: null };
const report = { id: 'report', cardId: 'card', projectId: 'p', requestedUrl: 'http://127.0.0.1:3000/', finalUrl: null, startedAt: at, endedAt: at, status: 'failed', note: '', diagnostics: [], pageCheck: 'not-run', pageObservations: [], screenshotAvailable: false, viewport: 'desktop' };
const revision = { id: 'r', cardId: 'card', path: 'form.txt', baseHead: 'a'.repeat(40), capturedAt: at, appliedAt: null };

/** What the app answers, how the field opens, the field itself, and how its text is kept or dropped on purpose. */
const fields: Record<string, { answers?: () => object; open?: () => Promise<void>; field: string; finish: () => Promise<void> }> = {
  'subtask': { open: () => press('Teilkarten planen'), field: '.card-split-drafts textarea', finish: () => press('Abbrechen', '.card-split') },
  'new point': { answers: () => ({ createCardCriterion: async () => [criterion] }), field: '.card-acceptance-create input', finish: () => send('.card-acceptance-create') },
  'changed point': { answers: () => ({ cardCriteria: async () => [criterion], updateCardCriterion: async ({ text }: { text: string }) => [{ ...criterion, text }] }),
    field: '.card-acceptance-edit input', finish: () => send('.card-acceptance-edit form') },
  'proof of a point': { answers: () => ({ cardCriteria: async () => [criterion], cardQaReports: async () => [report], linkCardCriterionEvidence: async () => [criterion] }), open: () => unfold('.card-acceptance-edit'),
    field: '.card-acceptance-edit form + form input', finish: async () => { await type('.card-acceptance-edit select', 'qa:report'); await send('.card-acceptance-edit form + form'); } },
  'suggested point': { answers: () => { let proposals = [{ cardId: 'card', title: card.title, points: ['Hält.'], missing: '', outdated: false, createdAt: at }];
    return { criteriaOverview: async () => ({ open: [{ id: 'card', title: card.title }], proposals, asking: false }), dismissCriteria: async () => { proposals = []; } }; },
    field: '.criteria-proposals textarea', finish: () => press('Verwerfen', '.criteria-proposals') },
  'answer of my own': { answers: () => { const question: { id: string; text: string; options: string[]; answer?: string } = { id: 'q', text: 'Wo steht sie?', options: ['Links', 'Rechts'] };
    return { cardQuestions: async (call: { action: string; answer?: string }) => { if (call.action === 'answer') question.answer = call.answer; return { cardId: 'card', questions: [{ ...question }], unsure: false }; } }; },
    open: () => press('Etwas anderes …'), field: '.card-question-own input', finish: () => press('Antworten', '.card-question-own') },
  'rule': { answers: () => ({ ruleSuggestions: async () => [{ id: 'r', projectId: 'p', body: 'Holz ist dunkel.', words: 'zu hell', source: 'message', cardId: 'card', cardTitle: card.title, createdAt: at }] }),
    open: () => press('Ändern', '.rule-suggestions'), field: '.rule-suggestions textarea', finish: () => press('Abbrechen', '.rule-suggestions') },
  'fix card': { answers: () => ({ cardQaReports: async () => [report], snapshot: async () => snapshot, previewQaFixCard: async () => ({ reportId: 'report', sourceCardId: 'card', token: 't', title: 'Seite reparieren', description: 'Lädt nicht' }) }),
    open: async () => { await unfold('.card-qa-report'); await press('Fixkarte vorbereiten'); }, field: '.card-qa-fix-card textarea', finish: () => press('Entwurf schließen') },
  'passage for another agent': { answers: () => ({ agentHandoffReceipt: async () => null, previewAgentHandoff: async (request: object) => ({ ...request, passages }) }),
    open: async () => { await type('.card-agent-choice-fields select', 'second'); await press('Kontextpaket vorbereiten'); }, field: '.agent-handoff textarea', finish: () => press('Kontextpaket vorbereiten') },
  'reason for a decision': { answers: () => { let waiting = [{ id: 'plan', cardId: 'card', projectId: 'p', authorName: 'Mika', status: 'pending', createdAt: at, baseRevision: 4, planningArea: null, nextStep: 'Pfeiler setzen', rationale: 'Das Ufer ist fest.' }];
    return { ...team, teamWorkspace: async () => ({ member: { workspaceId: 'team', role: 'owner', revokedAt: null }, projects: [{ id: 'p', canAcceptPlan: true, canManageTask: true }] }),
      teamBoard: async () => ({ cards: [{ id: 'card', revision: 4, planningArea: null, nextStep: null }] }), teamCardPlanningRequests: async () => waiting, decideTeamCardPlanning: async () => { waiting = []; } }; },
    open: () => unfold('.card-team-draft'), field: '.team-planning-request input', finish: () => press('Ablehnen', '.team-planning-request') },
  'next step': { field: '.card-planning-editor label + label input', finish: () => press('Verwerfen', '.card-planning-editor') },
  'context': { answers: () => ({ addCardContextReference: async () => [], whiteboard: async () => ({ nodes: [{ id: 'n', title: 'Plan', reference: { kind: 'file', path: 'plan.md' } }] }),
    cardContextCandidateFromWhiteboardNode: async () => ({ kind: 'file', target: 'plan.md' }) }), open: async () => { await unfold('.card-context-whiteboard'); await press('Vorbereiten'); },
    field: '.card-context-form input', finish: () => send('.card-context-form') },
  'handoff note': { answers: () => ({ runHandoffs: async () => [handoff] }), open: () => press('Ändern', '.run-handoff'), field: '.run-handoff textarea', finish: () => press('Abbrechen', '.run-handoff') },
  'error report': { answers: () => ({ previewOutputErrors: async () => ({ candidates: [{ id: 'e', line: 3, message: 'Error: x' }], sourceLabel: 'Terminal', endedAt: at }), createOutputErrorCard: async () => ({ ...card, id: 'error' }) }),
    field: '.output-errors textarea', finish: () => send('.output-errors form') },
  'pull request text': { answers: () => ({ previewPrDraft: async () => ({ cardId: 'card', text: '# Brücke', sourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40), reportCount: 0 }) }),
    open: async () => { await press('Änderungen'); await press('Entwurf erstellen'); }, field: 'section[aria-label="PR-Entwurf"] textarea', finish: () => press('Markdown kopieren') },
  'reason for a start': { answers: () => ({ cardRunGate: async () => ({ ...gate, dependencies: [{ prerequisiteCardId: 'earlier', prerequisiteTitle: 'Ufer planen', status: 'blocked', source: 'manual', approvalNote: null, reports: [{ id: 'report', endedAt: at }] }] }), approveCardDependency: async () => gate }),
    field: 'section[aria-label="Parallele Kartenläufe"] textarea', finish: async () => { await type('section[aria-label="Parallele Kartenläufe"] form select', 'report'); await send('section[aria-label="Parallele Kartenläufe"] form'); } },
  'checked stop': { answers: () => ({ hostedTeamMemberRunForCard: async () => memberRun, hostedTeamMemberRunCollisions: async () => null, resolveHostedTeamMemberRun: async () => ({ ...memberRun, state: 'failed' }) }),
    field: '.card-run textarea', finish: async () => { await act(async () => find('.card-run input[type="checkbox"]').click()); await press('Karte nach Prüfung freigeben'); } },
  'own version': { answers: () => ({ manualRevisionFiles: async () => ['form.txt'], manualRevisions: async () => [revision],
    previewManualRevision: async () => ({ revision, sourceHead: 'b'.repeat(40), hasConflicts: true, conflicts: [conflict], base: 'a', manual: 'b', combined: 'c', resolvedCombined: null, staleReason: null, previewToken: 't', resolutionToken: 'r' }) }),
    open: async () => { await press('Änderungen'); await press('Öffnen', '.manual-revision'); await press('Dreifachvergleich öffnen'); await press('Eigene Fassung schreiben'); }, field: '.manual-revision-editor textarea', finish: () => press('Abbrechen', '.manual-revision-editor') },
  'team title': { answers: () => team, open: () => press('Bearbeiten'), field: '.team-card-title-control input', finish: () => press('Abbrechen', '.card-content-editor') },
};

it.each(Object.entries(fields))('asks before a typed %s is lost with the card, and only then', async (_name, { answers, open, field, finish }) => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } });
  Object.assign(studio, answers?.());
  await show();
  await open?.();
  await close();
  expect([onClose.mock.calls.length, ask.mock.calls.length]).toEqual([1, 0]);
  await type(field, 'Mit Geländer auf beiden Seiten');
  await close();
  expect([onClose.mock.calls.length, ask.mock.calls]).toEqual([1, [[DISCARD]]]);
  expect(find<HTMLInputElement>(field).value).toBe('Mit Geländer auf beiden Seiten');
  await finish();
  await close();
  expect([onClose.mock.calls.length, ask.mock.calls.length]).toEqual([2, 1]);
});

it('keeps a typed team title in sight while the description is saved, until it is dropped on purpose', async () => {
  Object.assign(studio, team, { updateCard: async (change: object) => ({ ...card, ...change }) });
  await show();
  await press('Bearbeiten');
  await type('.team-card-title-control input', 'Brücke mit Geländer');
  await type('.card-content-editor textarea', 'Aus Stein');
  await send('.card-content-editor');
  await show({ ...card, description: 'Aus Stein' });
  expect([find('.card-text-editor').hidden, find<HTMLInputElement>('.team-card-title-control input').value]).toEqual([false, 'Brücke mit Geländer']);
  await press('Abbrechen', '.card-content-editor');
  expect([find('.card-text-editor').hidden, find<HTMLInputElement>('.team-card-title-control input').value]).toEqual([true, card.title]);
});
