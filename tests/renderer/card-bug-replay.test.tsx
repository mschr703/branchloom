// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CardBugReplayPanel } from '../../src/renderer/components/CardBugReplayPanel';
import type { BugReplayResult, BugScenario } from '../../src/shared/bug-replay';

const sourceHead = 'a'.repeat(40);
const targetHead = 'b'.repeat(40);
const localCard = { id: 'card', projectId: 'project', updatedAt: '2026-01-03T11:00:00Z' };
const capture = { id: 'current', cardId: 'card', projectId: 'project', cardRevision: 4, environmentProfile: 'profile',
  url: 'http://127.0.0.1:4010/menu', width: 900, height: 700, createdAt: localCard.updatedAt, diagnostics: [],
  actions: [{ kind: 'click', target: { kind: 'id', value: 'menu' } }],
  expectation: { target: { kind: 'id', value: 'filter' }, state: 'visible' },
} satisfies BugScenario;
const receipt = { id: 'latest', cardId: 'card', projectId: 'project', scenarioId: 'current', status: 'passed',
  observed: 'Visible', requestedUrl: capture.url, environmentRunId: 'env', checkedAt: localCard.updatedAt,
  viewportWidth: 900, viewportHeight: 700, gitEvidence: { scope: 'card-worktree', state: 'clean',
    startHead: sourceHead, endHead: sourceHead, dirtyAtStart: false, dirtyAtEnd: false },
} satisfies BugReplayResult;

