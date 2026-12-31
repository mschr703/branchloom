// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiContractHttpPanel } from '../../src/renderer/components/ApiContractHttpPanel';
import { ApiContractPanel } from '../../src/renderer/components/ApiContractPanel';
import { CardIdeaSources } from '../../src/renderer/components/CardIdeaSources';
import { CardQaFixCard } from '../../src/renderer/components/CardQaFixCard';
import { CardRequirementStatus } from '../../src/renderer/components/CardRequirementStatus';
import { CardWhiteboardLinks } from '../../src/renderer/components/CardWhiteboardLinks';
import { ConflictRadarNotice } from '../../src/renderer/components/ConflictRadarNotice';
import { MilestoneImageCompare } from '../../src/renderer/components/milestone-image-compare';
import { MilestonesView } from '../../src/renderer/components/MilestonesView';
import { NoteLinkPicker } from '../../src/renderer/components/NoteLinkPicker';
import { OutputErrorPanel } from '../../src/renderer/components/OutputErrorPanel';
import { PlanReviewPanel } from '../../src/renderer/components/PlanReviewPanel';
import { ProjectConflictBanner } from '../../src/renderer/components/ProjectConflictBanner';
import { RepoMapPreview } from '../../src/renderer/components/RepoMapPreview';
import { RequirementConflictsPanel } from '../../src/renderer/components/RequirementConflictsPanel';
import { ReviewRulesPanel } from '../../src/renderer/components/ReviewRulesPanel';
import { TaskDraftAssistant } from '../../src/renderer/components/TaskDraftAssistant';
import { WorkflowProposalEditor } from '../../src/renderer/components/WorkflowProposalEditor';
import { WorkflowRunEvidencePanel } from '../../src/renderer/components/WorkflowRunEvidencePanel';
import { WorkflowStepHaltpointControl } from '../../src/renderer/components/WorkflowStepHaltpointControl';
import { taskToolText, type TaskToolPhrase } from '../../src/renderer/components/task-tool-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ApiContractLiveCheck, ApiContractOverview, ApiContractVersion } from '../../src/shared/api-contract';
import type { ConflictRadarResult, ProjectConflictRadarResult } from '../../src/shared/conflict-radar';
import type { ProjectMilestone } from '../../src/shared/milestones';
import { planLines, type PlanComment, type ReviewedPlan } from '../../src/shared/plan-review';
import type { RepoMapProposal } from '../../src/shared/repo-map';
import type { RequirementClaim, RequirementConflict, RequirementConflictBoard, RequirementDecision } from '../../src/shared/requirement-conflicts';
import type { Card, CardQaReport, Column, MemoryNote, ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowRunEvidence } from '../../src/shared/workflow-evidence';
import { clearShown, failuresInEnglish, leftInGerman, openAll, press, show } from './shown-language';

vi.mock('../../src/renderer/components/IdeaAgentSetup', async () => {
  const { useEffect } = await import('react');
  return { IdeaAgentSetup: ({ onReadyChange }: { onReadyChange: (ready: boolean) => void }) => { useEffect(() => onReadyChange(true), []); return null; } };
});

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const members = ['Beete zählen', 'Übersicht der Beete', 'Jörg'];
const rest = (host: HTMLElement, language: Language) => [...leftInGerman(host, language, taskToolText, members), ...(language === 'en' ? [] : failuresInEnglish(host))];
const say = (language: LanguagePreference, wording: TaskToolPhrase, ...values: (string | number)[]) => taskToolText.text(language, wording, ...values);
const heard = (language: LanguagePreference, reason: string) => taskToolText.message(language, reason);
/** Calls to the main process arrive with a technical wrapper. */
const refuse = (reason: string) => async () => { throw new Error(`Error invoking remote method 'studio': Error: ${reason}`); };
const alert = (host: HTMLElement) => host.querySelector('[role=alert]')?.textContent;
const status = (host: HTMLElement) => host.querySelector('.inline-note[role=status], .milestones-feedback[role=status]')?.textContent;

