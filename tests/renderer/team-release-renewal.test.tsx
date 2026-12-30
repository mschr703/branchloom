// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { CardReleaseStrip, CardWaitsField } from '../../src/renderer/components/CardWaits';
import { useTeamCardWaits } from '../../src/renderer/team-card-waits';
import { TEAM_RENEWAL_CHECKOUT, type TeamCardRelease } from '../../src/shared/team-card-releases';
import { TEAM_RUN_WAITING, type TeamRunDependency } from '../../src/shared/team-run-gate';

const scope = { workspaceId: crypto.randomUUID(), projectId: crypto.randomUUID(), expectedMemberId: crypto.randomUUID() };
const parent = crypto.randomUUID(), child = crypto.randomUUID(), sibling = crypto.randomUUID();
const inspection = { commit: 'a'.repeat(40), revision: 6, paths: ['src/display.ts', 'station/info.json'], token: 'b'.repeat(64) };
const ready = { kind: 'commit', ready: true, canManage: true, checkoutPath: '/project', commit: inspection.commit, localCommit: inspection.commit, revision: 6 };
const target = { ...scope, cardId: parent, expectedRevision: 17, cardIds: [child], released: true };
const edge: TeamRunDependency = { prerequisiteCardId: parent, source: 'manual', status: 'blocked', detail: TEAM_RUN_WAITING.supplement, runId: null, withdrawn: true };
const source = { id: parent, title: 'Anzeige', columnId: 'done', priority: 'none', runningSince: null, revision: 17, assigneeMemberId: null, plannedDueDate: null,
  completedAt: '2026-03-04T10:00:00.000Z', planningArea: null, nextStep: null, memberRun: null } as const;
function board(dependency = edge, revision = 2): CollaborativeTeamBoard {
  return { projectName: 'Ankunft', observedAt: source.completedAt, queueState: 'off', projectPauseState: 'active', truncated: false, supportsCardReleases: true,
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }, { id: 'done', name: 'Done', startsAgent: false }],
    cards: [source, ...[child, sibling].map(id => ({ ...source, columnId: 'todo', title: id === child ? 'Abfahrt' : 'Durchsage', id, revision, completedAt: null,
      runGate: { cardId: id, canStart: false, dependencies: [dependency] } }))], recentMemberRuns: [] };
}

function planBoard() {
  const plan = board({ ...edge, source: 'plan' });
  const step = { planId: crypto.randomUUID(), planRevision: 7, step: 1, stepRevision: 3 };
  plan.cards[0] = { ...source, workflowBound: true, workflowStep: { ...step, reopen: true } };
  plan.cards[1] = { ...plan.cards[1]!, workflowBound: true, workflowStep: step };
  return plan;
}

const release = vi.fn(), setup = vi.fn(), reload = vi.fn(), open = vi.fn();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  release.mockReset().mockImplementation(async (request: TeamCardRelease) => ({ cardId: parent, cardIds: [child], released: true,
    ...(request.renewal?.action === 'inspect' ? { free: [], renewal: inspection } : { free: [child] }) }));
  open.mockReset();
  setup.mockReset().mockResolvedValue(ready);
  reload.mockReset().mockResolvedValue({});
  vi.stubGlobal('studio', { teamAgentSetup: setup, releaseTeamCards: release });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