async function localTests() {
  const api = {
    customRoles: vi.fn().mockResolvedValue({ roles: [
      { name: 'Required tests', mode: 'required', tools: ['proof', 'replay'] },
      { name: 'Optional', mode: 'manual', tools: ['proof'] },
    ] }),
    bugScenarios: vi.fn().mockResolvedValue([capture]),
    bugScenarioRuns: vi.fn().mockResolvedValue([receipt]),
    runBugScenario: vi.fn().mockResolvedValue(receipt),
    cardProofReview: vi.fn().mockResolvedValue({ state: 'documented', observation: 'Linked criteria' }),
    devEnvironmentProfile: vi.fn().mockResolvedValue({ fingerprint: 'profile' }),
    taskRevisionHistory: vi.fn().mockResolvedValue({ contentRevision: 4 }),
    reviewCardWorktree: vi.fn().mockResolvedValue({ cardId: 'card', sourceHead, targetHead, sourceStatus: [], targetStatus: [] }),
    integrationEvidence: vi.fn().mockResolvedValue({ configuredScript: 'test', test: {
      state: 'passed', cardId: 'card', scriptName: 'test', exitCode: 0, endedAt: localCard.updatedAt, current: true,
      sourceHead, targetHead, outputTail: 'secret-output',
    } }),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const render = (card = localCard) => act(async () => root.render(
    <CardBugReplayPanel cardId={card.id} archived={false} localCard={card} />));
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await render();
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  return { api, host, render, inspect: () => click('.card-bug-check'), retry: () => click('.card-bug-actions button') };
}

it('checks current card and profile receipts on request, and invalidates the verdict on card changes', async () => {
  const { api, host, render, inspect } = await localTests();
  expect(api.customRoles).not.toHaveBeenCalled();
  expect(api.reviewCardWorktree).not.toHaveBeenCalled();
  api.bugScenarios.mockResolvedValue([capture, { ...capture, id: 'old', cardRevision: 2 },
    { ...capture, id: 'other', environmentProfile: 'outdated' }]);
  await inspect();
  expect(api.customRoles).toHaveBeenCalledExactlyOnceWith({ action: 'list', projectId: 'project' });
  expect(api.cardProofReview).toHaveBeenCalledExactlyOnceWith('card');
  expect(api.runBugScenario).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Pflichtprüfungen erfüllt');
  expect(host.textContent).toContain('Ältere Kartenrevision');
  expect(host.textContent).toContain('Profil fehlt oder geändert');
  expect(host.textContent).toContain('Required tests');
  expect(host.textContent).not.toMatch(/secret-output|Optional/);
  expect(host.querySelectorAll('.card-bug-actions')).toHaveLength(1);
  await render({ ...localCard, updatedAt: '2026-01-04T10:00:00Z' });
  expect(host.querySelector('.card-verifier')).toBeNull();
});

it('never accepts stale Git, incomplete criteria, a newer unsuccessful attempt or a missing current scenario', async () => {
  const { api, host, inspect } = await localTests();
  const blocked = async () => { await inspect(); expect(host.textContent).toContain('Pflichtprüfungen offen'); };
  for (const git of [{ scope: 'project' }, { state: 'dirty' }, { startHead: targetHead }, { endHead: targetHead }]) {
    api.bugScenarioRuns.mockResolvedValueOnce([{ ...receipt, gitEvidence: { ...receipt.gitEvidence, ...git } }]);
    await blocked();
  }
  api.bugScenarioRuns.mockResolvedValueOnce([{ ...receipt, id: 'retry', status: 'failed' }, receipt]);
  await blocked();
  api.integrationEvidence.mockResolvedValueOnce({ test: null });
  await blocked();
  api.cardProofReview.mockResolvedValueOnce({ state: 'stale', observation: 'Missing proof', question: 'Retry?' });
  await blocked();
  expect(host.textContent).toContain('Missing proof');
  expect(host.textContent).toContain('Retry?');
  api.bugScenarios.mockResolvedValueOnce([capture, { ...capture, id: 'missing' }]);
  await blocked();
  api.bugScenarios.mockResolvedValueOnce([]);
  await blocked();
  expect(api.runBugScenario).not.toHaveBeenCalled();
});

it('disarms failed attempts and refreshes evidence after a separately confirmed retry', async () => {
  const { api, host, inspect, retry } = await localTests();
  api.reviewCardWorktree.mockRejectedValueOnce(Error('private-path'));
  await inspect();
  expect(host.textContent).not.toContain('private-path');
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  api.runBugScenario.mockRejectedValueOnce(Error('Preview offline'));
  await retry(); await retry();
  expect(host.textContent).toContain('Preview offline');
  await retry();
  expect(api.runBugScenario).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('Dabei kann sie Daten schreiben');
  await retry();
  expect(api.runBugScenario).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('Pflichtprüfungen erfüllt');
});

it('shows the saved expectation and requires a second explicit click before replay', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const scenario: BugScenario = {
    id: 'scenario-1', projectId: 'project-1', cardId: 'card-1', url: 'http://127.0.0.1:4020/',
    width: 900, height: 700, actions: [{ kind: 'click', target: { kind: 'id', value: 'menu' } }],
    diagnostics: [{ kind: 'console', category: 'TypeError', line: 12, capturedAt: '2026-11-25T08:00:00.000Z' }],
    expectation: { target: { kind: 'test-id', value: 'filter' }, state: 'visible' },
    cardRevision: 1, environmentProfile: 'profile', createdAt: '2026-11-25T08:00:00.000Z',
  };
  const result = {
    id: 'run-1', scenarioId: scenario.id, cardId: scenario.cardId, projectId: scenario.projectId,
    status: 'failed', observed: 'Expected control is hidden.', requestedUrl: scenario.url,
    environmentRunId: 'env-1', checkedAt: '2026-11-25T08:10:00.000Z', viewportWidth: 900, viewportHeight: 700,
    gitEvidence: { scope: 'card-worktree', state: 'clean', startHead: 'a'.repeat(40), endHead: 'a'.repeat(40), dirtyAtStart: false, dirtyAtEnd: false },
  } as BugReplayResult;
  const runBugScenario = vi.fn(async () => result);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    bugScenarios: async () => [scenario], bugScenarioRuns: async () => [], runBugScenario,
  } });
  try {
    await act(async () => { root.render(<CardBugReplayPanel cardId="card-1" archived={false} />); });
    expect(mount.textContent).toContain('Startseite (/)');
    expect(mount.textContent).toContain('1 Schritt ·');
    expect(mount.textContent).toContain('data-testid „filter“ sichtbar');
    const prepare = [...mount.querySelectorAll('button')].find((button) => button.textContent === 'Prüfung vorbereiten')!;
    await act(async () => { prepare.click(); });
    expect(runBugScenario).not.toHaveBeenCalled();
    expect(mount.textContent).toContain('Dabei kann sie Daten schreiben');
    const execute = [...mount.querySelectorAll('button')].find((button) => button.textContent === 'Jetzt im Testsystem ausführen')!;
    await act(async () => { execute.click(); });
    expect(runBugScenario).toHaveBeenCalledExactlyOnceWith(scenario.id);
    expect(mount.textContent).toContain('Erwartung verfehlt');
    expect(mount.textContent).toContain('TypeError (Zeile 12)');
    expect(mount.textContent).toContain('Prüfbedingungen und Git-Belege');
    expect(mount.textContent).toContain('env-1');
    expect(mount.textContent).toContain('Profil-Fingerprint');
    expect(mount.textContent).toContain('Karten-Worktree');
    expect(mount.textContent).toContain('Ungespeicherte Änderungen vor / nach');
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove();
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
