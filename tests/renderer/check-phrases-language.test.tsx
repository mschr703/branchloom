// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { CardBugReplayPanel } from '../../src/renderer/components/CardBugReplayPanel';
import { CardChecks } from '../../src/renderer/components/CardChecks';
import { CardDevEnvironmentPanel } from '../../src/renderer/components/CardDevEnvironmentPanel';
import { CardQaPanel } from '../../src/renderer/components/CardQaPanel';
import { DevAccountPanel } from '../../src/renderer/components/DevAccountPanel';
import { CardChanges } from '../../src/renderer/components/CardChanges';
import { ManualRevisionPanel } from '../../src/renderer/components/ManualRevisionPanel';
import { QaCoveragePanel } from '../../src/renderer/components/QaCoveragePanel';
import { SessionEvidencePanel } from '../../src/renderer/components/SessionEvidencePanel';
import { checkText } from '../../src/renderer/components/check-phrases-language';
import { memoryText } from '../../src/renderer/components/memory-phrases-language';
import type { AgentPreset, Card, CardQaReport, ProjectSnapshot, Session } from '../../src/shared/types';
import { clearShown, failuresInEnglish, leftInGerman, pieces, press, show } from './shown-language';

const at = '2026-03-04T10:00:00.000Z';
const hash = (letter: string) => letter.repeat(40);
// A member or the checked page wrote these words, not the interface.
const own = { title: 'Größe wählen', page: 'Überschrift fehlt', question: 'Wie soll der Titel umbrechen?', seen: 'Die Überschrift ist abgeschnitten.', service: 'Kasse Süd' };
const members = Object.values(own);
const card: Card = { id: 'abcdef-card', projectId: 'project', columnId: 'todo', title: own.title, description: '', priority: 'none', labels: [],
  wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const agent: AgentPreset = { id: 'author', name: 'Author', kind: 'codex', command: 'codex', args: [], enabled: true, model: null };
const git = { scope: 'card-worktree', state: 'dirty', startHead: hash('a'), endHead: hash('b'), dirtyAtStart: true, dirtyAtEnd: null } as const;
const report = (id: string, change: Partial<CardQaReport> = {}): CardQaReport => ({ id, cardId: card.id, projectId: 'project', requestedUrl: 'http://127.0.0.1:5173/one',
  finalUrl: 'http://127.0.0.1:5173/one', startedAt: at, endedAt: at, status: 'failed', note: 'Lokale Vorschau antwortete nicht innerhalb von 15 Sekunden.',
  diagnostics: [{ id: 'd', kind: 'console', level: 'error', message: own.page, sourceUrl: null, line: 4, column: null, occurredAt: at } as never],
  pageCheck: 'partial', pageObservations: [{ kind: 'missing-title' }, { kind: 'missing-image-alt', count: 2, scanned: 9 }, { kind: 'horizontal-overflow', overflowPx: 12, viewportWidth: 390 }] as never,
  screenshotAvailable: true, viewportWidth: 1280, viewportHeight: 800, gitEvidence: git, ...change });
const reports = [report('report-one'), report('report-two', { status: 'passed', diagnostics: [], note: null, pageCheck: 'complete', pageObservations: [], gitEvidence: null }),
  report('report-three', { status: 'error', pageCheck: 'unavailable', viewportWidth: 390, viewportHeight: 844 }), report('report-four', { pageCheck: 'not-run' })];
const scenario = { id: 'flow', cardId: card.id, projectId: 'project', cardRevision: 2, environmentProfile: 'profile', url: 'http://127.0.0.1:4010/', width: 900, height: 700, createdAt: at,
  diagnostics: [{ category: 'TypeError', line: 7 }], actions: [{ kind: 'click', target: { kind: 'id', value: 'menu' } }, { kind: 'resize', width: 400, height: 700 }],
  expectation: { target: { kind: 'id', value: 'filter' }, state: 'hidden' } };
const outcome = { id: 'run', cardId: card.id, projectId: 'project', scenarioId: 'flow', status: 'error', observed: 'Schritt 2: Ein anderes Element verdeckt den Klickpunkt.', requestedUrl: scenario.url,
  environmentRunId: 'env', checkedAt: at, viewportWidth: 900, viewportHeight: 700, gitEvidence: git };
const account = (id: string, subject: string) => ({ id, projectId: 'project', service: own.service, environment: 'dev', role: 'editor', subject, probePath: '/api/me', createdAt: at });
const candidate = { id: 'vite', label: 'Vite on a card-local loopback port', evidenceIds: ['e'], profile: { projectId: 'project', executable: 'node', args: ['a.js', '{port}'], healthPath: '/', readyText: 'Garden' } };
const inspection = { projectId: 'project', cardId: card.id, fingerprint: 'f', head: hash('a'), evidence: [{ id: 'e', detail: 'Git HEAD package.json declares Vite and a direct Vite dev script.' }], candidates: [candidate, { ...candidate, id: 'other' }],
  profileMismatch: ['executable', 'arguments', 'health-path', 'marker'], failureKind: 'port-in-use', warning: null };
const revision = { id: 'rev', cardId: card.id, projectId: 'project', path: 'form.txt', baseHead: hash('c'), targetBranch: 'main', targetHead: hash('b'), targetHash: 'h', capturedAt: at, appliedAt: at, appliedHash: null };
const merge = { revision, sourceHead: hash('a'), targetHead: hash('b'), base: 'a', manual: 'b', agent: 'c', combined: '', hasConflicts: true, resolvedCombined: null, resolutionToken: 'r', staleReason: 'This manual revision was already applied.', previewToken: 'p',
  conflicts: [{ id: '1', base: 'a', manual: 'b', agent: 'c', choice: null, customText: null, chosenAt: null }, { id: '2', base: 'a', manual: 'b', agent: 'c', choice: 'custom', customText: 'x', chosenAt: at }] };
const item = { id: 1, projectId: 'project', cardId: card.id, targetBranch: 'main', sourceHead: hash('a'), targetHead: hash('b'), cardFingerprint: 'f', sourceKind: 'local-run', transferId: null,
  state: 'blocked', reason: 'Branches sind auseinander', createdAt: at, updatedAt: at, integratedHead: null, approvalMode: null };
const proof = { state: 'missing', observation: 'Für Kriterium 2 fehlt ein geeigneter verknüpfter Prüfbericht.', question: 'Welchen aktuellen Browser-QA-Bericht kannst du mit Kriterium 2 verknüpfen?', fingerprint: 'p' };
const picture = { cardId: card.id, reportId: 'report-one', image: 'data:image/png;base64,QQ==', width: 390, height: 844, endedAt: at, stale: false, paused: false, attempts: 1, limit: 3, linkedAgentId: 'author',
  result: { reviewerId: 'r', reviewerName: 'Reviewer', model: 'm', finishedAt: at, observation: own.seen, question: own.question }, reviewers: [{ id: 'r', name: 'Reviewer', model: null, approval: 'a' }] };
const launch = { sessionId: 'run', agentName: 'Local', agentKind: 'codex', mode: 'resume', configuredModel: null, configuredEffort: null, profileArgumentCount: 2, promptDelivery: 'pty-delayed', recordedAt: at,
  git: { scope: 'project', head: hash('a'), dirty: false, checkedAt: at }, version: null, versionCheck: 'timed-out', versionCheckedAt: at,
  sources: ['card-text', 'saved-card-plan', 'manual-prompt', 'approved-wireframe', 'approved-design', 'api-contract', 'component-reference', 'card-memory', 'team-coordination', 'codex-resume-id'],
  memory: [{ id: 'm1', kind: 'note', fingerprint: 'f', characters: 41 }, { id: 'm2', kind: 'decision', fingerprint: 'g', characters: 5 }] };

const result = { cardId: card.id, title: own.title, targetBranch: 'main', sourceHead: hash('a'), targetHead: hash('b'), cardFingerprint: 'f', state: 'integrated', reason: null, approvalMode: 'automatic', reviewMode: null,
  gitPresence: 'missing', review: { matchesSavedSnapshot: false }, test: { matchesSavedSnapshot: true, state: 'passed', scriptName: 'verify' },
  qa: { reportId: 'report-one', status: 'error', endedAt: at, screenshotAvailable: false, viewportWidth: 390, viewportHeight: 844, checkoutRelation: 'different-source' } };
const run = { scriptName: 'verify', state: 'interrupted', exitCode: null, endedAt: null, matchesSavedSnapshot: false, outputTail: 'out' };
const folder = { projectId: 'project', omittedCount: 2, omittedHistoryCount: 3, entries: [result, { ...result, cardId: 'b', state: 'blocked', reason: 'Branches sind auseinander', qa: null }, { ...result, cardId: 'c', state: 'queued' }],
  history: [{ ...result, attemptId: 4, archivedAt: at, tests: [run, { ...run, endedAt: at, matchesSavedSnapshot: true, exitCode: 1 }] }, { ...result, attemptId: 5, archivedAt: at, tests: [] }] };

const studio = {
  integrationResultFolder: async () => folder,
  previewCardDiff: async () => null, listReviewComments: async () => [],
  teamReviewRooms: async () => [{ id: 'room-one', scenario: own.title, createdAt: at, closedAt: null, imageWidth: 390, imageHeight: 844, routeUrl: 'http://127.0.0.1:5173/one', viewportWidth: 390, viewportHeight: 844, qaReportId: 'report-one' }],
  teamReviewRevision: async () => ({ status: 'different-head', capturedHead: hash('a'), currentHead: null }),
  teamReviewInvites: async () => [null, at].map((revokedAt, index) => ({ id: String(index), displayName: 'Anna', createdAt: at, revokedAt, transport: 'local' })),
  teamReviewComments: async () => [{ id: 'c', reviewerName: 'Anna', body: own.question, x: 0.5, y: 0.5, createdAt: at }],
  teamReviewImage: async () => 'data:image/png;base64,QQ==',
  cardProofReview: async () => proof,
  cardSpecialists: async () => { throw new Error('offline'); },
  cardQaReports: async () => reports,
  cardQaScreenshot: async () => 'data:image/png;base64,QQ==',
  previewVisualCheck: async () => picture,
  devEnvironmentProfile: async () => ({ projectId: 'project', executable: 'node', args: ['server.js', '127.0.0.1', '{port}'], healthPath: '/', healthMarker: 'Shop', updatedAt: at, fingerprint: 'f' }),
  cardDevEnvironment: async () => ({ id: 'env', projectId: 'project', cardId: card.id, worktreePath: '/work/one', branch: 'card/one', port: 4010, pid: null, url: 'http://127.0.0.1:4010/', state: 'ready',
    startedAt: at, readyAt: at, endedAt: null, exitCode: null, output: 'ready', error: null }),
  devEnvironmentAudit: async () => [['profile', 'guided', 'saved'], ['start', 'card-button', 'started'], ['start', 'manual', 'rejected'], ['start', 'manual', 'requested']]
    .map(([kind, source, result], index) => ({ id: String(index), kind, source, outcome: result, at, profileFingerprint: 'f', runId: null })),
  inspectDevEnvironment: async () => inspection,
  adviseDevEnvironment: async () => ({ inspection, candidateId: 'vite', diagnosis: own.seen, nextStep: own.question, evidenceIds: ['e'] }),
  devAccountOverview: async () => ({ accounts: [account('one', 'anna'), account('two', 'ben')], assignment: { cardId: card.id, accountId: 'one', assignedAt: at }, cardRevision: 1 }),
  devAccountSavedLoginStatus: async () => ({ accountId: 'one', savedAt: null, state: 'unavailable' }),
  devAccountSeedConfig: async () => ({ projectId: 'project', service: own.service, environment: 'dev', path: '/api/seed', revision: '1' }),
  lastDevAccountSeedAttempt: async () => ({ id: 's', projectId: 'project', cardId: card.id, provisionerId: 'one', targetId: 'two', state: 'already-exists', at }),
  checkDevAccountSeed: async () => ({ id: 'check', state: 'missing' }),
  probeDevAccount: async () => ({ accountId: 'one', cardId: card.id, origin: 'o', state: 'access-denied', checkedAt: at, detail: '' }),
  bugScenarios: async () => [scenario],
  bugScenarioRuns: async () => [outcome],
  manualRevisions: async () => [revision],
  manualRevisionFiles: async () => ['form.txt'],
  previewManualRevision: async () => merge,
  integrationQueue: async () => [item, { ...item, id: 2, cardId: 'gone', state: 'ready', reason: null }, { ...item, id: 3, cardId: 'gone', state: 'integrated', reason: null, approvalMode: 'automatic', reviewMode: 'queue-unattended' }],
  integrationEvidence: async () => ({ configuredScript: 'verify', test: { ...item, id: 9, scriptName: 'verify', scriptHash: 'h', state: 'interrupted', exitCode: null, outputTail: 'out', startedAt: at, endedAt: at, current: false, queueActivationId: null },
    review: { ...item, reviewedAt: at, current: true } }),
  integrationPolicy: async () => ({ projectId: 'project', mode: 'automatic', updatedAt: at }),
  divergentIntegration: async () => ({ cardId: card.id, path: '/work/merge', branch: 'b', originalSourceHead: hash('a'), targetHead: hash('b'), resultHead: null, conflicts: ['a.ts'], state: 'merging', reason: 'Resolve the listed conflicts, then stage and commit in this integration worktree.' }),
  sessionRunEvidence: async () => ({ projectId: 'project', sessionId: 'run', cardId: card.id, launch, linkedQa: [{ reportId: 'report-one', status: 'failed', endedAt: at, requestedUrl: 'http://127.0.0.1:5173/one', linkedAt: at }] }),
  qaCoverageRoutes: async () => [{ id: 'route', projectId: 'project', cardId: card.id, url: 'http://127.0.0.1:5173/one', viewports: ['desktop', 'tablet'], createdAt: at, cells: [
    { viewport: 'desktop', state: 'stale', report: { id: 'report-one', cardId: card.id, status: 'failed', endedAt: at, pageCheck: 'complete', observationCount: 2 } },
    { viewport: 'tablet', state: 'current', report: { id: 'report-two', cardId: card.id, status: 'passed', endedAt: at, pageCheck: 'partial', observationCount: 0 } }] }],
};
const session: Session = { id: 'run', projectId: 'project', cardId: card.id, agentId: 'author', state: 'exited', startedAt: at, endedAt: at, exitCode: 0, output: '' };
const nothing = () => undefined;

const parts: Record<string, { content: ReactNode; steps: string[]; german: string[] }> = {
  proof: { content: <CardChecks card={card} agents={[agent]} onDraft={nothing} onOpenQa={nothing} />, steps: ['button', '[data-check="proof"]'],
    german: ['Für Kriterium 2 fehlt ein geeigneter verknüpfter Prüfbericht.', 'Beim Öffnen von Karten automatisch prüfen', 'In Auftrag übernehmen'] },
  picture: { content: <CardChecks card={card} agents={[agent]} onDraft={nothing} onOpenQa={nothing} />, steps: ['button', '[data-check="design"]'],
    german: ['Gespeicherte Einschätzung zu diesem Bild. Du entscheidest über die Freigabe.', own.seen, own.question] },
  qa: { content: <CardQaPanel card={card} onCheckDesign={nothing} onOpenDesignOverview={nothing} />, steps: [],
    german: ['Prüfgröße', 'Für diesen Bericht nicht geprüft.', 'Titel, Bildtexte und Breite geprüft, bei den Bildern nur die ersten 200.', '2 von 9 geprüften Bildern haben keinen Bildtext (alt).', 'Gemeinsamer Bild-Review'] },
  preview: { content: <CardDevEnvironmentPanel cardId={card.id} projectId="project" archived={false} onOpenBrowser={nothing} />, steps: ['.card-dev-env-setup button', '.card-dev-env-setup button:nth-of-type(3)'],
    german: ['Vorschlag:', 'Port belegt', 'Agentenvorschlag bestätigt', 'Vite auf einem lokalen Port nur für diese Karte'] },
  compare: { content: <CardDevEnvironmentPanel cardId={card.id} projectId="project" archived={false} onOpenBrowser={nothing} />, steps: ['.card-dev-env-setup button:nth-of-type(2)'],
    german: ['Anders als gespeichert: Programm, Argumente, Seite zum Prüfen, Text, der dort steht.', 'Vite auf einem lokalen Port nur für diese Karte', 'Startbefehl ersetzen'] },
  account: { content: <DevAccountPanel projectId="project" cardId={card.id} />, steps: ['.dev-account-panel summary'],
    german: ['Letzter Versuch: bereits vorhanden', 'Die lokale App muss dort nach Login JSON mit subject und role liefern.'] },
  replay: { content: <CardBugReplayPanel cardId={card.id} archived={false} />, steps: [],
    german: ['2 Schritte', 'Erwartung: ID „filter“ verborgen.', '1 Fehlerhinweis während der Aufnahme: TypeError (Zeile 7).', 'Schritt 2: Ein anderes Element verdeckt den Klickpunkt.'] },
  revision: { content: <ManualRevisionPanel cardId={card.id} />, steps: ['button', '.manual-revision-row .text-button'], german: ['Manuelle Zwischenänderungen', 'Diese manuelle Revision wurde schon übernommen.'] },
  integration: { content: <CardChanges card={card} running={false} round={0} areaRef={null} loading="" snapshot={{ cards: [card], queue: { state: 'paused' } } as unknown as ProjectSnapshot}
    onAdopted={nothing} onOpenCard={nothing} onDraft={nothing} onOpenPart={nothing}>{null}</CardChanges>, steps: [],
    german: ['Diese Karte und das Projekt ändern dieselben Stellen.', 'Vom Agenten lösen lassen', 'Reihenfolge und Regeln · 2 vorgemerkt', 'Branches sind auseinander', 'Ergebnismappe · 1 übernommen, 2 offen', '2 gespeicherte Testläufe'] },
  record: { content: <SessionEvidencePanel sessions={[session]} archived={false} onOpenQa={nothing} />, steps: [],
    german: ['sauber', 'Tokenverbrauch unbekannt', '1 zugeordnete Browser-QA', '2 Auszüge aus dem Projektwissen', 'Weitere CLI-Dateizugriffe wurden nicht erfasst.'] },
  coverage: { content: <QaCoveragePanel snapshot={{ project: { id: 'project' }, cards: [card], columns: [], sessions: [] } as unknown as ProjectSnapshot} onOpenQaReport={nothing} />, steps: [],
    german: ['2 DOM-Hinweise', 'DOM-Prüfung teilweise', 'Nicht gewählt'] },
};

// jsdom has no dialogs of its own.
beforeAll(() => { Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } }); });
afterEach(clearShown);

