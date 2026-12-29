// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamCardColumnControl } from '../../src/renderer/components/TeamCardColumnControl';

it('sends a revisioned team move and exposes a stale-card conflict', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const move = vi.fn().mockRejectedValueOnce(new Error('Card changed. Reload before applying this team action.'));
  const reload = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { moveTeamCard: move } });
  try {
    await act(async () => { root.render(<TeamCardColumnControl expectedMemberId="member" workspaceId="workspace" projectId="project" canStartAgent={false}
      card={{ id: 'card', columnId: 'todo', revision: 4 }} columns={[{ id: 'todo', name: 'To Do' },
        { id: 'review', name: 'Review' }]} onReload={reload} />); });
    const select = host.querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'review');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'card', columnId: 'review',
      expectedRevision: 4, expectedAutoStart: false, mutationId: expect.any(String) }));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('inzwischen geändert');
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.inline-error button')!.click(); });
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('shows the host agent consequence and reports a confirmed launch', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const move = vi.fn().mockResolvedValue({ cardId: 'card', columnId: 'run', revision: 5, repeated: false,
    agentLaunch: { state: 'started', agentId: 'agent', sessionId: 'session' } });
  const saved = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { moveTeamCard: move } });
  try {
    await act(async () => { root.render(<TeamCardColumnControl expectedMemberId="member" workspaceId="workspace" projectId="project" canStartAgent
      card={{ id: 'card', columnId: 'todo', revision: 4 }} columns={[{ id: 'todo', name: 'To Do' },
        { id: 'run', name: 'Team run', startsAgent: true }]} onReload={async () => undefined} onSaved={saved} />); });
    const select = host.querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'run');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('.team-card-start-warning')?.textContent).toContain('Git-Worktree');
    await act(async () => { host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ columnId: 'run', expectedAutoStart: true }));
    expect(saved).toHaveBeenCalledWith('started');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('reuses the move ID after a lost coordinator response', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const move = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockResolvedValueOnce({ cardId: 'card', columnId: 'run', revision: 5, repeated: true,
      agentLaunch: { state: 'started', agentId: 'agent', sessionId: 'session' } });
  const saved = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { moveTeamCard: move } });
  try {
    await act(async () => { root.render(<TeamCardColumnControl expectedMemberId="member" workspaceId="workspace" projectId="project" canStartAgent
      card={{ id: 'card', columnId: 'todo', revision: 4 }} columns={[{ id: 'todo', name: 'To Do' },
        { id: 'run', name: 'Run', startsAgent: true }]} onReload={async () => undefined} onSaved={saved} />); });
    const select = host.querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'run');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const button = host.querySelector<HTMLButtonElement>('.secondary-button')!;
    await act(async () => { button.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verbindung unterbrochen');
    await act(async () => { button.click(); });
    expect(move).toHaveBeenCalledTimes(2);
    expect(move.mock.calls[1]?.[0].mutationId).toBe(move.mock.calls[0]?.[0].mutationId);
    expect(saved).toHaveBeenCalledWith('started');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it.each(['other member', 'revoked', 'auto-start enabled', 'disabled', 'removed', 'new revision'] as const)(
  'requires a fresh choice after a live update (%s)', async (change) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    const move = vi.fn().mockResolvedValue({ agentLaunch: null });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { moveTeamCard: move });
    const render = (updated: boolean) => {
      const target = { id: 'target', name: 'Target', startsAgent: ['revoked', 'new revision'].includes(change) || (updated && change === 'auto-start enabled') };
      act(() => root.render(<TeamCardColumnControl expectedMemberId={updated && change === 'other member' ? 'other' : 'member'} workspaceId="workspace" projectId="project"
        card={{ id: 'card', columnId: 'todo', revision: updated && change === 'new revision' ? 5 : 4 }}
        columns={[{ id: 'todo', name: 'To do' }, { id: 'manual', name: 'Review' },
          ...(updated && change === 'removed' ? [] : [target])]}
        canStartAgent={!(updated && change === 'revoked')} disabled={updated && change === 'disabled'}
        onReload={async () => undefined} />));
    };
    try {
      render(false);
      const select = host.querySelector('select')!;
      const button = () => host.querySelector('button');
      expect(button()).toBeNull();
      const choose = (id: string) => act(() => {
        select.value = id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      choose('target');
      expect(button()!.disabled).toBe(false);
      render(true);
      expect(select.disabled).toBe(change === 'disabled');
      expect(select.value).toBe('todo');
      expect(host.querySelector('.team-card-start-warning')).toBeNull();
      expect(button()).toBeNull();
      expect(host.querySelector('[role=status]')?.textContent.includes('Wähle die Spalte noch einmal.') ?? false).toBe(change !== 'disabled');
      if (change === 'revoked') expect(host.querySelector('option[value=target]')).toBeNull();
      render(false);
      expect(button()).toBeNull();
      expect(move).not.toHaveBeenCalled();
      render(true);
      if (change === 'disabled') return;
      const auto = change === 'auto-start enabled';
      choose(auto ? 'target' : 'manual');
      expect(host.textContent).not.toContain('noch einmal');
      expect(Boolean(host.querySelector('.team-card-start-warning'))).toBe(auto);
      const again = button()!;
      await act(async () => { again.click(); again.click(); });
      expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        expectedMemberId: change === 'other member' ? 'other' : 'member',
        columnId: auto ? 'target' : 'manual', expectedAutoStart: auto, expectedRevision: change === 'new revision' ? 5 : 4,
      }));
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

type Shown = { revision: number; columnId?: string };
function mountControl(move: ReturnType<typeof vi.fn>, onReload = async () => undefined) {
  const host = document.createElement('div'), root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { moveTeamCard: move });
  const render = ({ revision, columnId = 'todo' }: Shown) => act(async () => root.render(<TeamCardColumnControl expectedMemberId="member" workspaceId="workspace" projectId="project"
    canStartAgent card={{ id: 'card', columnId, revision }} columns={[{ id: 'todo', name: 'To do' }, { id: 'review', name: 'Review' }, { id: 'done', name: 'Done' }]}
    onReload={onReload} />));
  return { host, render, select: () => host.querySelector('select')!, button: () => host.querySelector<HTMLButtonElement>('.secondary-button')!,
    choose: (id: string) => act(async () => { const select = host.querySelector('select')!; select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); }),
    end: () => { act(() => root.unmount()); vi.unstubAllGlobals(); } };
}

