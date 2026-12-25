// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { CardDisclosurePanel } from '../../src/renderer/components/CardDisclosurePanel';
import { TeamCoordinationPanel } from '../../src/renderer/components/TeamCoordinationPanel';
import { TeamHandoffPreview } from '../../src/renderer/components/TeamHandoffPreview';
import { ownResultText } from '../../src/renderer/components/own-result-language';
import { OwnResultNotice, TeamMemberResultPreview, type HandoverRights } from '../../src/renderer/components/TeamMemberResultPreview';
import { TeamMemberReviewInbox } from '../../src/renderer/components/TeamMemberReviewInbox';
import { TeamMemberReviewRoutePanel } from '../../src/renderer/components/TeamMemberReviewRoutePanel';
import { TeamPlanBundleComposer } from '../../src/renderer/components/TeamPlanBundleComposer';
import { teamWorkText } from '../../src/renderer/components/team-work-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { memberResult } from '../../src/renderer/member-result-failures';
import type { CardDisclosureCheck } from '../../src/shared/card-disclosure';
import type { TeamCoordinationGroup, TeamCoordinationSnapshot } from '../../src/shared/team-coordination';
import { TEAM_RUN_READY } from '../../src/shared/team-run-gate';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import { clearShown, failuresInEnglish, leftInGerman, openAll, press, show } from './shown-language';
import { TEAM_BASE_GROUPED } from '../../src/shared/team-card-base';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const id = (n: number) => n.toString().padStart(8, '0') + '-0000-4000-8000-000000000001';
const scope = { workspaceId: id(1), projectId: id(2) }, cardId = id(6), partner = id(7), runId = id(8), transferId = id(9), stamp = '2026-03-10T09:00:00Z';
const base = 'a'.repeat(40), head = 'b'.repeat(40), print = 'c'.repeat(64);
const members = ['Größen zuordnen', 'Beete für März', 'Übersicht der Beete', 'Jörg', 'Vorschläge', 'größen'];
const offline = 'Coordinator is unavailable.';

afterEach(async () => { vi.useRealTimers(); await clearShown(); });

