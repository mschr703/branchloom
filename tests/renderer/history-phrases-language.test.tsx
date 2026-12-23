// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ChangelogReport, ChangelogView, changelogMarkdown } from '../../src/renderer/components/ChangelogView';
import { ProjectStaticPreviewPanel } from '../../src/renderer/components/ProjectStaticPreviewPanel';
import { QueueResultsPanel } from '../../src/renderer/components/QueueResultsPanel';
import { TeamChangelogView } from '../../src/renderer/components/TeamChangelogView';
import { historyIn, historyText } from '../../src/renderer/components/history-phrases-language';
import type { ProjectChangelog } from '../../src/shared/changelog';
import type { QueueResults } from '../../src/shared/queue-results';
import { clearShown, leftInGerman, openAll, pieces, press, show } from './shown-language';

const at = (hour: number) => `2026-03-04T${String(hour).padStart(2, '0')}:00:00.000Z`;
const hash = (letter: string) => letter.repeat(40);
// Members wrote these words, not the interface. The commit subject even matches a phrase of the interface.
const own = { title: 'Größe wählen', column: 'Prüfung läuft', passage: 'Die Liste ist fertig geprüft.', subject: 'Überschrift kürzen', person: 'Jörg' };
const members = Object.values(own);
const run = { id: 'run-one', cardId: 'abcdef-card', cardTitle: own.title, agentName: 'Author', origin: 'queue', state: 'exited', exitCode: 0, startedAt: at(6), endedAt: at(7), lastOutputAt: null } as const;
const receipt = { cardId: run.cardId, cardTitle: own.title, integratedAt: at(9), integratedHead: hash('a'), targetBranch: 'main', approvalMode: 'manual', headPresence: 'present',
  review: { reviewedAt: at(8), matchesSnapshot: true }, test: { scriptName: 'verify', state: 'passed', exitCode: 0, matchesSnapshot: true } } as const;
const codex = (id: string, change: object) => ({ id, cardId: run.cardId, cardTitle: own.title, sessionId: run.id, agentName: 'Author', observedAt: at(7), ...change });
const report = {
  projectId: 'project', period: 'day', since: at(0), until: at(12), checkedAt: at(12), state: 'ready', head: hash('a'), moreAvailable: true, morePushesAvailable: true, scope: 'saved-worktrees',
  checkedWorktrees: 2, issues: [{ cardId: null, cardTitle: null, reason: 'Nur 20 von 24 gespeicherten Karten-Worktrees wurden geprüft.' }],
  commits: [
    { hash: hash('a'), committedAt: at(10), subject: own.subject, authorName: own.person, sources: [{ kind: 'project-head' }], fileCount: 3,
      files: [{ path: 'src/a.ts', additions: 2, deletions: 1 }, { path: 'src/b.png', additions: null, deletions: null }],
      linkedRuns: [{ sessionId: run.id, agentId: null, agentName: 'Author', cardId: run.cardId, cardTitle: own.title }] },
    { hash: hash('b'), committedAt: at(9), subject: own.subject, authorName: null, sources: [{ kind: 'card-worktree', cardId: run.cardId, cardTitle: own.title, branch: null }] },
  ],
  pushReceipts: [{ hash: hash('a'), pushedAt: at(11), targetRef: 'origin/main' }, { hash: hash('c'), pushedAt: at(5), targetRef: 'origin/side' }],
  qaObservations: ['passed', 'failed', 'error'].map((status, index) => ({ id: 'qa-' + index, cardId: run.cardId, cardTitle: own.title, status, endedAt: at(8), checkoutState: ['clean', 'dirty', 'unavailable'][index], checkoutHead: null })), qaTotal: 5,
  reviewActivity: [{ cardId: run.cardId, cardTitle: own.title, count: 1, lastAt: at(8) }], reviewTotal: 4,
  cardEvents: [{ id: 'one', cardId: run.cardId, cardTitle: own.title, kind: 'moved', fromColumnName: null, toColumnName: own.column, occurredAt: at(6), passage: own.passage },
    { id: 'two', cardId: run.cardId, cardTitle: own.title, kind: 'completed', occurredAt: at(5) }, { id: 'three', cardId: run.cardId, cardTitle: own.title, kind: 'reopened', occurredAt: at(3) }], cardEventTotal: 6,
  codexEvents: [codex('a', { kind: 'turn-started' }), codex('b', { kind: 'turn-completed' }), codex('c', { kind: 'command-started' }), codex('d', { kind: 'command-finished', exitCode: 1 }),
    codex('e', { kind: 'command-finished' }), codex('f', { kind: 'file-change', fileCount: 2 }), codex('g', { kind: 'error' })], codexEventTotal: 9,
  agentRuns: [run, { ...run, id: 'run-two', state: 'running', exitCode: null, endedAt: null, lastOutputAt: at(11), origin: 'workflow' }, { ...run, id: 'run-three', state: 'stopped', exitCode: null, origin: 'direct' },
    { ...run, id: 'run-four', state: 'failed', exitCode: 3 }, { ...run, id: 'run-five', state: 'exited', exitCode: null }], agentRunTotal: 9,
  integrationReceipts: [receipt, { ...receipt, cardId: 'b', headPresence: 'missing', approvalMode: null, integratedHead: null, review: null, reviewMode: 'queue-unattended', test: null },
    { ...receipt, cardId: 'c', headPresence: 'unverifiable', approvalMode: 'automatic', review: { reviewedAt: at(8), matchesSnapshot: false }, test: { ...receipt.test, matchesSnapshot: false } }], integrationTotal: 5,
} as unknown as ProjectChangelog;
const quiet = { ...report, head: null, state: 'no-commits', scope: 'head', issues: [], commits: [], pushReceipts: undefined, moreAvailable: false, morePushesAvailable: false, qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0, cardEvents: [],
  cardEventTotal: 0, codexEvents: [], codexEventTotal: 0, agentRuns: [], agentRunTotal: 0, integrationReceipts: [], integrationTotal: 0 } as unknown as ProjectChangelog;
