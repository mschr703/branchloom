// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IntegrationResultFolder } from '../../src/renderer/components/IntegrationResultFolder';
import type { IntegrationResultFolder as Folder } from '../../src/shared/integration-results';

const originalStudio = Object.getOwnPropertyDescriptor(window, 'studio');
afterEach(() => { if (originalStudio) Object.defineProperty(window, 'studio', originalStudio);
  else Reflect.deleteProperty(window, 'studio'); });

it('shows browser QA and checkout relation without claiming the served page matched Git', async () => {
  const folder: Folder = { projectId: 'project', projectName: 'Synthetic', generatedAt: '2026-11-30T00:00:00.000Z',
    omittedCount: 0, history: [], omittedHistoryCount: 0,
    entries: [{ cardId: 'card', title: 'Route', sourceKind: 'local-run', transferId: null,
      state: 'blocked', reason: 'Needs review', sourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40),
      targetBranch: 'main', integratedHead: null, approvalMode: null, updatedAt: '2026-11-30T00:00:00.000Z',
      review: null, test: null, gitPresence: null, currentTargetHead: null,
      qa: { reportId: 'qa-1', status: 'passed', endedAt: '2026-11-30T00:00:00.000Z',
        screenshotAvailable: true, viewportWidth: 390, viewportHeight: 844, checkoutRelation: 'matching-source' } }] };
  folder.history = [{ ...folder.entries[0]!, attemptId: 14, archivedAt: '2026-11-30T01:00:00.000Z',
    cardFingerprint: 'f'.repeat(64),
    tests: [
      { scriptName: 'verify:unit', state: 'failed', exitCode: 1, endedAt: '2026-11-29T23:00:01.000Z', matchesSavedSnapshot: false, outputTail: 'first failure' },
      { scriptName: 'verify', state: 'passed', exitCode: 0, endedAt: '2026-11-30T00:00:01.000Z', matchesSavedSnapshot: true, outputTail: 'synthetic output' },
    ],
    qa: null }];
  const loadFolder = vi.fn().mockResolvedValue(folder);
  const onOpenCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { integrationResultFolder: loadFolder } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IntegrationResultFolder projectId="project" queueRevision="1" onOpenCard={onOpenCard} />); });
    expect(loadFolder).not.toHaveBeenCalled();
    const details = host.querySelector('details')!;
    await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
    expect(host.textContent).toContain('Browser-QA qa-1 bestanden');
    expect(host.textContent).toContain('Screenshot gespeichert');
    expect(host.textContent).toContain('Karten-Checkout auf dem vorgemerkten Quell-Commit beobachtet');
    expect(host.textContent).toContain('Die vom Dev-Server ausgelieferte Version ist damit nicht belegt');
    expect(host.textContent).toContain('Frühere Integrationsversuche · 1');
    expect(host.textContent).toContain('Versuch 14');
    expect(host.textContent).toContain('2 gespeicherte Testläufe');
    expect(host.textContent).toContain('verify:unit · fehlgeschlagen · Exit 1');
    expect(host.textContent).toContain('Für einen anderen Stand');
    expect(host.textContent).toContain('verify · bestanden · Exit 0');
    expect(host.textContent).toContain('first failure');
    expect(host.textContent).toContain('Browser-QA: diesem früheren Versuch ist kein Bericht zugeordnet');
    await act(async () => { host.querySelector<HTMLButtonElement>('.integration-results-body > ol li button')?.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('card');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
