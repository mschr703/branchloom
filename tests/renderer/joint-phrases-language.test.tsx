// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';
import { compareManagerProofs } from '../../src/main/team-manager-check';
import { TeamFollowNotice, TeamFollowStart } from '../../src/renderer/components/TeamFollowStart';
import { TeamJointResults, TeamShareSwitch } from '../../src/renderer/components/TeamJointResults';
import { TeamManagerNextStep } from '../../src/renderer/components/TeamManagerNextStep';
import { TeamRepairControl } from '../../src/renderer/components/TeamRepairControl';
import { TeamReviewBaseActions } from '../../src/renderer/components/TeamReviewBaseActions';
import { TeamRunDependencies } from '../../src/renderer/components/TeamRunDependencies';
import { TeamRunOrderEditor } from '../../src/renderer/components/TeamRunOrderEditor';
import { jointMessages } from '../../src/renderer/components/joint-message-language';
import { jointText } from '../../src/renderer/components/joint-phrases-language';
import type { FollowStatus } from '../../src/shared/team-follow-start';
import type { JointChecks } from '../../src/shared/team-joint-checks';
import type { JointOverview, JointResult } from '../../src/shared/team-joint-result';
import type { JointProjectPreview } from '../../src/shared/team-joint-project';
import { jointMessage } from '../../src/shared/team-joint-messages';
import { MANAGER_CODE_HIDDEN, type TeamManagerGroupStatus, type TeamManagerProof } from '../../src/shared/team-manager-coordination';
import type { RepairView } from '../../src/shared/team-repair';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { TEAM_RUN_READY, TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import type { AgentPreset } from '../../src/shared/types';
import { clearShown, leftInGerman, openAll, press, show } from './shown-language';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const id = (n: number) => n.toString().padStart(8, '0') + '-0000-4000-8000-000000000001';
const project = { workspaceId: id(1), projectId: id(2) }, owner = id(3), partner = id(4), stamp = '2026-03-10T09:00:00Z';
const commit = 'a'.repeat(40), baseCommit = 'b'.repeat(40), fingerprint = 'c'.repeat(64), digest = 'd'.repeat(64);
const members = ['Größen zuordnen', 'Beete für März', 'Jörg', 'Übersicht der Beete'];
const parts = [6, 7].map((n, index) => ({ cardId: id(n), runId: id(n + 2), actorId: index ? partner : owner, canShare: true, fileCount: 1,
  generation: 1, digest, sharedAt: stamp, branchConsent: { granted: true, revision: 1 } }));
const check = { kind: 'json-fields' as const, mappingCardId: id(6), mappingFile: 'mapping.json', recordsCardId: id(7), recordsFile: 'beds.json' };
const group: TeamManagerGroupStatus = { groupId: id(5), revision: 1, cardIds: [id(6), id(7)], expectedCards: { [id(6)]: 1, [id(7)]: 1 },
  agreement: 'Übersicht der Beete', expectedMessages: 0, state: 'passed', locked: false, stale: false, check,
  detail: 'Gleiche Git-Basis und keine Überschneidung der gemeldeten Dateien. Ein gemeinsamer Funktionstest fehlt.',
  runs: parts.map(({ cardId, runId }) => ({ cardId, runId, state: 'finished', at: stamp })) };
const cards = parts.map(({ cardId }, index) => ({ id: cardId, title: members[index]!, columnId: 'review', priority: 'none', planningArea: null, nextStep: null,
  runningSince: null, revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null, coordination: { id: group.groupId, openQuestions: 0 } }));
const board = { projectName: 'Garden', observedAt: stamp, columns: [], queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false, cards } as unknown as CollaborativeTeamBoard;
const scope = { ...project, memberId: owner, groupId: group.groupId, revision: 1 };
const overview: JointOverview = { ...scope, selection: 'e'.repeat(64), baseCommit, owner: true, fingerprint, check, parts };
const report = { outcome: 'fields-passed' as const, commit, checkedAt: stamp, sharedAt: stamp };
const result: JointResult = { fingerprint, baseCommit, commit, builtAt: stamp, contributions: parts.map(({ cardId, runId }) => ({ cardId, runId, commit })),
  fieldTest: { passed: false, rows: 0, fields: 0, detail: 'Die Zuordnung funktioniert nicht für alle Datensätze. Prüft die Feldnamen und Datentypen.' },
  files: [{ path: 'index.html', cardId: id(6), bytes: 4, deleted: false, excerpt: 'body', truncated: true }, { path: 'old.html', cardId: id(7), bytes: 0, deleted: true, excerpt: '', truncated: false }] };
const frame = { kind: 'image' as const, image: 'data:image/png;base64,YQ==', width: 1280, height: 800, clipped: true, incomplete: true, links: [] };
const preview: JointProjectPreview = { fingerprint, commit, baseCommit, viewport: 'desktop', page: 'index.html', pages: ['index.html', 'beds.html'], base: { ...frame, incomplete: false },
  current: { ...frame, links: [{ page: 'beds.html', x: 1, y: 1, width: 9, height: 9 }] },
  changes: [{ path: 'index.html', cardId: id(6), change: 'modified', state: 'partial', lines: [{ kind: 'added', text: 'new', oldLine: null, newLine: 1 }] },
    { path: 'data.bin', cardId: id(7), change: 'added', state: 'unavailable', lines: [] }] } as unknown as JointProjectPreview;
const saved = { revision: 1, commit, baseCommit, fingerprint, checkedAt: stamp, contributions: result.contributions };
const checks: JointChecks = { fingerprint, commit, pages: ['index.html', 'beds.html', 'map.html'], history: [
  { ...saved, id: id(20), source: 'manual', steps: [{ state: 'failed', expected: 'Übersicht der Beete', observed: 'Übersicht der Beete' }, { state: 'open', expected: 'Größen zuordnen', observed: '' }] },
  { ...saved, id: id(21), source: 'route', commit: baseCommit, pages: ['index.html', 'beds.html', 'map.html'], desktop: ['visible', 'missing-page', 'skipped'], mobile: ['missing-target', 'missing-link', 'inconclusive'] }] };
const member: TeamProjectMember = { id: partner, displayName: 'Jörg', role: 'developer', roleRevision: 1, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true, canShareResult: false };
const profile: AgentPreset = { enabled: true, id: 'one', name: 'Local developer', kind: 'codex', command: 'codex', args: [], model: 'codex-default' };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(clearShown);

const rest = (host: HTMLElement, language: Language) => leftInGerman(host, language, jointText, members);
/** Shows the content and presses each selector in turn. Nothing German may be left on the way. Dialogs open outside the host. */
async function walk(language: Language, studio: object, content: ReactNode, ...steps: string[]) {
  await show(language, studio, content);
  const host = document.body;
  const left = rest(host, language);
  for (const step of steps) { await press(host, step); await openAll(host); left.push(...rest(host, language)); }
  expect(left).toEqual([]);
  return host;
}
const switching = { setReviewBaseSharing: async () => null, stageReviewBase: async () => null, prepareReviewBase: async () => null, promoteReviewBase: async () => null };
const results = (status: JointOverview, more: object = {}) => ({ teamManagerCoordination: async () => ({ ...scope, groups: [group] }), teamJointOverview: async () => status,
  prepareTeamJointResult: async () => result, previewTeamJointProject: async () => preview, publishTeamJointReport: async () => overview, openTeamJointResult: async () => true, checkTeamJointResult: async () => checks, ...more });

it.each(languages)('shows the joint results, the checked copy, its check log and its pages in %s', async language => {
  const view = <TeamJointResults {...project} memberId={owner} board={board} members={[{ ...member, id: owner, displayName: 'Mia', role: 'owner', canShareResult: true }, member]} />;
  const page = await walk(language, results(overview), view, '.joint-trigger', '.joint-build', '.joint-checks > button', '.joint-publish', '.joint-project-open', '.joint-web-views button:nth-child(2)', '.joint-web-views button:last-child');
  expect(page.textContent).toContain('new');
  await clearShown();
  const copy = await walk(language, results(overview), view, '.joint-trigger', '.joint-build', '.joint-checks > button');
  expect(copy.textContent).toContain(jointText.message(language, result.fieldTest!.detail));
  expect(copy.textContent).toContain('Größen zuordnen');
});

it.each(languages)('says in %s that the team server gives no answer right now', async language => {
  let silent = false;
  const read = async () => { if (silent) throw Error('Coordinator is unavailable.'); return { ...scope, groups: [group] }; };
  const page = await walk(language, results(overview, { teamManagerCoordination: read }), <TeamJointResults {...project} memberId={owner} board={board} members={null} />, '.joint-trigger');
  silent = true;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(page.querySelector('.joint-body > [role=status]')?.textContent)
    .toBe(jointText.text(language, 'Gerade kommt keine Antwort. Branchloom fragt weiter nach. Angefangenes ist noch da.'));
  expect(rest(page, language)).toEqual([]);
});

it.each(languages)('shows a share, its preview and the report of the owner in %s', async language => {
  const open: JointOverview = { ...overview, owner: false, fingerprint: null, parts: [{ ...parts[0]!, digest: null, sharedAt: null }, { ...parts[1]!, canShare: false, digest: null, sharedAt: null }] };
  const share = { ...scope, cardId: id(6), runId: id(8), selection: open.selection, digest, generation: 1, approval: id(15),
    files: [{ path: 'a.txt', deleted: false, bytes: 0, text: '' }, { path: 'b.txt', deleted: true, bytes: 0, text: '' }] };
  const view = <TeamJointResults {...project} memberId={owner} board={board} members={null} />;
  const page = await walk(language, results(open, { previewTeamJointShare: async () => share }), view, '.joint-trigger', '.joint-review');
  expect(page.textContent).toContain('a.txt');
  await clearShown();
  const reported = await walk(language, results({ ...overview, owner: false, report }), view, '.joint-trigger', '.joint-part-status button');
  expect(reported.textContent).toContain(jointText.text(language, 'Freigabe zurückziehen?'));
});

it.each(languages)('shows the switch of the project state in %s', async language => {
  const sharing = { commit, baseCommit, peerId: partner, baseRevision: 3, staged: true, mine: true, peer: true, seal: digest, revision: 1, expiresAt: new Date(Date.now() + 3e6).toISOString() };
  const draft = { approval: id(9), branch: 'branchloom/review-a', commit, baseCommit, fileCount: 3, expectedRevision: 3, expiresAt: new Date(Date.now() + 1e5).toISOString() };
  const target = { ...scope, fingerprint, commit, confirmed: true as const };
  const view = (status: JointOverview, created = true) => <TeamReviewBaseActions status={status} target={target} disabled={false} paused={false} created={created} names={new Map([[partner, 'Jörg'], [owner, 'Mia']])} onPromote={async () => {}} onTransition={() => {}} />;
  await walk(language, { ...switching, reviewBaseSharing: async () => sharing, prepareReviewBase: async () => draft }, view({ ...overview, report }), '.review-base-toggle', '.review-base-prepare');
  await clearShown();
  for (const state of [{ staged: false, peer: false }, { mine: false }, { staged: false }]) {
    await walk(language, { ...switching, reviewBaseSharing: async () => ({ ...sharing, ...state }) }, view({ ...overview, report }, false), '.review-base-toggle');
    await clearShown();
  }
});

it.each(languages)('shows the permission and the outcome of a correction in %s', async language => {
  const status: NonNullable<RepairView['status']> = { ...project, memberId: owner, cardId: id(7), groupId: group.groupId, revision: 1, seal: 'seal', recordsRevision: 1, phase: 'ready', finding: 'mismatch', canManage: true, permitId: 'permit',
    localSourceId: 'run', expiresAt: '2026-03-10T09:10:00.000Z', serverTime: '2026-03-10T09:00:00.000Z', correctionId: null, originalId: null, peerId: null, check };
  for (const change of [{}, { phase: 'off' as const, permitId: null, localSourceId: null }, { phase: 'running' as const, canManage: false }, { phase: 'corrected' as const, correctionId: id(8), originalId: id(9), peerId: id(10) }]) {
    const view = <TeamRepairControl {...project} memberId={owner} cardId={id(7)} groupId={group.groupId} profile={profile} offline={false} disabled={false} hasCheckout onOpenCard={() => {}} />;
    await walk(language, { teamRepairView: async () => ({ status: { ...status, ...change }, activity: null }) }, view);
    await clearShown();
  }
});

it.each(languages)('shows the run order and the start after a prerequisite in %s', async language => {
  const gate = { cardId: id(7), canStart: false, dependencies: [{ source: 'manual' as const, prerequisiteCardId: id(6), detail: TEAM_RUN_WAITING.active, status: 'blocked' as const, runId: null }] };
  const [source, card] = [{ ...board.cards[0]!, memberRun: { runId: 'source-run', actorId: 'someone', actorName: 'Jörg', state: 'running' as const, updatedAt: stamp, stopRequestedAt: null } }, { ...board.cards[1]!, runGate: gate }];
  const free = board.cards[1]!;
  const editor = await walk(language, { changeTeamRunOrder: async () => ({ repeated: false }) }, <TeamRunOrderEditor {...project} memberId={owner} board={board} card={free} onReload={async () => {}} />);
  const select = editor.querySelector('select')!;
  await act(async () => { select.value = id(6); select.dispatchEvent(new Event('change', { bubbles: true })); });
  await openAll(editor);
  expect(rest(editor, language)).toEqual([]);
  await clearShown();
  const linked = await walk(language, {}, <TeamRunDependencies language={language} card={card} cards={[source, card]} />);
  expect(linked.textContent).toContain(jointText.message(language, TEAM_RUN_WAITING.active));
  await clearShown();
  const beforeAdoption = { ...card, runGate: { ...gate, dependencies: [{ ...gate.dependencies[0]!,
    source: 'plan' as const, detail: TEAM_RUN_WAITING.base }] } };
  const pending = await walk(language, {}, <TeamRunDependencies language={language} card={beforeAdoption} cards={[source, beforeAdoption]} />);
  const hint = jointText.message(language, 'Prüft auf der Vorgängerkarte, ob das Ergebnis ins Projekt übernommen wurde und noch zum aktuellen Stand passt.');
  expect(pending.textContent).toContain(hint);
  expect(pending.textContent).not.toContain(jointText.message(language, TEAM_RUN_WAITING.base));
  await clearShown();
  const changed = { ...card, runGate: { ...gate, dependencies: [{ ...gate.dependencies[0]!,
    detail: TEAM_RUN_WAITING.supplement, overlap: true as const }] } };
  const waiting = await walk(language, {}, <TeamRunDependencies language={language} card={changed} cards={[source, changed]} />);
  expect(waiting.textContent).toContain(jointText.message(language, 'Prüfe die Vorgängerkarte erneut, weil eine spätere Übernahme dieselben Dateien betrifft.'));
  await clearShown();
  const status: FollowStatus = { ...project, memberId: owner, cardId: id(7), sourceId: 'source-run', sourceRevision: 1, sourceCardId: id(6), cardRevision: 1, baseCommit, baseRevision: 2, seal: 'seal', phase: 'available',
    groupId: group.groupId, revision: 1, mine: true, canStop: false, permitId: null, runId: null, expiresAt: null, serverTime: stamp };
  for (const change of [{}, { phase: 'waiting' as const, permitId: 'permit', canStop: true, expiresAt: '2026-03-10T09:04:30Z' }]) {
    const local = change.permitId ? { ...project, memberId: owner, cardId: id(7), permitId: 'permit', phase: 'waiting' as const, expiresAt: '2026-03-10T10:04:30Z' } : null;
    await walk(language, { teamFollowView: async () => ({ status: { ...status, ...change }, local }), teamFollowActivity: async () => local },
      <><TeamFollowNotice {...project} memberId={owner} cards={[source, card]} onOpenCard={() => {}} /><TeamFollowStart {...project} memberId={owner} card={card} cards={[source, card]} profile={profile} hasCheckout offline={false} paused={false} modelOverride="" /></>);
    await clearShown();
  }
});

it.each(languages)('suggests the next step and offers the share switch in %s', async language => {
  for (const change of [{ state: 'failed' as const }, { state: 'blocked' as const, stale: true }, { state: 'failed' as const, check: undefined }]) {
    const view = <><TeamManagerNextStep group={{ ...group, ...change }} cards={cards} onOpenCard={() => {}} />
      <TeamShareSwitch workspaceId={project.workspaceId} projectId={project.projectId} member={member} onChanged={() => {}} /></>;
    const host = await walk(language, {}, view);
    expect(host.textContent).not.toBe('');
    await clearShown();
  }
});

it('knows every fixed report about joint results and run order', () => {
  const proof = (role: 'mapping' | 'records', issue: TeamManagerProof['issue'], keys: string[] = []) => ({ role, issue, keys, digest: issue ? null : digest }) as TeamManagerProof;
  const one = 'e'.repeat(64), two = 'f'.repeat(64);
  const compared = [...(['missing', 'unsafe', 'invalid'] as const).flatMap(issue => [compareManagerProofs(proof('mapping', issue), proof('records', null, [one])), compareManagerProofs(proof('mapping', null, [one]), proof('records', issue))]),
    compareManagerProofs(proof('mapping', null, [one, two]), proof('records', null, [one])), compareManagerProofs(proof('mapping', null, [one]), proof('records', null, [one])), compareManagerProofs(proof('records', null, [one]), proof('records', null, [one]))].map(row => row.detail);
  expect(new Set(compared).size).toBe(9);
  const fixed = [...Object.values(jointMessage), ...Object.values(reviewBaseMessages), ...Object.values(TEAM_RUN_WAITING), ...Object.values(TEAM_RUN_READY), MANAGER_CODE_HIDDEN, ...compared];
  for (const language of languages) expect(fixed.filter(line => jointText.message(language, line) === line), language).toEqual([]);
  expect(jointText.message('en', compared[6])).toBe('For 1 of 2 mappings, the field is missing in at least one row, is null or has different data types.');
  expect(jointText.message('en', 'Something new')).toBe('Something new');
  expect(Object.keys(jointMessages).filter(line => jointText.message('de', line) !== line)).toEqual([]);
});