const pending = { id: 1, cardId: run.cardId, state: 'blocked', reason: 'Branches sind auseinander' };
const queueItem = { cardId: run.cardId, cardTitle: own.title, workflowId: 'flow', workflowName: 'Route', activationId: 'start-one', updatedAt: at(9), lastSession: { id: run.id, state: 'exited', exitCode: 0 }, status: 'done',
  routeApprovals: [{ stepIndex: 0, activationId: 'start-one' }], test: { id: 4, scriptName: 'verify', state: 'stale', endedAt: at(8), sourceHead: hash('a'), targetHead: hash('b'), queueActivationId: 'start-one' },
  review: { sourceHead: hash('a'), targetHead: hash('b'), reviewedAt: at(8), matchesSavedIntegration: false }, agentReview: { sourceHead: hash('a'), targetHead: hash('b'), sessionId: 'review', agentName: 'Reviewer', model: null, matchesSavedIntegration: true },
  qa: { id: 'qa-one', status: 'error', pageCheck: 'complete', viewportWidth: 390, viewportHeight: 844, endedAt: at(8) }, autoQa: { id: 'auto', testId: 4, reportId: 'qa-one', activationId: 'start-one', sourceHead: hash('a'), checkedAt: at(8) },
  integration: { id: 7, state: 'integrated', sourceHead: hash('a'), integratedHead: hash('b'), targetBranch: 'main', approvalMode: 'automatic', reviewMode: 'queue-unattended' } };
const counts = { done: 1, 'needs-attention': 1, running: 1, skipped: 1, pending: 1 };
const results = { projectId: 'project', total: 120, truncated: true, latestTruncated: true, counts, latestItems: [queueItem, ...(['needs-attention', 'running', 'skipped', 'pending'] as const).map((status, index) => ({ ...queueItem, workflowId: 'w' + index, status, lastSession: null, routeApprovals: [], test: null, review: null, agentReview: null, qa: null, autoQa: null, integration: null }))], items: [queueItem],
  latestActivation: { id: 'start-one', startedAt: at(6), endedAt: at(9), endState: 'paused', endReason: 'Workflow-Start fehlgeschlagen: spawn failed', runUntil: at(12), continueBlocked: true, total: 5, counts } } as unknown as QueueResults;
const team = { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'member' };
const preview = { projectId: 'project', head: hash('a'), fileCount: 1, createdAt: at(9), url: 'http://127.0.0.1:1/' };
const failing = (text: string) => () => Promise.reject(new Error(`Error invoking remote method 'x': Error: ${text}`));
const base = { listMilestones: async () => [], integrationQueue: async () => [pending], onSessionEvent: () => () => {}, projectStaticPreviewStatus: async () => null,
  projectStaticPreviewAvailability: async () => ({ head: null, available: false, reason: 'Keine index.html im Projektstamm des aktuellen Git-Stands.' }), integrationResultFolder: async () => ({ projectId: 'project', omittedCount: 0, omittedHistoryCount: 0, entries: [], history: [] }) };
const noop = () => {};
const reportView = (result: ProjectChangelog, items: unknown[] | null = [pending], extra: object = {}) =>
  <ChangelogReport result={result} integrationItems={items as never} cardTitles={[{ id: run.cardId, title: own.title }]} onOpenCard={noop} onOpenSession={noop} onOpenQaReport={noop} {...extra} />;

