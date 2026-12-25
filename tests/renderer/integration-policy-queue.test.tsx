// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { IntegrationQueuePanel } from '../../src/renderer/components/IntegrationQueuePanel';
import type { IntegrationItem } from '../../src/shared/integration-queue';
import type { Card, QueueState } from '../../src/shared/types';

const now = '2026-11-26T00:00:00.000Z';
const card = (id: string, title: string): Card => ({ id, projectId: 'project', columnId: 'todo', title, description: '',
  priority: 'none', labels: [], position: 0, createdAt: now, updatedAt: now, archivedAt: null });
const cards = [card('card', 'Synthetic'), card('other', 'Second')];
const row = (more: Partial<IntegrationItem> = {}) => ({ id: 7, projectId: 'project', cardId: 'card', targetBranch: 'main',
  sourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40), cardFingerprint: 'synthetic', sourceKind: 'local-run', transferId: null, state: 'ready',
  reason: null, createdAt: now, updatedAt: now, integratedHead: null, approvalMode: null, ...more }) as IntegrationItem;

async function mount({ mode = 'manual' as 'manual' | 'automatic', rows = [] as IntegrationItem[], queueState = 'off' as QueueState, script = 'verify' as string | null, api = {} } = {}) {
  let selected = mode, configuredScript = script;
  const studio = {
    integrationQueue: vi.fn(async () => rows.map(item => ({ ...item }))),
    integrationEvidence: vi.fn(async () => ({ configuredScript, test: null, review: null })),
    integrationPolicy: vi.fn(async () => ({ projectId: 'project', mode: selected, updatedAt: null })),
    setIntegrationPolicy: vi.fn(async (input: { mode: 'manual' | 'automatic' }) => { selected = input.mode; return { projectId: 'project', mode: selected, updatedAt: null }; }),
    setIntegrationTestScript: vi.fn(async (input: { scriptName: string }) => { configuredScript = input.scriptName || null; }),
    saveCardWork: vi.fn(async (_input: { cardId: string }) => ({ saved: true, same: true, head: 'd'.repeat(40) })),
    enqueueIntegration: vi.fn(async () => { rows.push(row({ state: 'queued' })); }),
    withdrawIntegration: vi.fn(async (cardId: string) => { rows.splice(rows.findIndex(item => item.cardId === cardId), 1); }), ...api,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const confirm = vi.fn(() => true); vi.stubGlobal('confirm', confirm);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const onChanged = vi.fn(), onOpenCard = vi.fn();
  await act(async () => root.render(<IntegrationQueuePanel card={cards[0]!} cards={cards} queueState={queueState} revision={0} onChanged={onChanged} onOpenCard={onOpenCard} />));
  const button = (label: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(item => item.textContent === label);
  return { host, studio, confirm, onChanged, onOpenCard, button, checkbox: () => host.querySelector<HTMLInputElement>('.integration-policy input[type="checkbox"]') };
}

describe('integration rights during a running queue', () => {
  it('keeps the enable control disabled and explains when it becomes available', async () => {
    const view = await mount({ queueState: 'running' });
    expect(view.checkbox()?.disabled).toBe(true);
    expect(view.host.querySelector('.integration-policy')!.textContent).toContain('Solange die Warteschlange läuft');
    expect(view.studio.setIntegrationPolicy).not.toHaveBeenCalled();
  });

  it('lets the user turn off an already enabled automatic integration rule, but not change its test', async () => {
    const view = await mount({ mode: 'automatic', queueState: 'running' });
    expect(view.checkbox()?.checked).toBe(true);
    expect(view.checkbox()?.disabled).toBe(false);
    expect(view.host.querySelector<HTMLInputElement>('.integration-checks input')!.disabled).toBe(true);
    await act(async () => view.checkbox()?.click());
    expect(view.studio.setIntegrationPolicy).toHaveBeenCalledWith({ projectId: 'project', mode: 'manual', confirm: false });
    expect(view.checkbox()?.checked).toBe(false);
  });

  it('asks before the rule is turned on, and needs a test for it', async () => {
    const without = await mount({ script: null });
    expect(without.checkbox()?.disabled).toBe(true);
    const view = await mount();
    view.confirm.mockReturnValueOnce(false);
    await act(async () => view.checkbox()?.click());
    expect(view.studio.setIntegrationPolicy).not.toHaveBeenCalled();
    await act(async () => view.checkbox()?.click());
    expect(view.studio.setIntegrationPolicy).toHaveBeenCalledWith({ projectId: 'project', mode: 'automatic', confirm: true });
    expect(view.onChanged).toHaveBeenCalledOnce();
  });
});

describe('the line of a project', () => {
  it('counts what still waits, opens the other card and lets each one go', async () => {
    const view = await mount({ rows: [row({ id: 1, cardId: 'other' }), row({ id: 2, cardId: 'done', state: 'integrated', integratedHead: 'c'.repeat(40), approvalMode: 'manual' }), row({ id: 7 })],
      api: { integrationResultFolder: vi.fn(async () => null) } });
    expect(view.host.querySelector('summary')!.textContent).toMatch(/2/);
    const [other, done, own] = [...view.host.querySelectorAll('.integration-queue-list li')];
    expect(own!.getAttribute('aria-current')).toBe('true');
    expect(done!.querySelector('button')).toBeNull();
    expect(view.button('Karte öffnen', own!)).toBeUndefined();
    await act(async () => view.button('Karte öffnen', other!)!.click());
    expect(view.onOpenCard).toHaveBeenCalledWith('other');
    await act(async () => view.button('Nicht mehr vormerken', other!)!.click());
    expect(view.studio.withdrawIntegration).toHaveBeenCalledWith('other');
    expect(view.host.querySelectorAll('.integration-queue-list li')).toHaveLength(2);
    expect(view.onChanged).toHaveBeenCalledOnce();
  });

  it('puts the card in line without adopting it', async () => {
    const view = await mount();
    view.button('Diese Karte vormerken')!.focus();
    await act(async () => view.button('Diese Karte vormerken')!.click());
    // Work the agent left without a commit is saved first. Nobody looked at it here, so no comparison is named.
    expect(view.studio.saveCardWork).toHaveBeenCalledWith({ cardId: 'card' });
    expect(view.studio.saveCardWork.mock.invocationCallOrder[0]).toBeLessThan(view.studio.enqueueIntegration.mock.invocationCallOrder[0]!);
    expect(view.studio.enqueueIntegration).toHaveBeenCalledWith('card');
    expect(view.button('Diese Karte vormerken')).toBeUndefined();
    // The button is gone, but the keyboard is still inside the card.
    expect(document.activeElement).toBe(view.host.querySelector('summary'));
  });

  it('does not put a card in line whose work could not be saved', async () => {
    const view = await mount({ api: { saveCardWork: vi.fn(async () => { throw Error('„config/.env“ kann Zugangsdaten enthalten. Sieh dir die Änderungen an und übernimm die Karte selbst.'); }) } });
    await act(async () => view.button('Diese Karte vormerken')!.click());
    expect(view.studio.enqueueIntegration).not.toHaveBeenCalled();
    expect(view.host.querySelector('[role=alert]')!.textContent).toContain('„config/.env“ kann Zugangsdaten enthalten.');
    expect(view.button('Diese Karte vormerken')).toBeDefined();
  });

  it('keeps the last known line and says what went wrong', async () => {
    const view = await mount({ rows: [row()], api: { withdrawIntegration: vi.fn(async () => { throw Error('The queue is still working on this card.'); }) } });
    await act(async () => view.button('Nicht mehr vormerken')!.click());
    expect(view.host.querySelector('[role=alert]')!.textContent).toContain('Die Automatik arbeitet noch an dieser Karte.');
    expect(view.host.querySelectorAll('.integration-queue-list li')).toHaveLength(1);
  });
});

describe('member result queue guard', () => {
  it('names it as a team result and never reads local evidence or offers local rules', async () => {
    const view = await mount({ mode: 'automatic', rows: [row({ sourceKind: 'member-transfer', transferId: 'c'.repeat(36) })] });
    expect(view.host.textContent).toContain('Team-Ergebnis');
    expect(view.studio.integrationEvidence).not.toHaveBeenCalled();
    expect(view.studio.integrationPolicy).not.toHaveBeenCalled();
    expect(view.host.querySelector('.integration-policy')).toBeNull();
    expect(view.button('Nicht mehr vormerken')).toBeUndefined();
    expect(view.host.textContent).not.toContain('automatisch übernehmen');
  });
});
