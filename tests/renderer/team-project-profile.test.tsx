// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectProfile } from '../../src/renderer/components/TeamProjectProfile';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { projectProfileUpdates } from '../../src/renderer/project-profile-events';
import { profileUnavailable } from '../../src/shared/team-profile';
import { projectProfileConflict, type ProjectProfileInput } from '../../src/shared/team-project-profile';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'm' };
const initial = { projectId: scope.projectId, name: 'Board', picture: null, revision: 3 };
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function setup(editable = true, unsupported = false) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = HTMLDialogElement.prototype.showModal;
  const close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const saved = vi.fn();
  const refresh = vi.fn();
  projectProfileUpdates.addEventListener('saved', refresh);
  cleanup = async () => {
    projectProfileUpdates.removeEventListener('saved', refresh);
    await act(async () => root.unmount());
    host.remove();
    HTMLDialogElement.prototype.showModal = show;
    HTMLDialogElement.prototype.close = close;
  };
  let current = initial;
  const call = vi.fn(async (input: ProjectProfileInput) => {
    if (unsupported) throw Error(profileUnavailable);
    if (input.change) current = { ...current, name: input.change.name, revision: current.revision + 1 };
    return current;
  });
  vi.stubGlobal('studio', { teamProjectProfile: call });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const render = async (target = scope) => act(async () => root.render(<UiLanguageContext.Provider value="en">
    <TeamProjectProfile scope={target} name="Previous" editable={editable} showContact onSaved={saved} />
  </UiLanguageContext.Provider>));
  await render();
  const open = async () => act(async () => host.querySelector('button')!.click());
  const dialog = () => document.querySelector<HTMLDialogElement>('.team-project-editor');
  const save = () => dialog()!.querySelector<HTMLButtonElement>('[type=submit]')!;
  const input = () => dialog()!.querySelector<HTMLInputElement>('label input')!;
  const change = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { call, saved, refresh, render, host, open, dialog, input, change, save };
}

it('updates the displayed title and invalidates lists only after an exact server receipt', async () => {
  const { host, call, open, save, change, saved, refresh, dialog } = await setup();
  expect(host.textContent).toContain('Edit project');
  expect(host.querySelector('[data-project-id="p"]')?.textContent).toBe('Board');
  await open();
  expect(save().disabled).toBe(true);
  await change(' New project ');
  expect(host.textContent).toContain('Board');
  expect(call).toHaveBeenCalledTimes(1);
  call.mockResolvedValueOnce({ ...initial, name: 'Other project', revision: 4 });
  await act(async () => save().click());
  expect(dialog()!.textContent).toContain('could not confirm');
  expect(saved).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => save().click());
  expect(call).toHaveBeenCalledWith({ ...scope, change: { expectedRevision: 3, name: 'New project', picture: null } });
  expect(host.textContent).toContain('New project');
  expect(host.querySelector('[data-project-id="p"]')?.textContent).toBe('New project');
  expect(dialog()).toBeNull();
  expect(saved).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('keeps unsaved text on a conflict until the owner explicitly reloads, and closes on membership change', async () => {
  const { open, call, save, change, input, dialog, saved, render } = await setup();
  await open();
  await change('Draft');
  call.mockRejectedValueOnce(Error(projectProfileConflict));
  await act(async () => save().click());
  expect(input().value).toBe('Draft');
  expect(save().disabled).toBe(true);
  expect(dialog()!.textContent).toContain('The project changed');
  call.mockResolvedValueOnce({ ...initial, name: 'Other device', revision: 4 });
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('form > .secondary-button')!.click());
  expect(input().value).toBe('Other device');
  await render({ ...scope, expectedMemberId: 'different' });
  expect(dialog()).toBeNull();
  expect(saved).not.toHaveBeenCalled();
});

it('confirms the second project and the original title against their own IDs after switching back', async () => {
  const { host, call, render } = await setup();
  host.className = 'team-workspace-switches';
  const title = (id: string) => document.querySelector('.team-workspace-switches [data-project-id="' + id + '"]')?.textContent;
  call.mockResolvedValueOnce({ ...initial, projectId: 'p2', name: 'Private second project' });
  await render({ ...scope, projectId: 'p2' });
  expect(title('p2')).toBe('Private second project');
  expect(title('p')).toBeUndefined();
  await render();
  expect(title('p')).toBe('Board');
  expect(title('p2')).toBeUndefined();
});

it('keeps readers informed and offers no mutation on an older server', async () => {
  const { host, call } = await setup(false);
  expect(host.textContent).toContain('Board');
  expect(host.textContent).toContain('Ask the team owner');
  expect(host.querySelector('button')).toBeNull();
  expect(call).toHaveBeenCalledExactlyOnceWith(scope);
});

it('keeps the existing directory title on an unsupported server', async () => {
  const { host } = await setup(true, true);
  expect(host.textContent).toContain('Previous');
  expect(host.querySelector('[data-project-id]')).toBeNull();
  expect(host.textContent).toContain('does not yet support');
  expect(host.querySelector('button')).toBeNull();
});