async function pressText(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  if (!button) throw new Error(`Nothing to press: ${label}`);
  if (button.disabled) throw new Error(`Not ready to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
}
async function type(field: Element | null, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field!.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
});
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); });

const stamp = '2026-03-10T09:00:00.000Z', projectId = 'garden';
const first = { id: 'card-1', projectId, columnId: 'plan', title: members[0], description: '', archivedAt: null } as unknown as Card;
const second = { ...first, id: 'card-2', title: members[1] } as Card;
const columns = [{ id: 'plan', projectId, name: 'Jörg' }, { id: 'build', projectId, name: 'Beete zählen' }] as Column[];

describe('requirements', () => {
  const claim = (id: string, stance: 'required' | 'forbidden', more: object = {}): RequirementClaim => ({ id, projectId, cardId: id === 'left' ? 'card-1' : 'card-2', cardTitle: 'Jörg', criterionId: `criterion-${id}`,
    statement: 'Jörg', cardRevision: 3, component: 'Navigation', scope: 'Mobile', property: 'Position', stance, current: true, createdAt: stamp, ...more });
  const left = claim('left', 'required'), right = claim('right', 'forbidden');
  const decision = (status: 'chosen' | 'dismissed', current: boolean): RequirementDecision => ({ id: `${status}-${current}`, pairKey: 'left:right', fingerprint: 'print', status, winnerClaimId: status === 'chosen' ? 'left' : null,
    winnerCardId: status === 'chosen' ? 'card-1' : null, winnerStatement: status === 'chosen' ? 'Jörg' : null, reason: 'Jörg', leftCardId: 'card-1', rightCardId: 'card-2', leftStatement: 'Jörg', rightStatement: 'Jörg',
    leftCardRevision: 3, rightCardRevision: 4, decidedAt: stamp, current });
  const conflict = (pairKey: string, more: object = {}): RequirementConflict => ({ pairKey, fingerprint: 'print', component: 'Navigation', scope: 'Mobile', property: 'Position', left, right, current: true, decision: null, ...more });
  const board: RequirementConflictBoard = { claims: [left, claim('right', 'forbidden', { current: false })],
    conflicts: [conflict('open'), conflict('old', { current: false, right: { ...right, current: false } }), conflict('chosen', { decision: decision('chosen', true) }), conflict('dismissed', { decision: decision('dismissed', true) })],
    suggestions: [{ criterionId: 'criterion-left', cardId: 'card-1', cardTitle: 'Jörg', statement: 'Jörg', cardRevision: 3, proposedStance: 'required', source: right }, { criterionId: 'criterion-left', cardId: 'card-1', cardTitle: 'Jörg', statement: 'Jörg', cardRevision: 3, proposedStance: 'forbidden', source: left }],
    suggestionsLimited: true, decisionHistory: [decision('chosen', true), decision('dismissed', false)], cardRevisions: { 'card-1': 3, 'card-2': 4 }, limited: true };
  const read = { requirementConflictBoard: async () => board, cardCriteria: async () => [{ id: 'criterion-left', text: 'Jörg' }] };
  const panel = <RequirementConflictsPanel projectId={projectId} cards={[first, second]} onOpenCard={() => {}} />;

  it.each(languages)('compares, tags and decides rules in %s', async language => {
    const host = await show(language, { ...read, addRequirementClaim: async () => board, refreshRequirementClaim: async () => board, removeRequirementClaim: async () => board, resolveRequirementConflict: async () => board }, panel);
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).toContain(say(language, 'Vermuteter Bereich: {0}', 'Mobile'));
    expect(host.textContent).toContain(say(language, 'Es gilt die Regel aus {0}.', 'Jörg'));
    await pressText(host, say(language, 'Regelmarkierung prüfen'));
    expect(host.textContent).toContain(say(language, 'Aus Wortlaut-Hinweis vorbelegt. Prüfe den vermuteten Bereich und beide Originalaussagen oben. Erst „Regel markieren“ speichert diese Klassifikation.'));
    expect(rest(host, language)).toEqual([]);
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(status(host)).toBe(say(language, 'Regelmarkierung gespeichert. Originalkriterium unverändert.'));
    await pressText(host, say(language, 'Quellstand übernehmen'));
    expect(status(host)).toBe(say(language, 'Quellstand erneut übernommen. Frühere Entscheidungen bleiben im Verlauf.'));
    await pressText(host, say(language, 'Markierung entfernen'));
    expect(status(host)).toBe(say(language, 'Regelmarkierung entfernt. Vorherige Entscheidungen bleiben im Verlauf.'));
    await pressText(host, say(language, 'Hinweis entscheiden'));
    expect(rest(host, language)).toEqual([]);
    await type(host.querySelector('.requirement-conflicts__resolve input'), 'Jörg');
    await pressText(host, say(language, 'Entscheidung speichern'));
    expect(status(host)).toBe(say(language, 'Entscheidung an beiden Kartenständen gespeichert.'));
    expect(rest(host, language)).toEqual([]);
  });

  it.each(['de', ...languages] as const)('explains in %s why a rule was not removed', async language => {
    const host = await show(language, { ...read, removeRequirementClaim: refuse('Rule not found in this project.') }, panel);
    await pressText(host, say(language, 'Markierung entfernen'));
    expect(alert(host)).toBe(heard(language, 'Rule not found in this project.'));
    if (language !== 'en') expect(failuresInEnglish(host)).toEqual([]);
  });

  it.each(languages)('shows contradictions on the card in %s', async language => {
    const host = await show(language, read, <CardRequirementStatus projectId={projectId} cardId="card-1" onOpenCard={() => {}} />);
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).toContain(say(language, 'Hinweis zu {0} · {1}:', 'Navigation', 'Mobile'));
    expect(host.textContent).toContain(say(language, 'Historische Entscheidung'));
  });
});

describe('API contract', () => {
  const draft = { method: 'GET' as const, path: '/api/beds', response: 'array' as const, fields: [{ name: 'id', type: 'string' as const, required: true }], error: { status: 404, code: 'NOT_FOUND', message: 'missing' } };
  const version = (revision: number): ApiContractVersion => ({ projectId, revision, createdAt: stamp, draft, fingerprint: 'a'.repeat(64), expectedLatestRevision: revision, example: [{ id: 'x' }], errorExample: { error: { code: 'NOT_FOUND', message: 'missing' } } });
  const overview: ApiContractOverview = { versions: [version(2), version(1)], bindings: [{ cardId: 'card-1', revision: 1, fingerprint: 'b', current: false, boundAt: stamp }, { cardId: 'card-3', revision: 2, fingerprint: 'a', current: true, boundAt: stamp }], cardRevisions: {} };
  const off = { projectId, running: false, revision: null, fingerprint: null, url: null, errorUrl: null, startedAt: null, current: false };
  const on = { ...off, running: true, revision: 2, url: 'http://127.0.0.1:4000/api/beds', errorUrl: 'http://127.0.0.1:4000/error', current: true };
  const mismatches = [{ path: '$[0].id', expected: 'string', actual: 'missing' }, { path: '$[0].extra', expected: 'not defined', actual: 'present' }, { path: 'status', expected: '200 or 404', actual: '500' },
    { path: '$.error.message', expected: 'missing', actual: 'different string' }];
  const http = { apiContractMockState: async () => off, apiContractLiveChecks: async () => [] };
  const panel = <ApiContractPanel projectId={projectId} cards={[first, second, { ...first, id: 'card-3', title: 'Jörg' }]} />;

  it.each(languages)('agrees on a format and checks a response in %s', async language => {
    const studio = { ...http, apiContractOverview: async () => overview, previewApiContract: async () => version(2), checkApiContractResponse: async () => ({ revision: 2, fingerprint: 'a', current: true, valid: false, mismatches }) };
    const host = await show(language, studio, panel);
    expect(rest(host, language)).toEqual([]);
    await pressText(host, say(language, 'Vorschau prüfen'));
    expect(host.textContent).toContain(say(language, 'Revision {0} speichern', 3));
    await type(host.querySelector('textarea'), '[]');
    await pressText(host, say(language, 'Antwort prüfen'));
    const lines = [...host.querySelectorAll('.api-contract__result p')].map(line => line.textContent);
    expect(lines).toEqual([
      say(language, '{0}: erwartet {1}, gefunden {2}', '$[0].id', say(language, 'Text'), say(language, 'nicht vorhanden')),
      say(language, '{0}: erwartet {1}, gefunden {2}', '$[0].extra', say(language, 'nicht festgelegt'), say(language, 'vorhanden')),
      say(language, '{0}: erwartet {1}, gefunden {2}', 'status', say(language, '200 oder {0}', 404), '500'),
      // The expected message is part of the contract, even if it reads like one of the fixed terms.
      say(language, '{0}: erwartet {1}, gefunden {2}', '$.error.message', 'missing', say(language, 'anderer Text')),
    ]);
    expect(rest(host, language)).toEqual([]);
  });

  it.each(languages)('starts without a contract in %s', async language => {
    const host = await show(language, { ...http, apiContractOverview: async () => ({ versions: [], bindings: [], cardRevisions: {} }) }, panel);
    expect(host.textContent).toContain(say(language, 'Noch kein Vertrag gespeichert.'));
    expect(rest(host, language)).toEqual([]);
  });

  it.each(['de', ...languages] as const)('explains in %s why a contract has no preview', async language => {
    const reason = 'Field 2 needs a valid name.';
    const host = await show(language, { ...http, apiContractOverview: async () => overview, previewApiContract: refuse(reason) }, panel);
    await pressText(host, say(language, 'Vorschau prüfen'));
    expect(alert(host)).toBe(heard(language, reason));
    if (language !== 'en') expect(alert(host)).not.toBe(reason);
  });

  const live = (id: string, more: Partial<ApiContractLiveCheck>): ApiContractLiveCheck => ({ id, projectId, revision: 2, fingerprint: 'a', url: 'http://127.0.0.1:3000/api/beds', checkedAt: stamp, status: 200, valid: true, current: true, mismatches: [], ...more });
  const refused = { status: null, valid: false, mismatches: [{ path: 'connection', expected: 'HTTP response', actual: 'connection refused' }] };

  it.each(languages)('checks a local server in %s', async language => {
    const own = <ApiContractHttpPanel projectId={projectId} contract={version(2)} />;
    for (const [state, checks] of [[off, []], [on, [live('a', refused), live('b', {}), live('c', { current: false }), live('d', refused)]], [{ ...on, current: false }, [live('e', {})]], [off, [live('f', { valid: false })]], [off, [live('g', { current: false })]]] as const) {
      const host = await show(language, { apiContractMockState: async () => state, apiContractLiveChecks: async () => checks }, own);
      expect(rest(host, language)).toEqual([]);
      if (checks.length > 1) expect(host.textContent).toContain(say(language, '{0}: erwartet {1}, gefunden {2}', 'connection', say(language, 'HTTP-Antwort'), say(language, 'Verbindung abgelehnt')));
      await clearShown();
    }
    const failed = await show(language, { ...http, startApiContractMock: refuse('Local API mock is shutting down.') }, own);
    await pressText(failed, say(language, 'Mock starten'));
    expect(alert(failed)).toBe(heard(language, 'Local API mock is shutting down.'));
    expect(rest(failed, language)).toEqual([]);
  });
});

describe('conflict radar', () => {
  const peer = (cardId: string, more: object) => ({ cardId, cardTitle: 'Jörg', sessionId: null, changedCount: 2, commonPaths: [], commonCount: 0, reason: null, ...more });
  const peers = [peer('a', { state: 'overlap', commonPaths: ['src/beds.ts'], commonCount: 5 }), peer('b', { state: 'overlap', commonPaths: ['src/beds.ts'], commonCount: 1 }), peer('c', { state: 'clear' }),
    peer('d', { state: 'unknown', reason: 'Beide Karten teilen denselben Worktree.' }), peer('e', { state: 'unknown' })];
  const base = { cardId: 'card-1', sessionId: null, checkedAt: stamp, ownChangedCount: 2, reason: null, peers: [] };

  it.each(languages)('compares one card with the others in %s', async language => {
    for (const scope of ['all-worktrees', undefined] as const) for (const state of ['overlap', 'unknown', 'idle', 'clear'] as const) for (const others of [[], peers]) {
      const reason = state === 'unknown' ? `Die Zeit reichte nicht für alle. ${others.length ? '5 Karten sind' : '1 Karte ist'} nicht verglichen.` : null;
      const host = await show(language, {}, <ConflictRadarNotice result={{ ...base, scope, state, reason, peers: others } as ConflictRadarResult} />);
      expect(rest(host, language)).toEqual([]);
      if (reason) expect(host.textContent).toContain(heard(language, reason));
      if (others.length) expect(host.textContent).toContain(say(language, '{0} gemeinsame {0|Datei|Dateien}', 5));
      await clearShown();
    }
  });

  it.each(languages)('warns about the whole project in %s', async language => {
    const pair = { leftCardId: 'a', leftCardTitle: 'Jörg', rightCardId: 'b', rightCardTitle: 'Jörg', commonPaths: ['src/beds.ts'], commonCount: 2 };
    const issue = (index: number) => ({ cardId: `issue-${index}`, cardTitle: 'Jörg', reason: 'Git-Submodule manuell prüfen.' });
    const result = { projectId, checkedAt: stamp, state: 'overlap', runningCount: 3, pairCount: 5, pairs: [pair, { ...pair, leftCardId: 'c', commonCount: 1 }], issues: [1, 2, 3, 4, 5].map(issue), reason: 'Zeitlimit für den Vergleich aller Kartenpaare erreicht.' } as ProjectConflictRadarResult;
    for (const next of [result, { ...result, pairCount: 1, runningCount: 1 }, { ...result, state: 'unknown', runningCount: null, reason: 'Mehr als 12 laufende Sitzungen; projektweite Prüfung wäre unvollständig.' }] as ProjectConflictRadarResult[]) {
      const host = await show(language, {}, <ProjectConflictBanner result={next} busy={next.runningCount === null} onRefresh={() => {}} onOpenCard={() => {}} />);
      expect(rest(host, language)).toEqual([]);
      expect(host.textContent).toContain(heard(language, next.reason!));
      await clearShown();
    }
  });
});

describe('plans and rules', () => {
  const proposal = { title: 'Jörg', explanation: 'Jörg\nBeete zählen', cards: [{ title: 'Jörg', description: 'Beete zählen\n\nJörg' }, { title: 'Beete zählen', description: 'Jörg' }], columnIds: ['plan', 'build'] };
  const plan: ReviewedPlan = { id: 'plan', projectId, request: 'Jörg', proposal, fingerprint: 'print', state: 'open', workflowId: null, createdAt: stamp };
  const comment: PlanComment = { id: 'comment', planId: 'plan', fingerprint: 'print', line: 5, text: 'Karte 1: Jörg', body: 'Beete zählen', createdAt: stamp };
  const studio = { planComments: async () => [comment], reviewRules: async () => [], createReviewRuleFromComment: async () => ({}) };
  const lines = (host: HTMLElement) => [...host.querySelectorAll('.plan-review-line span:nth-child(2)')].map(line => line.textContent!.replace(/^\u00a0$/, ''));

  it('numbers the same lines as the saved plan', async () => {
    const host = await show('de', studio, <PlanReviewPanel plan={plan} />);
    expect(lines(host)).toEqual(planLines(proposal).map(line => line.text));
  });

  it.each(languages)('comments on a plan in %s', async language => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }));
    const host = await show(language, studio, <PlanReviewPanel plan={plan} />);
    expect(rest(host, language)).toEqual([]);
    expect(lines(host)[4]).toBe(say(language, 'Karte {0}: {1}', 1, 'Jörg'));
    await press(host, '.plan-review-line');
    expect(rest(host, language)).toEqual([]);
    await pressText(host, say(language, 'Feedback kopieren'));
    expect(writeText).toHaveBeenCalledWith([say(language, 'Feedback zum Workflow-Vorschlag „{0}“:', 'Jörg'), say(language, 'Zeile {0} ({1}): {2}', 5, say(language, 'Karte {0}: {1}', 1, 'Jörg'), 'Beete zählen')].join('\n'));
    expect(status(host)).toBe(say(language, 'Feedback in die Zwischenablage kopiert. Es wurde nicht an einen Agenten gesendet.'));
    writeText.mockRejectedValueOnce(new Error('denied'));
    await pressText(host, say(language, 'Feedback kopieren'));
    expect(alert(host)).toBe(heard(language, 'Kopieren fehlgeschlagen: denied'));
    await pressText(host, say(language, 'Als Projektregel übernehmen'));
    await press(host, '.rule-promotion [type=submit]');
    expect(host.querySelector('.plan-review-rule')!.textContent).toBe(say(language, 'Ist eine Projektregel'));
    expect(host.textContent).not.toContain(say(language, 'Als Projektregel übernehmen'));
    expect(rest(host, language)).toEqual([]);
    await clearShown();
    for (const state of ['accepted', 'superseded'] as const) {
      const closed = await show(language, { planComments: refuse('Planentwurf nicht gefunden.'), reviewRules: async () => [] }, <PlanReviewPanel plan={{ ...plan, state }} />);
      expect(alert(closed)).toBe(heard(language, 'Planentwurf nicht gefunden.'));
      expect(rest(closed, language)).toEqual([]);
      await clearShown();
    }
  });

  it.each(languages)('keeps project rules in %s', async language => {
    const rule = (id: string, more: object) => ({ id, projectId, body: 'Jörg', enabled: true, sourceKind: 'plan', sourceId: 'comment', sourceLabel: 'Planzeile 5: Jörg', createdAt: stamp, updatedAt: stamp, ...more });
    const host = await show(language, { reviewRules: async () => [rule('one', {}), rule('two', { sourceKind: 'diff', sourceLabel: 'Diff src/beds.ts:12' })], updateReviewRule: refuse('Keine Regeländerung angegeben.') }, <ReviewRulesPanel projectId={projectId} />);
    expect(host.textContent).toContain(`${say(language, 'Plan-Review')} · ${heard(language, 'Planzeile 5: Jörg')}`);
    expect(host.textContent).toContain(`${say(language, 'Code-Review')} · Diff src/beds.ts:12`);
    await pressText(host, say(language, 'Bearbeiten'));
    await pressText(host, say(language, 'Speichern'));
    expect(alert(host)).toBe(heard(language, 'Keine Regeländerung angegeben.'));
    expect(rest(host, language)).toEqual([]);
    await pressText(host, say(language, 'Entfernen'));
    expect(host.textContent).toContain(say(language, 'Endgültig entfernen'));
    expect(rest(host, language)).toEqual([]);
    await clearShown();
    const empty = await show(language, { reviewRules: async () => [] }, <ReviewRulesPanel projectId={projectId} />);
    expect(empty.textContent).toContain(say(language, 'Noch keine Regel übernommen. Bei einem Plan- oder Diff-Kommentar kannst du eine anlegen. Korrigierst du einen Agenten oder den Manager, kann Branchloom eine vorschlagen.'));
    expect(rest(empty, language)).toEqual([]);
  });
});

describe('workflows', () => {
  const workflow = { id: 'flow', projectId, name: 'Jörg', cardIds: ['card-1'], steps: [{ id: 'one', columnId: 'plan' }, { id: 'two', columnId: 'gone' }, { id: 'three', columnId: 'build' }], state: 'running', currentStep: 0, createdAt: stamp, updatedAt: stamp } as unknown as Workflow;

  it.each(languages)('shows the saved steps in %s', async language => {
    const session = (state: string, more: object = {}) => ({ id: `session-${state}`, agentName: 'Jörg', state, startedAt: stamp, endedAt: null, exitCode: null, ...more });
    const row = (stepIndex: number, state: string, more: object = {}) => ({ stepIndex, cardId: `card-${stepIndex}`, cardTitle: 'Jörg', state, session: null, missingSession: false, ...more });
    const rows = [row(0, 'running', { session: session('running') }), row(1, 'complete', { session: session('exited', { exitCode: 0, agentName: 'Entfernter Agent' }) }), row(2, 'needs_review', { session: session('failed') }),
      row(3, 'manual_wait', { cardTitle: null, session: session('stopped') }), row(4, 'pending', { missingSession: true }), row(5, 'later', { session: session('later') }), row(6, 'pending')];
    const evidence = { projectId, workflowId: 'flow', rows, moreAvailable: true } as unknown as WorkflowRunEvidence;
    const panel = <WorkflowRunEvidencePanel projectId={projectId} workflow={workflow} columns={columns} onOpenCard={() => {}} onOpenSession={() => {}} />;
    const host = await show(language, { workflowRunEvidence: async () => evidence }, panel);
    expect(rest(host, language)).toEqual([]);
    await press(host, 'button');
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).toContain(say(language, 'Exit-Code: {0}', 0));
    expect(host.textContent).toContain(say(language, 'Entfernter Agent'));
    expect(host.textContent).toContain(say(language, 'Stopp vermerkt. Das Ende des Laufs ist noch nicht bestätigt.'));
    await clearShown();
    const empty = await show(language, { workflowRunEvidence: async () => ({ ...evidence, rows: [], moreAvailable: false }) }, panel);
    await press(empty, 'button');
    expect(empty.textContent).toContain(say(language, 'Für diesen Ablauf ist noch kein Fortschritt gespeichert.'));
    expect(empty.textContent).not.toContain('SQLite');
    await clearShown();
    const failed = await show(language, { workflowRunEvidence: refuse('Workflow gehört zu einem anderen Projekt.') }, panel);
    await press(failed, 'button');
    expect(alert(failed)).toBe(heard(language, 'Workflow gehört zu einem anderen Projekt.'));
    expect(rest(failed, language)).toEqual([]);
  });

  it.each(languages)('sets a breakpoint in %s', async language => {
    for (const haltpoint of [undefined, { id: 'stop', afterStepIndex: 1, state: 'requested' }, { id: 'stop', afterStepIndex: 0, state: 'reached' }]) {
      const host = await show(language, {}, <WorkflowStepHaltpointControl workflow={{ ...workflow, haltpoint } as Workflow} columns={columns} mutate={async () => undefined} />);
      expect(rest(host, language)).toEqual([]);
      if (haltpoint?.state === 'requested') expect(host.textContent).toContain(say(language, 'Nach Schritt {0} ({1}). Laufende Karten dürfen diesen Schritt noch abschließen.', 2, say(language, 'Schritt {0}', 2)));
      await clearShown();
    }
  });

  it.each(languages)('edits a suggested workflow in %s', async language => {
    const proposal = { title: 'Jörg', explanation: 'Jörg', cards: [{ title: 'Jörg', description: '' }, { title: 'Jörg', description: '' }], columnIds: ['plan', 'build'] };
    for (const saving of [false, true]) {
      const host = await show(language, {}, <WorkflowProposalEditor proposal={proposal} columns={columns} disabled={saving} changed saving={saving} onChange={() => {}} onSave={() => {}} onReset={() => {}} />);
      expect(rest(host, language)).toEqual([]);
      // Screen readers hear the column, not its internal id.
      expect([...host.querySelectorAll('.workflow-proposal-route-order button')].map(button => button.getAttribute('aria-label'))).toEqual(['Jörg', 'Beete zählen'].map(name => say(language, '{0} nach oben', name)));
      await clearShown();
    }
  });
});

describe('cards from other sources', () => {
  const snapshot = { project: { id: projectId, name: 'Jörg' }, columns, cards: [], agents: [], queue: { state: 'idle' } } as unknown as ProjectSnapshot;

  it.each(languages)('discusses a task in %s', async language => {
    const discussTaskDraft = vi.fn(async () => ({ reply: 'Jörg', ready: true, specTitle: 'Jörg', specDescription: 'Jörg' }));
    const host = await show(language, { discussTaskDraft }, <TaskDraftAssistant snapshot={snapshot} mutate={async () => undefined} onClose={() => {}} onCreated={() => {}} />);
    expect(rest(host, language)).toEqual([]);
    await type(host.querySelector('textarea'), 'Jörg');
    await pressText(host, say(language, 'Besprechen'));
    expect(host.textContent).toContain(say(language, 'Editierbarer Kartenvorschlag'));
    await pressText(host, say(language, 'Karte erstellen'));
    expect(alert(host)).toBe(heard(language, 'Die Karte konnte nicht erstellt werden. Schließe das Fenster, um die genaue Fehlermeldung im Board zu sehen.'));
    expect(rest(host, language)).toEqual([]);
  });

  it.each(['de', ...languages] as const)('explains in %s why the agent gave no draft', async language => {
    const host = await show(language, { discussTaskDraft: refuse('The task agent returned an invalid draft') }, <TaskDraftAssistant snapshot={snapshot} mutate={async () => undefined} onClose={() => {}} onCreated={() => {}} />);
    await type(host.querySelector('textarea'), 'Jörg');
    await pressText(host, say(language, 'Besprechen'));
    expect(alert(host)).toBe(heard(language, 'The task agent returned an invalid draft'));
    if (language !== 'en') expect(failuresInEnglish(host)).toEqual([]);
  });

  it.each(languages)('takes an error from saved output in %s', async language => {
    const found = { sourceKind: 'session', sourceId: 'session', sourceLabel: 'Agentenlauf auf Karte „Jörg“', endedAt: stamp, candidates: [{ id: 'one', line: 12, message: 'Jörg' }] };
    const panel = <OutputErrorPanel projectId={projectId} sourceKind="session" sourceId="session" columns={columns} />;
    const host = await show(language, { previewOutputErrors: async () => found, createOutputErrorCard: async () => first }, panel);
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).toContain(heard(language, 'Agentenlauf auf Karte „Jörg“'));
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(status(host)).toBe(say(language, 'Fehlerkarte gespeichert. Ein Agent wurde nicht gestartet.'));
    await clearShown();
    const empty = await show(language, { previewOutputErrors: async () => ({ ...found, candidates: [] }) }, panel);
    expect(rest(empty, language)).toEqual([]);
    await clearShown();
    const failed = await show(language, { previewOutputErrors: refuse('Laufendes Befehlsterminal zuerst abschließen.') }, panel);
    expect(alert(failed)).toBe(heard(language, 'Laufendes Befehlsterminal zuerst abschließen.'));
    expect(rest(failed, language)).toEqual([]);
  });

  it.each(languages)('prepares a fix card in %s', async language => {
    const report = { id: 'report', cardId: 'card-1', status: 'failed' } as CardQaReport;
    const panel = <CardQaFixCard sourceCard={first} report={report} />;
    const previewQaFixCard = async () => ({ reportId: 'report', sourceCardId: 'card-1', token: 'token', title: 'Jörg', description: 'Jörg' });
    const host = await show(language, { previewQaFixCard, snapshot: async () => snapshot, createQaFixCard: async () => ({ ...first, title: 'Jörg' }) }, panel);
    await pressText(host, say(language, 'Fixkarte vorbereiten'));
    expect(rest(host, language)).toEqual([]);
    await pressText(host, say(language, 'Fixkarte erstellen'));
    expect(status(host)).toBe(say(language, 'Fixkarte „{0}“ im Board gespeichert. Der QA-Bericht bleibt auf dieser Karte.', 'Jörg'));
    await clearShown();
    const blocked = await show(language, { previewQaFixCard, snapshot: async () => ({ ...snapshot, columns: [{ ...columns[0], autoStart: true }] }) }, panel);
    await pressText(blocked, say(language, 'Fixkarte vorbereiten'));
    expect(alert(blocked)).toBe(heard(language, 'Keine manuelle Zielspalte verfügbar. Pausiere die Queue oder deaktiviere den Spalten-Autostart.'));
    expect(rest(blocked, language)).toEqual([]);
  });

  it.each(languages)('names where a card came from in %s', async language => {
    const both = <dl><CardWhiteboardLinks cardId="card-1" onOpenWhiteboard={() => {}} /><CardIdeaSources projectId={projectId} cardId="card-1" onOpenIdea={() => {}} /></dl>;
    const nodes = [{ id: 'one', planState: 'draft' }, { id: 'two', planState: 'accepted' }];
    const idea = { id: 'idea-0001', projectId, cardId: 'card-1', title: 'Jörg' };
    for (const studio of [{ whiteboardCardNodeLinks: async () => ({ nodes, total: 5 }), ideas: async () => [idea] }, { whiteboardCardNodeLinks: async () => ({ nodes: nodes.slice(0, 1), total: 1 }), ideas: async () => [idea] },
      { whiteboardCardNodeLinks: refuse('gone'), ideas: refuse('gone') }]) {
      const host = await show(language, studio, both);
      expect(host.querySelectorAll('dt').length).toBe(2);
      expect(rest(host, language)).toEqual([]);
      await clearShown();
    }
  });
});

describe('notes, repository and saved versions', () => {
  it.each(languages)('links a note in %s', async language => {
    const note = (id: string, title: string) => ({ id, projectId, title, body: '', tags: [], links: [], createdAt: stamp, updatedAt: stamp }) as MemoryNote;
    const picker = (initial: string) => <NoteLinkPicker notes={[note('one', 'Jörg'), note('two', 'Jörg'), note('three', 'Jörg [1]')]} source={null} initial={initial} onClose={() => {}} onInsert={() => {}} />;
    const host = await show(language, {}, picker(''));
    expect(host.textContent).toContain(say(language, 'Titel mehrfach vorhanden'));
    expect(host.textContent).toContain(say(language, 'Titel für einen Verweis ungeeignet'));
    expect(rest(host, language)).toEqual([]);
    await type(host.querySelector('input'), 'Übersicht der Beete');
    expect(host.textContent).toContain(say(language, 'Verweis auf „{0}“ einfügen', 'Übersicht der Beete'));
    expect(rest(host, language)).toEqual([]);
    await type(host.querySelector('input'), '[x]');
    expect(host.textContent).toContain(say(language, 'Kein eindeutiges Linkziel. Prüfe den Titel.'));
    await clearShown();
    const empty = await show(language, {}, <NoteLinkPicker notes={[]} source={null} initial="" onClose={() => {}} onInsert={() => {}} />);
    expect(empty.textContent).toContain(say(language, 'Gib den Titel deiner nächsten Notiz ein.'));
    expect(rest(empty, language)).toEqual([]);
  });

  it.each(languages)('reviews the repository structure in %s', async language => {
    const node = (id: string, kind: string) => ({ id, kind, path: 'src/beds', title: 'Jörg', x: 0, y: 0, evidence: { kind: 'tracked-path', path: 'src/beds/index.ts' } });
    const proposal = { fingerprint: 'print', source: 'git-index', trackedFileCount: 2000, mappedFileCount: 1500, truncated: true, warnings: ['Nur die ersten 1.500 versionierten Pfade wurden ausgewertet.'],
      nodes: [node('a', 'folder'), node('b', 'package'), node('c', 'component-candidate')], edges: [] } as unknown as RepoMapProposal;
    for (const [next, busy] of [[proposal, false], [proposal, true], [{ ...proposal, nodes: [] }, false]] as const) {
      const host = await show(language, {}, <RepoMapPreview proposal={next} busy={busy} error="Repo-Auswahl ist ungültig." onClose={() => {}} onAccept={() => {}} />);
      expect(alert(host)).toBe(heard(language, 'Repo-Auswahl ist ungültig.'));
      expect(rest(host, language)).toEqual([]);
      await clearShown();
    }
  });

  const milestone = (id: string, more: object = {}): ProjectMilestone => ({ id, projectId, label: 'Jörg', repository: '/beds', branch: null, commit: 'a'.repeat(40), createdAt: stamp, previewAvailable: true, previewSource: 'http://127.0.0.1:5173', previewCapturedAt: stamp, ...more });

  it.each(languages)('compares two pictures in %s', async language => {
    const image = 'data:image/png;base64,AAAA';
    const few = await show(language, {}, <MilestoneImageCompare projectId={projectId} milestones={[milestone('one')]} />);
    expect(rest(few, language)).toEqual([]);
    await clearShown();
    const milestonePreviewImage = vi.fn(async () => image);
    const host = await show(language, { milestonePreviewImage }, <MilestoneImageCompare projectId={projectId} milestones={[milestone('one'), milestone('two')]} />);
    const [before, after] = host.querySelectorAll('select');
    await type(before!, 'one'); await type(after!, 'one');
    expect(host.textContent).toContain(say(language, 'Wähle für „Nachher“ eine andere Aufnahme.'));
    await type(after!, 'two');
    await pressText(host, say(language, 'Bilder vergleichen'));
    expect(host.querySelectorAll('figure').length).toBe(2);
    expect(rest(host, language)).toEqual([]);
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(alert(host)).toBe(heard(language, 'Eine gespeicherte Vorschauaufnahme konnte nicht angezeigt werden.'));
    milestonePreviewImage.mockResolvedValue('nothing');
    await pressText(host, say(language, 'Bilder vergleichen'));
    expect(alert(host)).toBe(heard(language, 'Eine gespeicherte Vorschauaufnahme konnte nicht als PNG geladen werden.'));
  });

  it.each(languages)('saves a version in %s and explains why a preview failed', async language => {
    const createMilestoneWithPreview = vi.fn(refuse('Die Vorschau der Zeitmaschine konnte nicht geladen werden. Die Vorschau lieferte ein leeres Bild.'));
    const comparison = { milestone: milestone('one'), currentCommit: 'b'.repeat(40), currentBranch: 'main', workingTreeClean: true, isAncestor: true, changedFiles: [], truncated: false };
    const studio = { listMilestones: async () => [milestone('one')], createMilestone: async () => milestone('two', { previewAvailable: false }), createMilestoneWithPreview, compareMilestone: async () => comparison, milestonePreviewImage: refuse('Für diesen Stand ist kein gültiges Vorschau-Bild gespeichert.') };
    const host = await show(language, studio, <MilestonesView projectId={projectId} />);
    expect(rest(host, language)).toEqual([]);
    const send = () => act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await type(host.querySelector('form input'), 'Jörg'); await send();
    expect(status(host)).toBe(say(language, 'Git-Stand lokal gespeichert.'));
    await type(host.querySelector('form input'), 'Jörg'); await type(host.querySelector('input[type=url]'), 'http://127.0.0.1:5173'); await send();
    expect(alert(host)).toBe(`${say(language, 'Die Vorschau der Zeitmaschine konnte nicht geladen werden.')} ${heard(language, 'Die Vorschau lieferte ein leeres Bild.')}`);
    await press(host, '.milestones-item');
    await press(host, '.milestones-preview-result button');
    expect(host.querySelector('.milestones-preview-result [role=alert]')?.textContent).toBe(heard(language, 'Für diesen Stand ist kein gültiges Vorschau-Bild gespeichert.'));
    expect(rest(host, language)).toEqual([]);
  });
});