type Options = Partial<Parameters<typeof useTeamCardWaits>[0]> & { language?: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru'; swallow?: boolean };
function Field({ language = 'de', swallow, ...options }: Options) {
  const waits = useTeamCardWaits({ workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: scope.expectedMemberId, board: board(),
    references: new Set(), names: {}, offline: false, canDecide: true, canRenew: true, reload, ...options })!;
  const mutate: typeof waits.mutate = swallow ? action => waits.mutate(action).catch(() => null) : waits.mutate;
  return <><CardReleaseStrip language={language} {...waits} onOpenCard={open} />
    <CardWaitsField language={language} {...waits} mutate={mutate} card={waits.snapshot.cards[1]!} onOpenCard={open} /></>;
}
const view = (options: Options = {}) => act(async () => root.render(<Field {...options} />));
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
const button = (text: string) => [...document.querySelectorAll('button')].find(item => item.textContent === text);
const click = (text: string) => act(async () => button(text)!.click());
const inspect = 'Aktuellen Stand prüfen', approve = 'Nur diese Karte freigeben';
const confirmFiles = () => act(async () => dialog()!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());

it('shows only this edge and requires inspection of the same local checkout before approving exactly one child', async () => {
  await view();
  expect(button('Freigeben')).toBeUndefined();
  expect(host.textContent).toContain('unter „Prüfer“, ob „Funktion“');
  expect(host.querySelector('.card-waits-strip')).toBeNull();
  expect(release).not.toHaveBeenCalled();
  await click(inspect);
  expect(release).toHaveBeenCalledExactlyOnceWith({ ...target, renewal: { action: 'inspect' } });
  expect(setup).toHaveBeenCalledExactlyOnceWith(scope);
  const review = dialog()!.textContent!;
  for (const item of ['Anzeige', 'Abfahrt', 'Teamstand 6', inspection.commit, ...inspection.paths, '/project', 'unabhängige Pflichtprüfung', 'Es startet kein Agent.'])
    expect(review).toContain(item);
  expect(review).not.toContain('Durchsage');
  expect(review).not.toContain(inspection.token);
  expect(button(approve)!.disabled).toBe(true);
  await click(approve);
  expect(release).toHaveBeenCalledTimes(1);
  await confirmFiles();
  await view();
  await click(approve);
  expect(setup).toHaveBeenNthCalledWith(2, scope);
  expect(release).toHaveBeenNthCalledWith(2, { ...target, renewal: { action: 'approve', token: inspection.token } });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(dialog()).toBeNull();
});

it('uses only the marked plan edge and never turns it into a manual release or a removable link', async () => {
  const plan = planBoard();
  await view({ board: plan });
  expect(host.textContent).toContain('im Workflow-Plan festgelegt');
  expect(button('Freigeben')).toBeUndefined();
  expect(host.querySelector('.card-waits-list .icon-button')).toBeNull();
  expect(host.querySelector('.card-waits-strip')).toBeNull();
  await click(inspect);
  expect(release).toHaveBeenCalledExactlyOnceWith({ ...target, renewal: { action: 'inspect' } });
  expect(dialog()!.textContent).toContain('Abfahrt');
  expect(button(approve)!.disabled).toBe(true);
  await confirmFiles(); await click(approve);
  expect(release).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenLastCalledWith({ ...target, renewal: { action: 'approve', token: inspection.token } });
  expect(reload).toHaveBeenCalledTimes(1);
});

it.each(['split', 'whiteboard'] as const)('renews only the marked %s edge with no manual release or unlink', async source => {
  const ordinary = board({ ...edge, source, withdrawn: undefined });
  await view({ board: ordinary });
  expect(button(inspect)).toBeUndefined();
  await view({ board: board({ ...edge, source }) });
  expect(button('Freigeben')).toBeUndefined();
  expect(host.querySelector('.card-waits-list .icon-button')).toBeNull();
  await click(inspect); await confirmFiles(); await click(approve);
  expect(release).toHaveBeenNthCalledWith(1, { ...target, renewal: { action: 'inspect' } });
  expect(release).toHaveBeenNthCalledWith(2, { ...target, renewal: { action: 'approve', token: inspection.token } });
  expect(reload).toHaveBeenCalledTimes(1);
});

it('does not imply a launch or a free card when the confirmed plan still needs a step', async () => {
  const plan = planBoard();
  delete plan.cards[1]!.workflowStep;
  await view({ board: plan }); await click(inspect); await confirmFiles();
  release.mockResolvedValueOnce({ cardId: parent, cardIds: [child], released: true, free: [] });
  await click(approve);
  expect(dialog()).toBeNull();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('.card-waits-strip')).toBeNull();
  expect(release).toHaveBeenCalledTimes(2);
});

