// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectProfile } from '../../src/renderer/components/TeamProjectProfile';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { projectProfileUpdates } from '../../src/renderer/project-profile-events';
import { profileUnavailable } from '../../src/shared/team-profile';
import { projectProfileConflict, type ProjectProfile, type ProjectProfileInput } from '../../src/shared/team-project-profile';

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
  let current: ProjectProfile = initial;
  const call = vi.fn(async (input: ProjectProfileInput) => {
    if (unsupported) throw Error(profileUnavailable);
    if (input.change) {
      const { expectedRevision, ...fields } = input.change;
      if (expectedRevision !== current.revision) throw Error(projectProfileConflict);
      current = { ...current, ...fields, revision: current.revision + 1 };
    }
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
  const description = () => dialog()!.querySelector('textarea')!;
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const change = (value: string) => type(input(), value);
  const describeProject = (value: string) => type(description(), value);
  return { call, saved, refresh, render, host, open, dialog, input, change, description, describeProject, save };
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

it('publishes a description alone only after an exact receipt and explicitly clears it on a later save', async () => {
  const { host, call, open, save, description, describeProject, saved, refresh } = await setup();
  await open();
  expect(description().maxLength).toBe(160);
  expect(description().required).toBe(false);
  await describeProject('  Release notes  ');
  expect(save().disabled).toBe(false);
  const change = { expectedRevision: 3, name: 'Board', picture: null, description: 'Release notes' };
  for (const receipt of [{ ...initial, revision: 4 }, { ...initial, revision: 4, description: 'Other' }]) {
    call.mockResolvedValueOnce(receipt);
    await act(async () => save().click());
    expect(call).toHaveBeenLastCalledWith({ ...scope, change });
    expect(description().value.trim()).toBe(change.description);
    expect(host.textContent).not.toContain(change.description);
    expect(saved).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  }
  await act(async () => save().click());
  expect(host.textContent).toContain(change.description);
  expect(saved).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledOnce();
  await open();
  expect(description().value).toBe(change.description);
  await describeProject('  ');
  await act(async () => save().click());
  expect(call).toHaveBeenCalledWith({ ...scope, change: { ...change, expectedRevision: 4, description: '' } });
  expect(host.textContent).not.toContain(change.description);
  expect(saved).toHaveBeenCalledTimes(2);
});

it('keeps invalid descriptions off the wire and discards a cancelled draft', async () => {
  const { open, call, save, description, describeProject, dialog, saved, refresh } = await setup();
  await open();
  for (const value of ['First\nSecond', 'See /opt/sample/draft']) {
    await describeProject(value);
    expect(description().getAttribute('aria-invalid')).toBe('true');
    await act(async () => save().click());
    expect(description().value).toBe(value);
  }
  await describeProject('Unsaved draft');
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('footer [type=button]')!.click());
  expect(dialog()).toBeNull();
  await open();
  expect(description().value).toBe('');
  expect(call.mock.calls.every(([request]) => !request.change)).toBe(true);
  expect(saved).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it('keeps unsaved text on a conflict until the owner explicitly reloads, and closes on membership change', async () => {
  const { open, call, save, change, input, description, describeProject, dialog, saved, render } = await setup();
  await open();
  await change('Draft');
  await describeProject('Local draft');
  call.mockRejectedValueOnce(Error(projectProfileConflict));
  await act(async () => save().click());
  expect(input().value).toBe('Draft');
  expect(description().value).toBe('Local draft');
  expect(call).toHaveBeenCalledTimes(2);
  expect(save().disabled).toBe(true);
  expect(dialog()!.textContent).toContain('The project changed');
  call.mockResolvedValueOnce({ ...initial, name: 'Other device', description: 'Latest notes', revision: 4 });
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('form > .secondary-button')!.click());
  expect(input().value).toBe('Other device');
  expect(description().value).toBe('Latest notes');
  expect(save().disabled).toBe(true);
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
