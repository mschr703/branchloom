// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntegrationQueuePanel } from '../../src/renderer/components/IntegrationQueuePanel';
import type { IntegrationItem } from '../../src/shared/integration-queue';
import type { Card } from '../../src/shared/types';

const card: Card = { id: 'card', projectId: 'project', columnId: 'todo', title: 'Synthetic', description: '',
  priority: 'none', labels: [], position: 0, createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z', archivedAt: null };
let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null; host?.remove(); host = null;
  vi.unstubAllGlobals();
});

async function mount(mode: 'manual' | 'automatic', rows: IntegrationItem[] = []) {
  let selected = mode;
  const studio = {
    integrationQueue: vi.fn(async () => rows.map((row) => ({ ...row }))),
    integrationEvidence: vi.fn(async () => ({ configuredScript: 'verify', test: null, review: null })),
    integrationPolicy: vi.fn(async () => ({ projectId: 'project', mode: selected, updatedAt: null })),
    divergentIntegration: vi.fn(async () => null),
    setIntegrationPolicy: vi.fn(async (input: { mode: 'manual' | 'automatic' }) => {
      selected = input.mode; return { projectId: 'project', mode: selected, updatedAt: null };
    }),
  };
  vi.stubGlobal('studio', studio);
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  const onIntegrated = vi.fn();
  await act(async () => root?.render(<IntegrationQueuePanel card={card} cards={[card]} queueState="running"
    onIntegrated={onIntegrated} onOpenDiff={vi.fn()} />));
  return { ...studio, onIntegrated };
}

describe('integration rights during a running queue', () => {
  it('keeps the enable control disabled and explains when it becomes available', async () => {
    const studio = await mount('manual');
    const checkbox = host?.querySelector<HTMLInputElement>('.integration-policy input[type="checkbox"]');
    expect(checkbox?.disabled).toBe(true);
    expect(host?.textContent).toContain('zuerst die Queue pausieren');
    expect(studio.setIntegrationPolicy).not.toHaveBeenCalled();
  });

  it('lets the user turn off an already enabled automatic integration rule', async () => {
    const studio = await mount('automatic');
    const checkbox = host?.querySelector<HTMLInputElement>('.integration-policy input[type="checkbox"]');
    expect(checkbox?.checked).toBe(true);
    expect(checkbox?.disabled).toBe(false);
    await act(async () => checkbox?.click());
    expect(studio.setIntegrationPolicy).toHaveBeenCalledWith({ projectId: 'project', mode: 'manual', confirm: false });
    expect(checkbox?.checked).toBe(false);
  });
});

describe('member result queue guard', () => {
  it('shows the Team review path and never calls host-local evidence or divergent actions', async () => {
    const item = {
      id: 7, projectId: 'project', cardId: 'card', targetBranch: 'main',
      sourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40), cardFingerprint: 'synthetic',
      sourceKind: 'member-transfer', transferId: 'c'.repeat(36), state: 'ready',
      reason: null, createdAt: '2026-11-26T00:00:00.000Z', updatedAt: '2026-11-26T00:00:00.000Z',
      integratedHead: null, approvalMode: null,
    } as IntegrationItem;
    const studio = await mount('automatic', [item]);
    expect(host?.textContent).toContain('Team → Eingegangene Ergebnisse');
    expect(host?.textContent).toContain('Team-Ergebnis');
    expect(studio.integrationEvidence).not.toHaveBeenCalled();
    expect(studio.divergentIntegration).not.toHaveBeenCalled();
    expect(studio.integrationPolicy).not.toHaveBeenCalled();
    expect(host?.textContent).not.toContain('Diff öffnen');
    expect(host?.textContent).not.toContain('Geprüft übernehmen');
    expect(host?.textContent).not.toContain('automatisch übernehmen');
    expect(host?.querySelector('.integration-policy')).toBeNull();
    item.state = 'integrated';
    await act(async () => host?.querySelector<HTMLButtonElement>('button')?.click());
    expect(studio.onIntegrated).not.toHaveBeenCalled();
  });

  it('keeps the existing local-run review path available', async () => {
    const item = {
      id: 8, projectId: 'project', cardId: 'card', targetBranch: 'main',
      sourceHead: 'd'.repeat(40), targetHead: 'e'.repeat(40), cardFingerprint: 'synthetic',
      sourceKind: 'local-run', transferId: null, state: 'ready', reason: null,
      createdAt: '2026-11-26T00:00:00.000Z', updatedAt: '2026-11-26T00:00:00.000Z',
      integratedHead: null, approvalMode: null,
    } as IntegrationItem;
    const studio = await mount('manual', [item]);
    expect(studio.integrationEvidence).toHaveBeenCalledWith('card');
    expect(studio.divergentIntegration).toHaveBeenCalledWith('card');
    expect(host?.textContent).toContain('Diff öffnen');
    expect(host?.textContent).not.toContain('Team → Eingegangene Ergebnisse');
  });
});
