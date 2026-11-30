// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IntegrationQueuePanel } from '../../src/renderer/components/IntegrationQueuePanel';
import type { IntegrationItem } from '../../src/shared/integration-queue';
import type { DivergentIntegration } from '../../src/shared/divergent-integration';
import type { Card } from '../../src/shared/types';

const card: Card = { id: 'card', projectId: 'project', columnId: 'todo', title: 'Synthetic', description: '',
  priority: 'none', labels: [], position: 0, createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z', archivedAt: null };
const source = 'a'.repeat(40);
const target = 'b'.repeat(40);
const indexTree = 'c'.repeat(40);
const item = { id: 1, projectId: 'project', cardId: 'card', targetBranch: 'main',
  sourceHead: source, targetHead: target, cardFingerprint: 'synthetic', sourceKind: 'local-run', transferId: null,
  state: 'blocked', reason: 'Branches sind auseinander', createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z', integratedHead: null, approvalMode: null } as IntegrationItem;
const attempt: DivergentIntegration = { cardId: 'card', path: 'synthetic/integration', branch: 'branchloom/integration-1-card',
  originalSourceHead: source, targetHead: target, resultHead: null, conflicts: [], state: 'merging', reason: null };
let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null; host?.remove(); host = null;
  vi.unstubAllGlobals();
});

it('requires a separate exact staging preview before committing and leaves target integration untouched', async () => {
  let current = attempt;
  const studio = {
    integrationQueue: vi.fn(async () => [item]),
    integrationEvidence: vi.fn(async () => ({ configuredScript: 'test', test: null, review: null })),
    integrationPolicy: vi.fn(async () => ({ projectId: 'project', mode: 'manual', updatedAt: null })),
    divergentIntegration: vi.fn(async () => current),
    previewConflictFreeMerge: vi.fn(async () => ({ cardId: 'card', sourceHead: source, targetHead: target,
      indexTree, previewToken: 'd'.repeat(64), diff: 'diff --git a/file b/file\n+reviewed' })),
    commitConflictFreeMerge: vi.fn(async () => { current = { ...attempt, state: 'ready', resultHead: 'e'.repeat(40) }; return current; }),
    approveIntegration: vi.fn(),
  };
  vi.stubGlobal('studio', studio);
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<IntegrationQueuePanel card={card} cards={[card]} queueState="off"
    onIntegrated={vi.fn()} onOpenDiff={vi.fn()} />));
  expect(host.textContent).toContain('Gestagten Merge prüfen');
  expect(host.textContent).not.toContain('Diesen Merge als Ergebnis committen');
  const button = (label: string) => [...(host?.querySelectorAll('button') ?? [])].find((node) => node.textContent?.includes(label));
  await act(async () => button('Gestagten Merge prüfen')?.click());
  expect(studio.previewConflictFreeMerge).toHaveBeenCalledWith('card');
  expect(host.textContent).toContain('reviewed');
  expect(studio.commitConflictFreeMerge).not.toHaveBeenCalled();
  await act(async () => button('Diesen Merge als Ergebnis committen')?.click());
  expect(studio.commitConflictFreeMerge).toHaveBeenCalledWith({ cardId: 'card', previewToken: 'd'.repeat(64), confirm: true });
  expect(studio.approveIntegration).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Diesen Merge als Ergebnis committen');
});

it('does not offer the app commit path while Git reports unresolved files', async () => {
  vi.stubGlobal('studio', {
    integrationQueue: vi.fn(async () => [item]),
    integrationEvidence: vi.fn(async () => ({ configuredScript: null, test: null, review: null })),
    integrationPolicy: vi.fn(async () => ({ projectId: 'project', mode: 'manual', updatedAt: null })),
    divergentIntegration: vi.fn(async () => ({ ...attempt, conflicts: ['shared.txt'] })),
  });
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<IntegrationQueuePanel card={card} cards={[card]} queueState="off"
    onIntegrated={vi.fn()} onOpenDiff={vi.fn()} />));
  expect(host.textContent).toContain('shared.txt');
  expect(host.textContent).not.toContain('Gestagten Merge prüfen');
});