it('discards a checked preview if a plan takes over a manual link or the plan loses its marker', async () => {
  await view(); await click(inspect); await confirmFiles();
  await view({ board: planBoard() });
  expect(dialog()).toBeNull();
  await click(inspect);
  expect(button(approve)!.disabled).toBe(true);
  await confirmFiles();
  await view({ board: board({ ...edge, source: 'plan', withdrawn: undefined }) });
  expect(dialog()).toBeNull();
  expect(button(inspect)).toBeUndefined();
  expect(release.mock.calls.map(([request]) => request.renewal.action)).toEqual(['inspect', 'inspect']);
  expect(reload).not.toHaveBeenCalled();
});

it('does not present a renewal for other roles, held cards, unconfirmed plans or ordinary review blocks', async () => {
  const boundSource = board(), boundChild = board(), otherPlan = planBoard(), missingBinding = planBoard();
  otherPlan.cards[1]!.workflowStep!.planId = crypto.randomUUID();
  delete missingBinding.cards[1]!.workflowBound;
  boundSource.cards[0] = { ...source, workflowBound: true };
  boundChild.cards[1] = { ...boundChild.cards[1]!, workflowBound: true };
  for (const options of [{ board: boundSource }, { board: boundChild }, { canRenew: false }, { offline: true }, { canDecide: false }, { memberId: null }, { references: new Set([parent]) },
    { board: otherPlan }, { board: missingBinding }, { board: board({ ...edge, source: 'plan' }) },
    { board: planBoard(), canRenew: false }, { board: board({ ...edge, source: 'plan', withdrawn: undefined }) },
    { board: board({ ...edge, source: 'plan', withdrawn: undefined, detail: TEAM_RUN_WAITING.plan }) },
    { board: board({ ...edge, source: 'plan', withdrawn: undefined, overlap: true }) }, { board: board({ ...edge, withdrawn: undefined, overlap: true }) },
    { board: { ...board(), supportsCardReleases: false } }, { board: { ...board(), queueState: 'running' as const } }]) {
    await view(options);
    expect(button(inspect)).toBeUndefined();
    expect(button('Freigeben')).toBeUndefined();
  }
  expect(release).not.toHaveBeenCalled();
});

it('explains the next step for ineligible cards without losing the link to the prerequisite', async () => {
  const branch = board(), workflow = board(), planBranch = planBoard();
  branch.cards[0] = { ...source, base: { branch: 'test', commit: inspection.commit, by: scope.expectedMemberId, at: source.completedAt } };
  workflow.cards[1] = { ...workflow.cards[1]!, workflowBound: true };
  planBranch.cards[0] = { ...planBranch.cards[0]!, base: branch.cards[0]!.base };
  const split = board({ ...edge, source: 'split' }), whiteboard = board({ ...edge, source: 'whiteboard' });
  split.cards[0] = branch.cards[0]!;
  whiteboard.cards[1]!.workflowBound = true;
  for (const [cards, hint] of [[branch, 'Branch'], [workflow, 'Workflow'], [planBranch, 'Branch'],
    [split, 'Branch'], [whiteboard, 'Workflow']] as const) {
    await view({ board: cards });
    expect(host.querySelector('.card-waits-list small:last-child')!.textContent).toContain(hint);
    expect(button(inspect)).toBeUndefined();
    expect(button('Freigeben')).toBeUndefined();
    await click('Anzeige');
    expect(open).toHaveBeenLastCalledWith(parent);
  }
  expect(open).toHaveBeenCalledTimes(5);
  expect(release).not.toHaveBeenCalled();
});

