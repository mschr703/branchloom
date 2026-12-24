// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { QuickPrompts } from '../../src/renderer/components/QuickPrompts';
import type { TeamPromptInput, TeamPromptLibrary, TeamPromptResult } from '../../src/shared/team-prompts';

const scope = { projectId: 'project', team: { workspaceId: 'workspace', expectedMemberId: 'reader' } };
const read = { projectId: scope.projectId, ...scope.team, operation: { action: 'read' } };
function published(): TeamPromptLibrary {
  return { projectId: scope.projectId, workspaceId: scope.team.workspaceId, memberId: scope.team.expectedMemberId,
    canPublish: false, receipt: null,
    entries: [{ id: 'template', authorId: 'author', revision: 2, state: 'published',
      prompt: { name: 'Team review', icon: 'check', message: 'Review {selection}.' } }] };
}

async function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const teamPrompts = vi.fn<(request: TeamPromptInput) => Promise<TeamPromptResult>>(async () => ({ library: published() }));
  vi.stubGlobal('studio', { teamPrompts });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const manager = vi.fn(), run = vi.fn();
  const render = async (target = scope) => {
    await act(async () => root.render(<QuickPrompts language="de" project="Demo" scope={target} runs={[]}
      onManager={manager} onRun={run} />));
  };
  await render();
  const toggle = host.querySelector<HTMLButtonElement>('.quick-prompts-button')!;
  await act(async () => toggle.click());
  const option = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="option"]'))
    .find(button => button.textContent?.includes('Team review'))!;
  await act(async () => option.click());
  const field = host.querySelector<HTMLInputElement>('form input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'private marker');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const apply = host.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
  expect(apply.disabled).toBe(false);
  expect(teamPrompts.mock.calls).toStrictEqual([[read]]);
  return { host, teamPrompts, manager, run, render, toggle, apply };
}

it('rechecks the publication once without the filled value and hands off a single draft on double click', async () => {
  const { host, teamPrompts, manager, run, apply } = await fixture();
  const pending = Promise.withResolvers<TeamPromptResult>();
  teamPrompts.mockReturnValueOnce(pending.promise);
  await act(async () => { apply.click(); apply.click(); });
  expect(teamPrompts.mock.calls).toStrictEqual([[read], [read]]);
  expect(manager).not.toHaveBeenCalled();
  await act(async () => { pending.resolve({ library: published() }); });
  expect(manager).toHaveBeenCalledExactlyOnceWith('Review private marker.');
  expect(run).not.toHaveBeenCalled();
  expect(host.querySelector('.quick-prompts-panel')).toBeNull();
});

it.each(['removed', 'pending', 'id', 'revision', 'author', 'text', 'name', 'icon', 'workspace', 'project', 'member', 'unavailable', 'rejected'])(
  'keeps the panel open and warns when the team prompt cannot be confirmed (%s)', async failure => {
    const { host, teamPrompts, manager, run, apply } = await fixture();
    const library = published();
    const entry = library.entries[0]!;
    switch (failure) {
      case 'removed': library.entries = []; break;
      case 'pending': entry.state = 'pending'; break;
      case 'id': entry.id = 'other'; break;
      case 'revision': entry.revision++; break;
      case 'author': entry.authorId = 'other'; break;
      case 'text': entry.prompt.message = 'Replace {selection}.'; break;
      case 'name': entry.prompt.name = 'Other'; break;
      case 'icon': entry.prompt.icon = 'idea'; break;
      case 'workspace': library.workspaceId = 'other'; break;
      case 'project': library.projectId = 'other'; break;
      case 'member': library.memberId = 'other'; break;
    }
    if (failure === 'unavailable') teamPrompts.mockResolvedValueOnce({ error: 'unavailable' });
    else if (failure === 'rejected') teamPrompts.mockRejectedValueOnce(Error('Unavailable'));
    else teamPrompts.mockResolvedValueOnce({ library });
    await act(async () => apply.click());
    expect(teamPrompts.mock.calls).toStrictEqual([[read], [read]]);
    expect(manager).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(host.querySelector('.quick-prompts-panel [role=alert]')?.textContent?.trim()).toBeTruthy();
  });

it.each(['closing', 'switching projects'])('ignores a late team prompt after %s', async change => {
  const { host, teamPrompts, manager, run, apply, toggle, render } = await fixture();
  const pending = Promise.withResolvers<TeamPromptResult>();
  teamPrompts.mockReturnValueOnce(pending.promise);
  await act(async () => apply.click());
  expect(teamPrompts.mock.calls).toStrictEqual([[read], [read]]);
  if (change === 'closing') await act(async () => toggle.click());
  else await render({ ...scope, projectId: 'another' });
  expect(host.querySelector('.quick-prompts-panel')).toBeNull();
  await act(async () => { pending.resolve({ library: published() }); });
  expect(manager).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});
