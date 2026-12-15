// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamRepairControl } from '../../src/renderer/components/TeamRepairControl';
import type { RepairView } from '../../src/shared/team-repair';
import type { AgentPreset } from '../../src/shared/types';

const scope = { workspaceId: 'ws', projectId: 'project', memberId: 'member', cardId: 'records' };
const agent: AgentPreset = { enabled: true, name: 'Checker', id: 'one', kind: 'codex', command: 'codex', args: [], model: null };
const status: NonNullable<RepairView['status']> = {
  ...scope, groupId: 'g', revision: 3, seal: 'seal', recordsRevision: 7,
  phase: 'ready', finding: 'mismatch', canManage: false, permitId: 'auth', localSourceId: 'run',
  expiresAt: '2026-03-01T10:10:00.000Z', serverTime: '2026-03-01T10:00:00.000Z',
  correctionId: null, originalId: null, peerId: null,
  check: { kind: 'json-fields', recordsCardId: 'records', mappingCardId: 'mapping',
    recordsFile: 'inventory.json', mappingFile: 'shop.json' },
};
const activity = { ...scope, phase: 'waiting' as const, agentId: null, sourceId: 'run', permitId: 'auth', expiresAt: status.expiresAt! };

function setup(partial: Partial<typeof status> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamRepairView: vi.fn(async (): Promise<RepairView> => ({ status: { ...status, ...partial }, activity: null })),
    authorizeTeamRepair: vi.fn(async () => ({ status, activity })),
    setTeamRepairWindow: vi.fn(async () => ({ status, activity: null })),
    cancelTeamRepair: vi.fn(async () => true),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(label))!;
    await act(async () => button.click());
  };
  const render = async (offline = false, profile = agent, cardId = scope.cardId) => act(async () => {
    root.render(<TeamRepairControl {...scope} cardId={cardId} groupId="g" profile={profile} offline={offline}
      disabled={false} hasCheckout onOpenCard={() => {}} />);
  });
  return { host, api, click, render };
}

it('keeps the owner permit distinct from authorizing the worker and the optional model', async () => {
  const { host, api, render, click } = setup({ canManage: true, localSourceId: null, phase: 'off', permitId: null });
  await render();
  expect(api.setTeamRepairWindow).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Auf diesem Gerät erlauben');
  await click('Einmal freigeben');
  expect(api.setTeamRepairWindow).toHaveBeenCalledWith({ ...scope, groupId: 'g', revision: 3, seal: status.seal,
    previousId: null, action: 'permit', minutes: 5 });
  expect(api.authorizeTeamRepair).not.toHaveBeenCalled();
});

it('keeps the local path free of model calls and scopes it to one device receipt', async () => {
  const { host, api, render, click } = setup();
  await render();
  expect(host.textContent).toContain('lokal ohne Modellaufruf');
  expect(host.querySelector('input')?.checked).toBe(false);
  expect(api.authorizeTeamRepair).not.toHaveBeenCalled();
  await click('Auf diesem Gerät erlauben');
  expect(api.authorizeTeamRepair).toHaveBeenCalledExactlyOnceWith({ ...scope, groupId: 'g', revision: 3,
    permitId: 'auth', sourceId: 'run', minutes: 5, agentId: null });
});

it('does not silently transfer model approval to a changed profile', async () => {
  const { host, render, api, click } = setup();
  await render();
  await act(async () => host.querySelector('input')!.click());
  expect(host.textContent).toContain('Kontingent');
  await render(false, { ...agent, id: 'two' });
  expect(host.querySelector('input')?.checked).toBe(false);
  await act(async () => host.querySelector('input')!.click());
  await click('Auf diesem Gerät erlauben');
  expect(api.authorizeTeamRepair).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'two' }));
});

it('can stop a local authorization even after going offline', async () => {
  const { api, click, render, host } = setup();
  api.teamRepairView.mockResolvedValue({ status, activity });
  await render();
  await render(true);
  expect(host.textContent).toContain('Stand unbestätigt');
  await click('Nacharbeit stoppen');
  expect(api.cancelTeamRepair).toHaveBeenCalledExactlyOnceWith({ ...scope, permitId: 'auth' });
  expect(host.textContent).not.toContain('Nacharbeit stoppen');
});

it('drops an old card while the next selection is loading', async () => {
  const { host, api, render } = setup();
  await render();
  expect(host.textContent).toContain('inventory.json');
  api.teamRepairView.mockResolvedValue({ status: null, activity: null });
  await render(false, agent, 'other');
  expect(host.textContent).toBe('');
});

it('reports a refused stop accurately even without a fresh status response', async () => {
  const { api, click, render, host } = setup();
  api.teamRepairView.mockResolvedValue({ status, activity });
  api.cancelTeamRepair.mockResolvedValue(false);
  await render();
  await render(true);
  await click('Nacharbeit stoppen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Stopp ist nicht bestätigt');
  expect(host.textContent).not.toContain('Lokal gestoppt');
});