const rest = (host: HTMLElement, language: Language) => [...leftInGerman(host, language, teamWorkText, members), ...(language === 'en' ? [] : failuresInEnglish(host))];
const pressText = async (host: HTMLElement, language: LanguagePreference, wording: Parameters<typeof teamWorkText.text>[1], ...values: (string | number)[]) => {
  const label = teamWorkText.text(language, wording, ...values);
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  if (!button) throw new Error(`Nothing to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
};
async function choose(host: HTMLElement, index: number, value: string) {
  const select = host.querySelectorAll('select')[index]!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
}

const group: TeamCoordinationGroup = { id: id(5), revision: 3, updatedAt: stamp, stale: false, agreement: 'Übersicht der Beete',
  cards: [{ id: cardId, title: members[0]!, active: true, changed: false }, { id: partner, title: members[1]!, active: true, changed: false }],
  messages: [{ id: 'q', cardId: partner, runId, createdAt: stamp, text: 'Größen zuordnen?', replyTo: null, kind: 'question' }] };
const cards = [{ id: cardId, title: members[0]!, planningArea: 'Beete für März' }, { id: partner, title: members[1]!, planningArea: 'Beete für März' }, { id: id(12), title: 'Größen zuordnen und messen' }];
const agreement = (saved: TeamCoordinationGroup | null, more: object = {}) => {
  const snapshot: TeamCoordinationSnapshot = { ...scope, cardId, canManage: true, group: saved };
  return { teamCoordination: async () => snapshot, saveTeamCoordination: async () => snapshot, postTeamCoordination: async () => undefined, ...more };
};
const Agreement = (props: Partial<ComponentProps<typeof TeamCoordinationPanel>>) => <TeamCoordinationPanel {...scope} cardId={cardId} cards={cards} {...props} />;

it.each(languages)('shows an agreement, its editor and what stops it in %s', async language => {
  for (const saved of [group, { ...group, stale: true, cards: [group.cards[0]!, { ...group.cards[1]!, changed: true }], check: { kind: 'json-fields' as const, mappingCardId: cardId, mappingFile: 'map.json', recordsCardId: partner, recordsFile: 'beds.json' } }]) {
    const host = await show(language, agreement(saved), <Agreement />);
    expect(rest(host, language)).toEqual([]);
    await pressText(host, language, 'Absprache bearbeiten');
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
  const empty = await show(language, agreement(null), <Agreement />);
  expect(rest(empty, language)).toEqual([]);
  await pressText(empty, language, 'Karten verbinden');
  expect(rest(empty, language)).toEqual([]);
  expect(empty.textContent).toContain('Beete für März');
});

it.each(languages)('says in %s that a card is gone and that a text is hidden', async language => {
  const gone: TeamCoordinationGroup = { ...group, stale: true, agreement: '[Inhalt ausgeblendet]', cards: [group.cards[0]!, { id: partner, title: 'Karte entfernt', active: false, changed: true }],
    messages: [{ ...group.messages[0]!, text: '[Inhalt ausgeblendet]' }] };
  const host = await show(language, agreement(gone), <Agreement />);
  expect(rest(host, language)).toEqual([]);
  expect(host.querySelector('.team-coordination-agreement')?.textContent).toBe(teamWorkText.text(language, '[Inhalt ausgeblendet]'));
  expect(host.querySelector('.team-coordination-members')?.textContent).toContain(teamWorkText.text(language, 'Karte entfernt'));
});

it.each(languages)('says in %s why an agreement was not saved', async language => {
  for (const [reason, wording] of [[offline, 'Bestätigung fehlt. Prüfe nach dem Verbinden, ob deine Änderung angekommen ist.'], ['Team coordination contains sensitive content.', 'Entferne vertrauliche Angaben vor dem Teilen.'],
    ['Team coordination is locked by an active run.', 'Warte auf das Ende der beteiligten Agentenläufe.'],
    [TEAM_BASE_GROUPED, 'Eine der Karten hat eine eigene Basis. In einer Absprache starten alle Karten vom selben Stand.'], ['else', 'Änderung nicht bestätigt. Prüfe den Teamstand und ob eine Karte schon zu einer anderen Absprache gehört.']] as const) {
    const host = await show(language, agreement(group, { saveTeamCoordination: async () => { throw new Error(reason); } }), <Agreement />);
    await pressText(host, language, 'Gruppe trennen');
    expect(rest(host, language)).toEqual([]);
    await pressText(host, language, 'Trennung bestätigen');
    expect(host.textContent).toContain(teamWorkText.text(language, wording));
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

const hosted = { ...scope, name: 'Garden', coordinatorUrl: 'http://127.0.0.1:5000', defaultMemberAccess: 'none', members: [{ id: id(3), workspaceId: scope.workspaceId, displayName: 'Jörg',
  role: 'developer', roleRevision: 0, projectAccess: 'edit', extraCapabilities: [], revokedAt: null }] } as unknown as ComponentProps<typeof TeamMemberReviewInbox>['hosted'];
const manifest = { protocolVersion: 1 as const, ...scope, cardId, runId, memberId: id(3), deviceId: id(4), transferId, baseCommit: base, headCommit: head, bundleBytes: 2048, bundleSha256: print, changedPaths: ['src/beds.ts'], createdAt: stamp };
const received = { state: 'quarantined' as const, receivedAt: stamp, manifest };
const diff = { transferId, cardId, baseCommit: base, headCommit: head, hostHeadNow: base, hostRelation: 'at-base', fingerprint: print, scope: 'base', ignoreWhitespace: false, from: base, commits: 2, complete: true,
  head: { commit: head, subject: 'Water the beds', at: stamp }, files: [{ path: 'src/beds.ts', status: 'modified', added: 1, removed: 0, hidden: 0, lines: [{ kind: 'added', text: 'new', oldLine: null, newLine: 1 }] }] };
const queued = { id: 8, projectId: scope.projectId, cardId, sourceKind: 'member-transfer', transferId, manifestSha256: print, targetBranch: 'main', sourceHead: head, targetHead: base, cardFingerprint: print, previewToken: print,
  state: 'ready', reason: null, createdAt: stamp, updatedAt: stamp, integratedHead: null, approvalMode: null };
const test = { state: 'passed', current: true, exitCode: 0, sourceHead: head, targetHead: base, scriptHash: print, outputTail: '1 passed' };
const script = { scriptName: 'test', scriptBody: 'vitest run', preScript: 'node a.js', postScript: 'node b.js', scriptHash: print, sourceHead: head, targetHead: base, transferId };
const inbox = (items: object[], evidence: object = { configuredScript: null, review: null, test: null }, more: object = {}) => ({ hostedTeamMemberReceipts: async () => [received], openHostedTeamMemberReview: async () => ({ transferId, hostAdvancedSinceBase: false, reviewPath: 'C:\\reviews\\beds' }),
  previewHostedTeamMemberReviewDiff: async () => diff, integrationQueue: async () => items, integrationEvidence: async () => evidence, previewIntegrationTestScript: async () => script, ...more });
const Inbox = () => <TeamMemberReviewInbox hosted={hosted} board={{ cards: [{ id: cardId, title: members[0] }] } as unknown as CollaborativeTeamBoard} />;

it.each(languages)('shows a received result from the diff to the integration in %s', async language => {
  const review = { current: true }, stale = { ...test, current: false };
  for (const [items, evidence, more] of [
    [[], undefined, {}], [[{ ...queued, transferId: id(30) }], undefined, {}], [[{ ...queued, state: 'queued' }], undefined, {}], [[{ ...queued, state: 'integrating' }], undefined, {}], [[{ ...queued, state: 'integrated' }], undefined, {}],
    [[{ ...queued, state: 'blocked', reason: 'The host checkout has local work or an active operation.' }], undefined, {}], [[queued], undefined, {}],
    [[queued], { configuredScript: 'test', review, test }, {}], [[queued], { configuredScript: 'test', review, test: { ...test, state: 'failed' } }, {}], [[queued], { configuredScript: 'test', review: { current: false }, test: stale }, {}],
    [[queued], { configuredScript: 'test', review, test: { ...stale, state: 'running' } }, { previewIntegrationTestScript: async () => { throw new Error('The npm lifecycle scripts must be strings.'); } }],
    [[], undefined, { previewHostedTeamMemberReviewDiff: async () => ({ ...diff, hostRelation: 'diverged', files: [] }) }], [[], undefined, { previewHostedTeamMemberReviewDiff: async () => ({ ...diff, hostRelation: 'advanced' }) }],
    [[], undefined, { previewHostedTeamMemberReviewDiff: async () => { throw new Error('The imported member result does not match its receipt.'); } }],
    [[], undefined, { openHostedTeamMemberReview: async () => { throw new Error('Existing review checkout has local changes.'); } }],
  ] as [object[], object | undefined, object][]) {
    const host = await show(language, inbox(items, evidence, more), <Inbox />);
    await press(host, '.team-member-review-main button');
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).toContain('Größen zuordnen');
    await clearShown();
  }
});

it('says in German why a received result cannot be opened', async () => {
  const host = await show('de', inbox([], undefined, { openHostedTeamMemberReview: async () => { throw new Error("Error invoking remote method 'x': Error: Existing review checkout has local changes."); } }), <Inbox />);
  await press(host, '.team-member-review-main button');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Im Review-Checkout gibt es lokale Änderungen.');
});

const local = { runId, cardId, baseCommit: base, headCommit: head, branch: null, commitCount: 1, commits: [], commitsTruncated: true, changedPaths: ['src/beds.ts'], pathsTruncated: true, blockers: [], eligibleForContentReview: true };
const changed = { scope: 'base', ignoreWhitespace: false, runId, cardId, baseCommit: base, headCommit: head, open: null, from: base, head: { commit: head, subject: 'Beete für März', at: stamp }, fingerprint: print,
  files: [{ path: 'src/beds.ts', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] };

it.each(languages)('shows the own result and its way to the owner in %s', async language => {
  const blockers = ['The result has no commits after the reserved Git base.', 'Symbolic links are not supported for member result transfer.'];
  const rights: HandoverRights = { owner: members[3]!, mayShare: true, noPickup: false, offline: false };
  const studio = (more: object = {}) => ({ pendingTeamMemberResultShare: async () => null, previewTeamMemberResult: async () => local, previewOwnResultDiff: async () => changed, prepareTeamMemberResultShare: async () => manifest, sendTeamMemberResultShare: async () => received,
    cancelTeamMemberResultShare: async () => undefined, openTeamMemberWorktree: async () => null, ...more });
  const left = (host: HTMLElement) => [...leftInGerman(host, language, ownResultText, members), ...(language === 'en' ? [] : failuresInEnglish(host))];
  const open = (more: object = {}, less: Partial<HandoverRights> = {}) => { localStorage.clear(); return show(language, studio(more), <><OwnResultNotice runId={runId} rights={{ ...rights, ...less }} open={false} onOpen={() => undefined} />
    <TeamMemberResultPreview {...scope} cardId={cardId} runId={runId} rights={{ ...rights, ...less }} active /></>); };
  const wait = async () => { await act(async () => undefined); };
  const pressOwn = async (host: HTMLElement, wording: Parameters<typeof ownResultText.text>[1], ...values: string[]) => {
    const label = ownResultText.text(language, wording, ...values);
    await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label)!.click());
  };
  for (const [more, less] of [[{}, { noPickup: true }], [{}, { mayShare: false }], [{}, { offline: true }], [{ previewOwnResultDiff: async () => ({ ...changed, files: [] }) }], [{ previewTeamMemberResult: async () => ({ ...local, blockers, eligibleForContentReview: false }) }],
    [{ previewTeamMemberResult: async () => { throw new Error(offline); } }], ...[true, false].map(more => [{ previewTeamMemberResult: async () => ({ ...local, open: { paths: ['a', 'b'], more, seen: head } }) }] as [object])] as [object, Partial<HandoverRights>?][]) {
    const host = await open(more, less); await wait();
    expect(left(host)).toEqual([]);
    await clearShown();
  }
  for (const owner of [members[3]!, null]) {
    const host = await open({}, { owner }); await wait();
    const found = left(host);
    await pressOwn(host, 'Ordner öffnen'); found.push(...left(host));
    await (owner ? pressOwn(host, 'An {0} senden', owner) : pressOwn(host, 'Zum Übernehmen bereitlegen')); found.push(...left(host));
    expect(host.querySelector('.adoption-done')).not.toBeNull();
    expect(found).toEqual([]);
    await clearShown();
  }
  const stuck = await open({ sendTeamMemberResultShare: async () => { throw new Error(offline); } }); await wait();
  await pressOwn(stuck, 'An {0} senden', members[3]!);
  expect(left(stuck)).toEqual([]);
  expect(stuck.textContent).not.toContain(offline);
  await clearShown();
  const moved = await open({ prepareTeamMemberResultShare: async () => { throw new Error('The local result changed after inspection. Inspect it again before sharing.'); } }); await wait();
  await pressOwn(moved, 'An {0} senden', members[3]!);
  expect(left(moved)).toEqual([]);
});

it.each(languages)('shows the review rule in %s', async language => {
  const target = { projectId: scope.projectId, workspaceId: scope.workspaceId, memberId: id(3) }, columns = { sourceColumnId: 'a', targetColumnId: 'b' };
  for (const [read, props] of [[async () => ({ ...target, enabled: false, revision: 0, columns }), {}], [async () => ({ ...target, enabled: true, revision: 1, columns }), {}], [async () => ({ ...target, enabled: true, revision: 1, columns: null }), {}],
    [async () => { throw new Error('Coordinator request failed (HTTP 404).'); }, {}], [async () => { throw new Error(offline); }, {}], [async () => null, { offline: true }]] as [() => Promise<unknown>, object][]) {
    const host = await show(language, { teamMemberReviewRoute: read, saveTeamMemberReviewRoute: async () => { throw new Error(offline); } }, <TeamMemberReviewRoutePanel {...target} {...props} />);
    expect(rest(host, language)).toEqual([]);
    const change = [...host.querySelectorAll('button')].find(button => !button.disabled);
    if (change) { await act(async () => change.click()); expect(rest(host, language)).toEqual([]); }
    await clearShown();
  }
});

const sketch = { projectId: scope.projectId, revision: 1, nodes: ['a', 'b'].map((node, index) => ({ id: node, title: members[index], description: 'Vorschläge', revision: 2, planState: 'draft', shape: index ? 'step' : 'card', reference: null })),
  edges: [{ id: 'edge', sourceId: 'a', targetId: 'b', label: 'Beete für März', revision: 3, planState: 'draft', cardId: null }] } as unknown as TeamWhiteboardSnapshot;
const columns = { columns: [{ id: 'todo', name: 'To Do' }], cards: [{ id: 'known', columnId: 'todo', title: 'Übersicht der Beete' }] } as unknown as CollaborativeTeamBoard;
const planned = (input: { sourceExistingCardId?: string }) => ({ ...input, source: { nodeId: 'a', revision: 2, title: members[0], description: 'Vorschläge', targetColumnId: 'todo' }, target: { nodeId: 'b', revision: 2, title: members[1], description: 'Vorschläge', targetColumnId: 'todo' },
  edge: { id: 'edge', revision: 3, sourceId: 'a', targetId: 'b', label: 'Beete für März' }, previewToken: 'checked' });
const Composer = ({ snapshot = sketch, accept = true }: { snapshot?: TeamWhiteboardSnapshot; accept?: boolean }) => <TeamPlanBundleComposer {...scope} snapshot={snapshot} board={columns} selectedIds={['a', 'b']} canAccept={accept} canPropose={!accept} unavailable={false}
  onApplied={async () => {}} onPendingChange={() => {}} />;
async function plan(language: Language, studio: object, dependency: string, accept = true) {
  const host = await show(language, { previewTeamPlanBundle: async (input: object) => planned(input), ...studio }, <Composer accept={accept} />);
  await choose(host, 0, 'edge');
  const left = rest(host, language);
  for (const [index, select] of [...host.querySelectorAll('select')].entries()) if ([...select.options].some(option => option.value === 'todo')) await choose(host, index, 'todo');
  await choose(host, host.querySelectorAll('select').length - 1, dependency);
  await pressText(host, language, 'Planvorschau prüfen');
  expect([...left, ...rest(host, language)]).toEqual([]);
  return host;
}

it.each(languages)('plans two boxes together in %s', async language => {
  for (const dependency of ['none', 'source-before-target', 'target-before-source']) {
    const host = await plan(language, {}, dependency);
    expect(host.textContent).toContain('Größen zuordnen');
    await clearShown();
  }
  const answer = async (input: object & { mutationId: string }) => ({ request: { requestMutationId: input.mutationId, preview: { ...planned(input) } }, repeated: false });
  for (const [accept, button] of [[true, 'Beide Aufgaben übernehmen'], [false, 'Zur Admin-Prüfung einreichen']] as const) {
    const done = await plan(language, { acceptTeamPlanBundle: answer, submitTeamPlanBundle: answer }, 'none', accept);
    await pressText(done, language, button);
    expect(rest(done, language)).toEqual([]);
    expect(done.querySelector('[role=alert]')).toBeNull();
    await clearShown();
  }
  for (const [reason, hint] of [['Whiteboard object changed. Reload before retrying.', 'Stand neu laden und eine neue Vorschau prüfen.'], [offline, 'Der Ausgang ist unklar. Prüfe die Anträge und sende bei Bedarf mit derselben Anfrage-ID erneut.']] as const) {
    const failed = await plan(language, { acceptTeamPlanBundle: async () => { throw new Error(reason); } }, 'none');
    await pressText(failed, language, 'Beide Aufgaben übernehmen');
    expect(failed.querySelector('[role=alert]')?.textContent).toBe(`${teamWorkText.message(language, reason)} ${teamWorkText.text(language, hint)}`);
    expect(rest(failed, language)).toEqual([]);
    await clearShown();
  }
  const loose = await show(language, {}, <Composer snapshot={{ ...sketch, edges: [] }} />);
  expect(rest(loose, language)).toEqual([]);
});

it.each(languages)('shows the handoff for the next run in %s', async language => {
  const gate = { cardId, canStart: true, dependencies: [{ prerequisiteCardId: partner, source: 'manual' as const, status: 'member' as const, runId, detail: TEAM_RUN_READY.member }] };
  const note = { id: id(14), cardId: partner, runId, kind: 'note' as const, replyTo: null, text: 'Vorschläge '.repeat(60), createdAt: stamp };
  const saved = { ...group, messages: [note] };
  const view = { projectId: scope.projectId, cardId, groupId: group.id, groupRevision: group.revision, messageCount: 1, lastMessageId: note.id, state: 'ready', entries: [] };
  const views: object[] = [...(['blocked', 'stale', 'unbound', 'idle'] as const).map(state => ({ ...view, state, entries: [{ cardId: partner, status: 'missing' }] })),
    ...(['missing', 'older', 'blocked', 'outside'] as const).map(status => ({ ...view, entries: [{ cardId: partner, status }] })),
    ...[runId, null].map(run => ({ ...view, entries: [{ cardId: partner, status: 'current', runId: run, messageId: note.id, createdAt: stamp, limit: 80, characters: 80 }] })), { ...view, groupRevision: 9 }];
  for (const read of [...views.map(value => async () => value), async () => { throw new Error(offline); }]) {
    const host = await show(language, { teamHandoffPreview: read }, <TeamHandoffPreview {...scope} cardId={cardId} expectedMemberId={id(3)} gate={gate} group={saved} onOpenCard={() => {}} />);
    await press(host, '.team-handoff-toggle');
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

it.each(languages)('shows the local check for confidential content in %s', async language => {
  const found = (state: 'clear' | 'warning' | 'incomplete', scannedBlobs: number): CardDisclosureCheck => ({ state, scannedBlobs, cardId, fingerprint: print, sourceHead: head, targetHead: base, checkedAt: stamp,
    findings: state === 'clear' ? [] : (['credential', 'sensitive-path', 'metadata', 'unreadable'] as const).map(category => ({ category, count: 2 })) });
  const results: (CardDisclosureCheck | undefined)[] = [undefined, found('clear', 1), found('warning', 3), found('incomplete', 7), ...(['unavailable', 'busy', 'stale', 'failed', 'cancelled'] as const).map(state => ({ state }))];
  const Panel = ({ paused = false }: { paused?: boolean }) => <CardDisclosurePanel projectId={scope.projectId} cardId={cardId} paused={paused} />;
  for (const result of results) {
    const host = await show(language, { cardDisclosureMonitor: async () => ({ enabled: true, pending: false, result }), setDisclosureMonitorEnabled: async () => { throw new Error(offline); }, checkCardDisclosure: () => new Promise(() => {}), stopCardDisclosure: () => new Promise(() => {}) }, <Panel />);
    expect(rest(host, language)).toEqual([]);
    await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await openAll(host);
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    await press(host, 'button'); const left = rest(host, language);
    await press(host, 'button'); expect([...left, ...rest(host, language)]).toEqual([]);
    await clearShown();
  }
  for (const [monitor, paused] of [[async () => ({ enabled: false, pending: true }), false], [async () => ({ enabled: false, pending: false }), true], [async () => { throw new Error(offline); }, false], [() => new Promise(() => {}), false]] as const) {
    const host = await show(language, { cardDisclosureMonitor: monitor }, <Panel paused={paused} />);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

it('explains an unreachable team server wherever a message is shown, and keeps unknown reports as they are', () => {
  expect(teamWorkText.message('de', offline)).toBe('Der Teamserver ist gerade nicht erreichbar. Läuft er auf dem Gerät des Team-Owners, muss Branchloom dort geöffnet sein.');
  expect(teamWorkText.message('fr', offline)).toBe('Le serveur d’équipe est injoignable pour le moment. S’il se trouve sur l’appareil du propriétaire, Branchloom doit y être ouvert.');
  expect(teamWorkText.message('ru', 'fatal: bad object HEAD')).toBe('fatal: bad object HEAD');
});

it('keeps every failure of the result handoff short and complete', () => {
  expect(Object.keys(memberResult).length).toBeGreaterThan(100);
  for (const wordings of Object.values(memberResult)) for (const wording of wordings) expect(wording.length).toBeLessThan(200);
});
