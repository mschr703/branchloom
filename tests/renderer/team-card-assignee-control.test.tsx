// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamCardAssigneeControl } from '../../src/renderer/components/TeamCardAssigneeControl';
import type { TeamProjectMember } from '../../src/main/team-remote-client';

it('does not send a member again after access disappears from the current roster', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The first try gets no answer. Until it is sent again, the member may lose access.
  const assignTeamCard = vi.fn().mockRejectedValue(new Error('Coordinator is unavailable.'));
  Object.defineProperty(window, 'studio', { configurable: true, value: { assignTeamCard } });
  const member: TeamProjectMember = { id: '00000000-0000-4000-8000-000000000001', displayName: 'Ada',
    role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
    canManageTask: false, canStartAgent: true };
  const card = { id: '00000000-0000-4000-8000-000000000002', revision: 3, assigneeMemberId: null };
  const props = { workspaceId: 'workspace', expectedMemberId: 'reader', projectId: 'project', card, rosterError: '',
    canManageTask: true, onReload: vi.fn().mockResolvedValue(undefined) };
  try {
    await act(async () => { root.render(<TeamCardAssigneeControl {...props} members={[member]} />); });
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, member.id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector<HTMLButtonElement>('.team-card-assignee-edit button')?.disabled).toBe(false);
    await act(async () => { root.render(<TeamCardAssigneeControl {...props} members={[]} />); });
    expect(host.textContent).toContain('Auswahl nicht mehr verfügbar');
    expect(host.querySelector<HTMLButtonElement>('.team-card-assignee-edit button')?.disabled).toBe(true);
    expect(assignTeamCard).toHaveBeenCalledOnce();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