const areas: Record<string, (language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru') => Promise<HTMLElement>> = {
  'the full history': async language => { const host = await show(language, base, reportView(report)); await press(host, '.cl-feed > .cl-more'); return host; },
  'an empty history': language => show(language, base, reportView(quiet, null)),
  'a history without open integrations': language => show(language, base, reportView({ ...quiet, state: 'no-repository' } as ProjectChangelog, [])),
  'a commit': async language => { const host = await show(language, base, reportView(report)); await press(host, `[data-commit="${hash('a')}"]`); return host; },
  'a push': async language => { const host = await show(language, base, reportView(report)); await press(host, `[data-push="${hash('c')}"]`); return host; },
  'a run': async language => { const host = await show(language, base, reportView(report)); await press(host, '[data-run]'); return host; },
  'a history that cannot be read': language => show(language, { ...base, projectChangelog: failing('Git-Changelog konnte nicht gelesen werden.') }, <ChangelogView projectId="project" />),
  'the static preview': language => show(language, { ...base, projectStaticPreviewStatus: async () => ({ ...preview, state: 'head-changed' }) }, <ProjectStaticPreviewPanel projectId="project" head={hash('a')} />),
  'the latest queue start': language => show(language, base, <QueueResultsPanel results={results} error={null} onRetry={noop} />),
  'team history without evidence': language => show(language, { teamWorkspace: async () => ({ member: { id: 'member', workspaceId: 'workspace', revokedAt: null }, projects: [{ id: 'project', canStartAgent: false }] }),
    teamBoard: async () => ({ cards: [], recentMemberRuns: [], observedAt: at(9), truncated: true }), reviewBaseHistory: failing('x'), teamManagerCoordination: failing('x'), teamAgentSetup: failing('x') }, <TeamChangelogView {...team} onOpenCard={noop} />),
};

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= noop; HTMLDialogElement.prototype.close ??= noop; });
afterEach(clearShown);

it.each(Object.keys(areas).flatMap(area => (['en', 'fr', 'zh-CN', 'ru'] as const).map(language => [area, language] as const)))('%s speaks %s', async (area, language) => {
  const host = await areas[area]!(language);
  expect(pieces(host).length).toBeGreaterThan(3);
  expect(leftInGerman(host, language, historyText, members)).toEqual([]);
});

it('keeps the German wording and every word of the members', async () => {
  const host = await areas['the full history']!('de');
  const text = host.textContent!;
  for (const words of ['Woran Agenten gearbeitet haben', 'Ein beendeter Lauf ist noch keine übernommene Änderung.', `von „unbekannt“ nach „${own.column}“ verschoben`, own.passage, 'Branches sind auseinander']) expect(text).toContain(words);
  await clearShown();
  const english = (await areas['the full history']!('en')).textContent!;
  for (const words of [own.title, own.column, own.passage, own.subject, own.person]) expect(english).toContain(words);
  expect(english).not.toContain('unbekannt');
  expect(english).toContain('moved from “unknown” to “Prüfung läuft” · confirmed by a person from the card text: “Die Liste ist fertig geprüft.” · no agent run, no check');
});

it('says that a new card was created in its column, not that it moved from there', async () => {
  const [event] = report.cardEvents!;
  const created = { ...report, cardEvents: [{ ...event!, fromColumnName: own.column, toColumnName: own.column, passage: own.passage }] };
  expect((await show('de', base, reportView(created))).textContent).toContain(`in „${own.column}“ angelegt · von einer Person`);
  await clearShown();
  expect((await show('en', base, reportView(created))).textContent).toContain(`created in “${own.column}” · confirmed by a person`);
  expect(historyIn('fr').message(`In „${own.column}“ angelegt · von einer Person nach dem Kartentext bestätigt: „${own.passage}“ · kein Agentenlauf, keine Prüfung`))
    .toBe(`Créée dans «\u00a0${own.column}\u00a0» · confirmé par une personne d’après le texte de la carte\u00a0: «\u00a0${own.passage}\u00a0» · ni exécution d’agent, ni vérification`);
});

it('never translates a commit subject, even if the interface knows the same words', async () => {
  const subject = 'Zielstand erreicht';
  const pushed = { ...report, commits: [{ ...report.commits[0]!, subject }], pushReceipts: [{ hash: hash('a'), pushedAt: at(11), targetRef: 'origin/main', mainUpdate: { baseHash: hash('b'), commits: [{ ...report.commits[0]!, subject }], pushedBy: null } }] } as unknown as ProjectChangelog;
  const host = await show('en', base, reportView(pushed));
  expect(host.querySelector('.changelog-event-push')!.textContent).toContain(subject);
  expect(host.querySelector('.changelog-event-push')!.textContent).toContain('Push to origin/main');
});

it('copies the report in the language of the interface and leaves the German one alone', () => {
  const german = changelogMarkdown(report);
  expect(changelogMarkdown(report, historyIn('de'))).toBe(german);
  const english = changelogMarkdown(report, historyIn('en'));
  expect(english).toContain('## Work by card');
  expect(english.split('\n')).toHaveLength(german.split('\n').length);
  const rest = members.reduce((text, word) => text.replaceAll(word, ''), english);
  expect(rest.split('\n').filter(line => /[äöüßÄÖÜ„]| (und|nicht|keine|wurde) /.test(line))).toEqual([]);
});