it('tells the owner how to restore a complete, unchanged checkout in each language without exposing the IPC error', async () => {
  const warnings = new Set<string>();
  for (const language of ['en', 'fr', 'zh-CN', 'ru', 'de'] as const) {
    await view({ language });
    release.mockRejectedValueOnce(new Error("Error invoking remote method 'releaseTeamCards': Error: " + TEAM_RENEWAL_CHECKOUT));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-haspopup=dialog]')!.click());
    const warning = host.querySelector('[role=alert]')!.textContent!;
    expect(warning).toContain('→');
    if (language === 'fr') expect(warning).toContain('ouvrez une copie complète');
    expect(warning).not.toContain(TEAM_RENEWAL_CHECKOUT);
    warnings.add(warning);
  }
  expect(warnings.size).toBe(5);
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Team → Mitglieder');
  expect(dialog()).toBeNull();
  expect(setup).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

it('keeps an unverifiable approved result blocked and points to QA without relaunching', async () => {
  await view();
  release.mockRejectedValueOnce(new Error('Unconfirmed prerequisite'));
  await click(inspect);
  const warning = host.querySelector('[role=alert]')!.textContent!;
  expect(warning).toContain('unabhängige QA „Funktion“');
  expect(warning).toContain('Kartengespräch');
  expect(warning).not.toMatch(/starte|erneut ausführen/i);
  expect(dialog()).toBeNull();
  expect(release).toHaveBeenCalledExactlyOnceWith({ ...target, renewal: { action: 'inspect' } });
});

it('keeps the checkout guidance when a change is detected on approval even if mutate catches failures', async () => {
  await view({ swallow: true }); await click(inspect); await confirmFiles();
  release.mockRejectedValueOnce(new Error(TEAM_RENEWAL_CHECKOUT));
  await click(approve);
  expect(dialog()).toBeNull();
  const warning = host.querySelector('[role=alert]')!.textContent!;
  expect(warning).toContain('Team → Mitglieder');
  expect(warning).toContain('vollständigen, unveränderten Kopie');
  expect(warning).toContain('Alle genannten Dateien müssen dort vorhanden sein.');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(2);
});

it('discards the preview on cancellation, changed identity, permission or either card revision', async () => {
  const changed = board(); changed.cards[0] = { ...source, revision: 18 };
  for (const options of [{ memberId: crypto.randomUUID() }, { projectId: crypto.randomUUID() }, { canRenew: false }, { board: board(edge, 3) }, { board: changed }]) {
    await view(); await click(inspect); await confirmFiles();
    await view(options);
    expect(dialog()).toBeNull();
  }
  await view(); await click(inspect); await click('Abbrechen');
  expect(dialog()).toBeNull();
  expect(release).toHaveBeenCalledTimes(6);
  expect(reload).not.toHaveBeenCalled();
});

it('refuses a commit merely available in Git, a different revision or a changed local selection', async () => {
  await view();
  for (const changed of [{ localCommit: 'c'.repeat(40) }, { ready: false }, { revision: 7 }, { commit: 'd'.repeat(40) }, { canManage: false }, { checkoutPath: null }]) {
    setup.mockResolvedValueOnce({ ...ready, ...changed });
    await click(inspect);
    expect(dialog()).toBeNull();
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Teamstand');
  }
  await click(inspect); await confirmFiles();
  setup.mockResolvedValueOnce({ ...ready, checkoutPath: '/another' });
  await click(approve);
  expect(dialog()).toBeNull();
  expect(release).toHaveBeenCalledTimes(7);
  expect(reload).not.toHaveBeenCalled();
});

it('drops an approval while the previous account is still waiting for its final local check', async () => {
  await view(); await click(inspect); await confirmFiles();
  let resolve!: (value: typeof ready) => void;
  setup.mockReturnValueOnce(new Promise<typeof ready>(done => { resolve = done; }));
  await click(approve);
  await view({ memberId: crypto.randomUUID() });
  await act(async () => resolve(ready));
  expect(release).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
});

it('rechecks the board on a refused approval and never retries a token automatically', async () => {
  await view(); await click(inspect); await confirmFiles();
  release.mockRejectedValueOnce(new Error('Team card release changed. Reload before retrying.'));
  await click(approve);
  expect(dialog()).toBeNull();
  expect(host.querySelector('[role=alert]')!.textContent).not.toContain('Team card release changed.');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(2);
  await click(inspect);
  expect(button(approve)!.disabled).toBe(true);
  expect(release).toHaveBeenLastCalledWith({ ...target, renewal: { action: 'inspect' } });
});

it('keeps failure details private and never falls back to a normal approval when inspection fails', async () => {
  await view();
  release.mockRejectedValueOnce(new Error('/private/path'));
  await click(inspect);
  expect(host.querySelector('[role=alert]')!.textContent).not.toContain('/private/path');
  release.mockResolvedValueOnce({ cardId: parent, cardIds: [child], released: true, free: [child] });
  await click(inspect);
  expect(release).toHaveBeenCalledTimes(2);
  expect(dialog()).toBeNull();
  expect(setup).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});