it('keeps a chosen column when somebody else changes the title, and moves the card as it is now', async () => {
  const move = vi.fn().mockResolvedValue({ agentLaunch: null });
  const view = mountControl(move);
  try {
    await view.render({ revision: 4 });
    await view.choose('review');
    await view.render({ revision: 5 });
    expect(view.select().value).toBe('review');
    expect(view.host.querySelector('[role]')).toBeNull();
    await act(async () => view.button().click());
    expect(move).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', expectedMemberId: 'member', projectId: 'project', cardId: 'card', columnId: 'review',
      expectedAutoStart: false, expectedRevision: 5, mutationId: expect.any(String) });
  } finally { view.end(); }
});

it.each(['before', 'after'])('says that a move lost against another change when the new card arrives %s the refusal', async order => {
  let refuse!: (reason: Error) => void;
  const move = vi.fn().mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; })).mockResolvedValue({ agentLaunch: null });
  const view = mountControl(move);
  const answer = () => act(async () => refuse(new Error('Card changed. Reload before applying this team action.')));
  try {
    await view.render({ revision: 4 });
    await view.choose('review');
    await act(async () => view.button().click());
    if (order === 'before') { await view.render({ revision: 5 }); await answer(); } else { await answer(); await view.render({ revision: 5 }); }
    expect(view.select().value).toBe('review');
    expect(view.host.querySelector('[role=alert]')).toBeNull();
    expect(view.host.querySelector('[role=status]')?.textContent).toContain('Noch nicht verschoben.');
    await act(async () => view.button().click());
    expect(move.mock.calls.map(([sent]) => sent.expectedRevision)).toEqual([4, 5]);
    expect(move.mock.calls[1]![0].mutationId).not.toBe(move.mock.calls[0]![0].mutationId);
    expect(view.host.querySelector('[role]')).toBeNull();
  } finally { view.end(); }
});

it('asks again when somebody else moved the card, and stays silent when the own move arrived', async () => {
  const move = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  const view = mountControl(move);
  try {
    await view.render({ revision: 4 });
    await view.choose('review');
    await view.render({ revision: 5, columnId: 'done' });
    expect(view.select().value).toBe('done');
    expect(view.host.querySelector('[role=status]')?.textContent).toContain('Wähle die Spalte noch einmal.');

    await view.choose('review');
    await act(async () => view.button().click());
    expect(view.host.querySelector('[role=alert]')?.textContent).toContain('Die Karte kann bereits verschoben sein.');
    await view.render({ revision: 6, columnId: 'review' });
    expect(view.select().value).toBe('review');
    expect(view.host.querySelector('[role]')).toBeNull();
  } finally { view.end(); }
});