for (const [name, part] of Object.entries(parts)) {
  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)(`shows ${name} in %s and leaves the words of others alone`, async language => {
    const host = await show(language, studio, part.content);
    for (const step of part.steps) await press(host, step);
    expect(leftInGerman(host, language, checkText, members).join("\n")).toBe("");
    if (language !== 'en') expect(failuresInEnglish(host)).toEqual([]);
    expect(pieces(host).length).toBeGreaterThan(5);
  });

  it(`keeps the German wording of ${name}`, async () => {
    const host = await show('de', studio, part.content);
    for (const step of part.steps) await press(host, step);
    for (const words of part.german) expect(host.textContent).toContain(words);
    expect(failuresInEnglish(host)).toEqual([]);
  });
}

it('translates the question for the agent the same way as on the page', async () => {
  const onDraft = vi.fn();
  const host = await show('en', studio, <CardChecks card={card} agents={[agent]} onDraft={onDraft} onOpenQa={nothing} />);
  await press(host, 'button');
  await press(host, '[data-check="proof"]');
  const send = [...host.querySelectorAll('button')].find(button => button.textContent!.includes(checkText.text('en', 'In Auftrag übernehmen')))!;
  await act(async () => {
    const agents = host.querySelector<HTMLSelectElement>('.card-check-draft select')!;
    agents.value = agent.id;
    agents.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => { send.click(); });
  expect(onDraft.mock.lastCall?.[0]).toContain('Which current browser QA report can you link to criterion 2?');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('names the kinds of project knowledge a run received in %s', async language => {
  const host = await show(language, studio, <SessionEvidencePanel sessions={[session]} archived={false} onOpenQa={nothing} />);
  const kinds = [...host.querySelectorAll('dd > div')].map(line => line.textContent!.trim().split(' #')[0]);
  expect(kinds).toEqual([memoryText.text(language, 'Notiz'), memoryText.text(language, 'Entscheidung')]);
});
