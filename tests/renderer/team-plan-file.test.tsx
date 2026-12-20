// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenPlanCopy, SavePlanCopy } from '../../src/renderer/components/TeamPlanFile';
import type { AccountTeam } from '../../src/renderer/components/AccountDirectory';

const team: AccountTeam = { source: 'personal', workspaceId: 'ws', workspaceName: 'Example',
  memberId: 'owner', displayName: 'Sample', role: 'owner', projects: [{ id: 'one', name: 'Park' }, { id: 'two', name: 'Pier' }] };

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = { saveTeamPlanCopy: vi.fn(), openTeamPlanCopy: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'local-owner' } }) };
  vi.stubGlobal('studio', api);
  const parent = document.createElement('main');
  document.body.append(parent);
  const root = createRoot(parent);
  const busy = vi.fn();
  const render = (value?: AccountTeam) => act(async () => root.render(value
    ? <SavePlanCopy team={value} busy={busy} /> : <OpenPlanCopy />));
  const click = (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  return { render, click, busy, api, unmount: async () => {
    await act(async () => root.unmount()); parent.remove();
  } };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('saves only on request, pins the selected project and distinguishes existing files', async () => {
  const f = setup();
  try {
    await f.render({ ...team, role: 'editor' });
    expect(document.querySelector('button')).toBeNull();
    await f.render(team);
    const select = document.querySelector('select')!;
    await act(async () => { select.value = 'two'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(f.api.saveTeamPlanCopy).not.toHaveBeenCalled();
    f.api.saveTeamPlanCopy.mockRejectedValueOnce(Error('PLAN_COPY_EXISTS local path'));
    await f.click('button');
    expect(f.api.saveTeamPlanCopy).toHaveBeenLastCalledWith({ workspaceId: 'ws', projectId: 'two', expectedMemberId: 'owner' });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('existiert bereits');
    expect(document.body.textContent).not.toContain('local path');
    f.api.saveTeamPlanCopy.mockResolvedValueOnce({ cards: 2, nodes: 1, omissions: ['local-attachments'] });
    await f.render({ ...team, source: 'local', memberId: '' });
    await f.click('button');
    expect(f.api.saveTeamPlanCopy).toHaveBeenLastCalledWith({ workspaceId: 'ws', projectId: 'two', expectedMemberId: 'local-owner' });
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Lokale Anhänge');
    expect(f.busy).toHaveBeenLastCalledWith(false);
  } finally { await f.unmount(); }
});

it('reads literal text with no team connection, navigates the plan and forgets it on close', async () => {
  const f = setup();
  const proto = HTMLDialogElement.prototype;
  const prev = Object.getOwnPropertyDescriptors(proto);
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  try {
    const when = new Date().toISOString();
    f.api.openTeamPlanCopy.mockResolvedValue({
      projectName: 'Pier', exportedAt: when, columns: [{ id: 'a', name: 'Now' }], omissions: [],
      cards: [{ id: 'one', columnId: 'a', title: '<i>Text only</i>', labels: [], priority: 'none' }],
      whiteboard: { sections: [], nodes: [{ id: '1', title: 'Sketch', checklistItems: [], sectionId: null }], edges: [], lines: [] },
      agreements: [{ cardIds: ['one'], agreement: 'Keep contrast', updatedAt: when, stale: true }],
    });
    await f.render();
    await f.click('main button');
    expect(document.body.textContent).toContain('<i>Text only</i>');
    expect(document.querySelector('dialog i')).toBeNull();
    await f.click('dialog nav button:nth-child(2)');
    expect(document.body.textContent).toContain('Sketch');
    await f.click('dialog nav button:nth-child(3)');
    expect(document.body.textContent).toContain('Keep contrast');
    expect(document.body.textContent).toContain('Überprüfung nötig');
    await f.click('dialog header button');
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain('Keep contrast');
    expect(f.api.teamWorkspace).not.toHaveBeenCalled();
    expect(f.api.saveTeamPlanCopy).not.toHaveBeenCalled();
  } finally {
    await f.unmount();
    for (const key of ['showModal', 'close'] as const) {
      if (prev[key]) Object.defineProperty(proto, key, prev[key]);
      else Reflect.deleteProperty(proto, key);
    }
  }
});
