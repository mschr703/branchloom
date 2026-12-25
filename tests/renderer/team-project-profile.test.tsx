// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { ProjectMonogram } from '../../src/renderer/components/ProjectMonogram';
import { namedProjectOwner, ProjectDialog, TeamProjectProfile } from '../../src/renderer/components/TeamProjectProfile';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { useProjectMarks } from '../../src/renderer/project-marks';
import { projectProfileUpdates } from '../../src/renderer/project-profile-events';
import { profileUnavailable } from '../../src/shared/team-profile';
import { projectProfileConflict, type ProjectProfile, type ProjectProfileDetails,
  type ProjectProfileInput } from '../../src/shared/team-project-profile';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'm' };
const initial = { projectId: scope.projectId, name: 'Board', picture: null, revision: 3 };
const details: ProjectProfileDetails = { color: 'teal', goal: 'Ship the first release', standards: 'Review every change' };
const emptyDetails: ProjectProfileDetails = { color: 'none', goal: '', standards: '' };
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function setup({ editable = true, unsupported = false, profile = initial }: {
  editable?: boolean; unsupported?: boolean; profile?: ProjectProfile;
} = {}) {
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
  let current: ProjectProfile = profile;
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
  const render = async (target = scope, canEdit = editable) => act(async () => root.render(<UiLanguageContext.Provider value="en">
    <TeamProjectProfile scope={target} name="Previous" editable={canEdit} showContact onSaved={saved} />
  </UiLanguageContext.Provider>));
  await render();
  const renderNode = (node: ReactNode) => act(async () => root.render(<UiLanguageContext.Provider value="en">{node}</UiLanguageContext.Provider>));
  const open = async () => act(async () => host.querySelector('button')!.click());
  const dialog = () => document.querySelector<HTMLDialogElement>('.team-project-editor');
  const save = () => dialog()!.querySelector<HTMLButtonElement>('[type=submit]')!;
  const input = () => dialog()!.querySelector<HTMLInputElement>('label input')!;
  const description = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea[name=description]')!;
  const color = () => dialog()!.querySelector<HTMLSelectElement>('select[name=color]')!;
  const goal = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea[name=goal]')!;
  const standards = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea[name=standards]')!;
  const draft = () => ({ color: color().value, goal: goal().value, standards: standards().value });
  const expand = async (title: string) => {
    const summary = [...dialog()!.querySelectorAll('summary')].find(item => item.textContent?.trim() === title)!;
    const section = summary.closest('details')!;
    if (!section.open) await act(async () => summary.click());
    expect(section.open).toBe(true);
    return section;
  };
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const change = (value: string) => type(input(), value);
  const describeProject = (value: string) => type(description(), value);
  const chooseColor = (value: ProjectProfileDetails['color']) => act(async () => {
    color().value = value;
    color().dispatchEvent(new Event('change', { bubbles: true }));
  });
  const editDetails = async (value: ProjectProfileDetails) => {
    await expand('General');
    await chooseColor(value.color);
    await type(goal(), value.goal);
    await expand('Repositories and rules');
    await type(standards(), value.standards);
  };
  const writes = () => call.mock.calls.map(([request]) => request.change).filter(Boolean);
  return { call, saved, refresh, render, renderNode, host, open, dialog, input, change, description, describeProject, save,
    color, chooseColor, goal, standards, draft, expand, type, editDetails, writes };
}

it.each([['Board plan', 'B'], ['\u{1F6B2} rental', '\u{1F6B2}'], ['', '·']])('shows the letter of the project list for %j', async (name, letter) => {
  const ui = await setup({ profile: { ...initial, name } });
  await ui.open();
  expect(ui.dialog()!.querySelector('.profile-preview')!.textContent).toBe(letter);
  await ui.renderNode(<ProjectMonogram name={name} />);
  expect(document.querySelector('.project-monogram')!.textContent).toBe(letter);
});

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

it('groups labeled fields separately from read-only access information for owners', async () => {
  const { open, dialog, expand, color, chooseColor, goal, standards, save } = await setup();
  await open();
  expect([...dialog()!.querySelectorAll('details')].map(section => section.open)).toEqual([false, false, false]);
  const general = await expand('General');
  expect(general.contains(color())).toBe(true);
  expect(color().labels?.[0]?.textContent).toContain('Project color');
  expect([...color().options].map(option => option.value)).toEqual(['none', 'teal', 'blue', 'plum', 'ochre']);
  await chooseColor('ochre');
  expect(save().disabled).toBe(false);
  await chooseColor('none');
  expect(save().disabled).toBe(true);
  expect(general.contains(goal())).toBe(true);
  expect(goal().labels?.[0]?.textContent).toContain('Project goal');
  const rules = await expand('Repositories and rules');
  expect(rules.contains(standards())).toBe(true);
  expect(standards().labels?.[0]?.textContent).toContain('Team standards');
  expect(rules.textContent).toContain('for reference only');
  expect(rules.textContent).toMatch(/Git.*unchanged/);
  const access = await expand('Access');
  expect(access.textContent).toContain('You are the team owner');
  expect(access.textContent).toContain('Everyone with project access can read');
  expect(access.textContent).toContain('Only the team owner can edit');
  expect(access.querySelector('input, select, textarea, button')).toBeNull();
  expect(save().disabled).toBe(true);
});

it('keeps a rejected draft on older servers and publishes details only after an exact receipt', async () => {
  const { open, call, save, editDetails, draft, host, dialog, saved, refresh } = await setup();
  await open();
  expect(draft()).toEqual(emptyDetails);
  await editDetails(details);
  const change = { expectedRevision: 3, name: 'Board', picture: null, details };
  call.mockRejectedValueOnce(Error('Invalid request body'));
  await act(async () => save().click());
  expect(dialog()!.querySelector('[role=alert]')?.textContent).toContain('team server');
  expect(draft()).toEqual(details);
  expect(call).toHaveBeenCalledTimes(2);
  for (const receipt of [{ ...initial, revision: 4 }, { ...initial, revision: 4, details: { ...details, goal: 'Other' } }]) {
    call.mockResolvedValueOnce(receipt);
    await act(async () => save().click());
    expect(call).toHaveBeenLastCalledWith({ ...scope, change });
    expect(draft()).toEqual(details);
    expect(host.textContent).not.toContain(details.goal);
    expect(saved).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  }
  await act(async () => save().click());
  expect(dialog()).toBeNull();
  expect(saved).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledOnce();
  await open();
  expect(draft()).toEqual(details);
  expect(save().disabled).toBe(true);
});

it('preserves omitted fields on legacy writes and sends all three details on edits and explicit reset', async () => {
  const profile = { ...initial, description: 'Release notes', details };
  const { open, call, change, save, describeProject, editDetails, draft, writes, host, saved } = await setup({ profile });
  const renamed = { name: 'New board', picture: null };
  await open();
  await change(renamed.name);
  call.mockResolvedValueOnce({ ...initial, ...renamed, description: profile.description, revision: 4 });
  await act(async () => save().click());
  expect(saved).not.toHaveBeenCalled();
  expect(draft()).toEqual(details);
  await act(async () => save().click());
  await open();
  await describeProject('New notes');
  await act(async () => save().click());
  await open();
  expect(draft()).toEqual(details);
  await editDetails({ ...details, goal: '  Ship the second release  ' });
  await act(async () => save().click());
  await open();
  const updated = { ...details, goal: 'Ship the second release' };
  expect(draft()).toEqual(updated);
  await editDetails(emptyDetails);
  await act(async () => save().click());
  expect(writes()).toStrictEqual([
    { ...renamed, expectedRevision: 3 }, { ...renamed, expectedRevision: 3 },
    { ...renamed, expectedRevision: 4, description: 'New notes' },
    { ...renamed, expectedRevision: 5, details: updated },
    { ...renamed, expectedRevision: 6, details: emptyDetails },
  ]);
  expect(host.textContent).toContain('New notes');
  expect(host.textContent).not.toContain(updated.goal);
  expect(host.querySelector('details')).toBeNull();
  await open();
  expect(draft()).toEqual(emptyDetails);
  expect(save().disabled).toBe(true);
});

it('validates goals and standards independently before sending any changes', async () => {
  const { open, expand, goal, standards, type, save, writes } = await setup();
  await open();
  await expand('General');
  await expand('Repositories and rules');
  for (const field of [goal(), standards()]) {
    expect(field.maxLength).toBe(160);
    expect(field.required).toBe(false);
    for (const value of ['First\nSecond', 'Trailing break\n', 'See /opt/sample/draft', 'A'.repeat(161)]) {
      await type(field, value);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(save().disabled).toBe(true);
      await act(async () => save().click());
      expect(field.value).toBe(value);
    }
    await type(field, 'A'.repeat(160));
    expect(save().disabled).toBe(false);
    await type(field, '');
    expect(save().disabled).toBe(true);
  }
  expect(writes()).toEqual([]);
});

it('keeps invalid descriptions off the wire and discards a cancelled draft', async () => {
  const { open, call, save, description, describeProject, editDetails, draft, dialog, saved, refresh } = await setup();
  await open();
  for (const value of ['First\nSecond', 'See /opt/sample/draft']) {
    await describeProject(value);
    expect(description().getAttribute('aria-invalid')).toBe('true');
    await act(async () => save().click());
    expect(description().value).toBe(value);
  }
  await describeProject('Unsaved draft');
  await editDetails(details);
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('footer [type=button]')!.click());
  expect(dialog()).toBeNull();
  await open();
  expect(description().value).toBe('');
  expect(draft()).toEqual(emptyDetails);
  expect(call.mock.calls.every(([request]) => !request.change)).toBe(true);
  expect(saved).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it('keeps unsaved text on a conflict until the owner explicitly reloads, and closes on membership change', async () => {
  const { open, call, save, change, input, description, describeProject, editDetails, draft,
    color, goal, standards, dialog, saved, render } = await setup();
  await open();
  await change('Draft');
  await describeProject('Local draft');
  await editDetails(details);
  call.mockRejectedValueOnce(Error(projectProfileConflict));
  await act(async () => save().click());
  expect(input().value).toBe('Draft');
  expect(description().value).toBe('Local draft');
  expect(draft()).toEqual(details);
  expect(color().disabled).toBe(true);
  expect(goal().readOnly).toBe(true);
  expect(standards().readOnly).toBe(true);
  expect(call).toHaveBeenLastCalledWith({ ...scope, change: {
    expectedRevision: 3, name: 'Draft', picture: null, description: 'Local draft', details,
  } });
  expect(call).toHaveBeenCalledTimes(2);
  expect(save().disabled).toBe(true);
  expect(dialog()!.textContent).toContain('The project changed');
  const latest: ProjectProfileDetails = { color: 'plum', goal: 'Publish an update', standards: 'Keep notes' };
  call.mockResolvedValueOnce({ ...initial, name: 'Other device', description: 'Latest notes', revision: 4, details: latest });
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('form > .secondary-button')!.click());
  expect(input().value).toBe('Other device');
  expect(description().value).toBe('Latest notes');
  expect(draft()).toEqual(latest);
  expect(color().disabled).toBe(false);
  expect(goal().readOnly).toBe(false);
  expect(standards().readOnly).toBe(false);
  expect(save().disabled).toBe(true);
  await render({ ...scope, expectedMemberId: 'different' });
  expect(dialog()).toBeNull();
  expect(saved).not.toHaveBeenCalled();
});

it('keeps the explicitly reloaded profile and revision when reopened before the next read finishes', async () => {
  const { host, open, call, save, change, dialog, input, draft, saved, refresh, writes } = await setup();
  await open();
  await change('Draft');
  call.mockRejectedValueOnce(Error(projectProfileConflict));
  await act(async () => save().click());
  const latest = { ...initial, name: 'Updated board', details, revision: 7 };
  call.mockResolvedValueOnce(latest);
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('form > .secondary-button')!.click());
  call.mockReturnValueOnce(new Promise<ProjectProfile>(() => {}));
  await act(async () => dialog()!.querySelector<HTMLButtonElement>('footer [type=button]')!.click());
  expect(call).toHaveBeenNthCalledWith(4, scope);
  expect(host.querySelector('[data-project-id="p"]')?.textContent).toBe(latest.name);
  expect(host.textContent).toContain(details.goal);
  await open();
  expect(input().value).toBe(latest.name);
  expect(draft()).toEqual(details);
  expect(save().disabled).toBe(true);
  expect(saved).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  await change('Final board');
  call.mockResolvedValue({ ...latest, name: 'Final board', revision: 8 });
  await act(async () => save().click());
  expect(writes()).toEqual([
    { expectedRevision: 3, name: 'Draft', picture: null },
    { expectedRevision: 7, name: 'Final board', picture: null },
  ]);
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

it.each(['ProjectDialog', 'TeamProjectProfile'])('ignores a late %s read after leaving and returning to the same project', async view => {
  const { host, call, renderNode } = await setup();
  const target = { ...scope, projectId: 'marker-' + view };
  const earlier = Promise.withResolvers<ProjectProfile>();
  const close = vi.fn();
  function Marker() {
    const mark = useProjectMarks(undefined, []);
    return <output>{mark(target)?.color}</output>;
  }
  const visit = (next: typeof scope) => renderNode(<>
    <Marker />
    {view === 'ProjectDialog'
      ? <ProjectDialog key={next.projectId} scope={next} name="Board" editable close={close} />
      : <TeamProjectProfile scope={next} name="Board" editable />}
  </>);
  call.mockReturnValueOnce(earlier.promise);
  await visit(target);
  expect(call).toHaveBeenLastCalledWith(target);
  await visit(scope);
  call.mockResolvedValueOnce({ ...initial, projectId: target.projectId, revision: 4, details });
  await visit(target);
  expect(host.querySelector('output')!.textContent).toBe('teal');
  await act(async () => earlier.resolve({ ...initial, projectId: target.projectId, details: { ...details, color: 'plum' } }));
  expect(host.querySelector('output')!.textContent).toBe('teal');
});

it('closes the owner draft on loss of edit access and shows readers only saved details with a color name', async () => {
  const { host, open, render, editDetails, dialog, writes } = await setup({ profile: { ...initial, details } });
  await open();
  await editDetails({ color: 'blue', goal: 'Draft goal', standards: 'Draft rules' });
  await render(scope, false);
  expect(dialog()).toBeNull();
  const summary = host.querySelector<HTMLElement>('details > summary')!;
  await act(async () => summary.click());
  const reader = summary.closest('details')!;
  expect(reader.open).toBe(true);
  expect(reader.textContent).toContain('Teal');
  expect(reader.textContent).toContain(details.goal);
  expect(reader.textContent).toContain(details.standards);
  expect(reader.textContent).toContain('for reference only');
  expect(host.textContent).toContain('Ask the team owner');
  expect(host.textContent).not.toMatch(/Draft goal|Draft rules|Blue|You are the team owner/);
  expect(host.querySelector('button, input, textarea, select')).toBeNull();
  expect(writes()).toEqual([]);
});

it('clears stale details and lets readers retry a failed refresh without edit access', async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  onTestFinished(() => { vi.useRealTimers(); });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { host, call, dialog } = await setup({ editable: false, profile: { ...initial, details } });
  expect(host.textContent).toContain(details.goal);
  call.mockRejectedValueOnce(Error('Offline'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  const status = host.querySelector('[role=status]');
  expect(status?.textContent).toContain('could not confirm');
  const retry = status!.querySelector('button')!;
  expect(retry.textContent).toBe('Check again');
  expect(host.querySelectorAll('button')).toHaveLength(1);
  expect(host.querySelector('details, input, textarea, select')).toBeNull();
  expect(host.textContent).not.toContain(details.goal);
  expect(host.textContent).not.toContain(details.standards);
  await act(async () => retry.click());
  expect(call.mock.calls).toEqual([[scope], [scope], [scope]]);
  expect(host.textContent).toContain(details.goal);
  expect(host.querySelector('[role=status], button, input, textarea, select')).toBeNull();
  expect(dialog()).toBeNull();
});

it('keeps readers informed and offers no mutation on an older server', async () => {
  const { host, call } = await setup({ editable: false });
  expect(host.textContent).toContain('Board');
  expect(host.textContent).toContain('Ask the team owner');
  expect(host.querySelector('button')).toBeNull();
  expect(call).toHaveBeenCalledExactlyOnceWith(scope);
});

it('keeps the existing directory title on an unsupported server', async () => {
  const { host } = await setup({ unsupported: true });
  expect(host.textContent).toContain('Previous');
  expect(host.querySelector('[data-project-id]')).toBeNull();
  expect(host.textContent).toContain('does not yet support');
  expect(host.querySelector('button')).toBeNull();
});

async function openDialog(editable: boolean, answer: () => Promise<unknown>, members: () => Promise<unknown> = async () => []) {
  const context = await setup();
  const close = vi.fn();
  const teamProjectProfile = vi.fn(answer);
  vi.stubGlobal('studio', { teamProjectProfile, teamProjectMembers: vi.fn(members) });
  await context.renderNode(<ProjectDialog scope={scope} name="Board" editable={editable} close={close} />);
  return { ...context, close, teamProjectProfile, info: () => document.querySelector<HTMLDialogElement>('.team-project-info') };
}

it('opens the editor directly for the owner, refreshes the lists and closes', async () => {
  let current: ProjectProfile = { ...initial, details: emptyDetails };
  const context = await openDialog(true, async () => current);
  expect(context.info()).toBeNull();
  expect(context.dialog()?.open).toBe(true);
  current = { ...current, name: 'Orchard', revision: 4 };
  await context.change('Orchard');
  await act(async () => context.save().click());
  expect(context.teamProjectProfile).toHaveBeenLastCalledWith({ ...scope, change: { expectedRevision: 3, name: 'Orchard', picture: null } });
  expect(context.refresh).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

it('shows members the saved details without any field and names the only owner', async () => {
  const owner = { id: 'o', role: 'owner', displayName: 'Mira', projectAccess: 'edit' };
  const context = await openDialog(false, async () => ({ ...initial, description: 'Short text', details }),
    async () => [owner, { id: 'm', role: 'editor', displayName: 'Jo', projectAccess: 'edit' }]);
  const info = context.info()!;
  expect(context.dialog()).toBeNull();
  expect(info.querySelector('input, textarea, select, form')).toBeNull();
  for (const text of ['Board', 'Short text', 'Teal', details.goal, details.standards, 'Ask the team owner (Mira)'])
    expect(info.textContent).toContain(text);
  await act(async () => info.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(context.close).toHaveBeenCalledOnce();
  expect(namedProjectOwner([owner, { ...owner, id: 'p' }] as never, 'm')).toBeUndefined();
  expect(namedProjectOwner([owner] as never, 'o')).toBeUndefined();
});

function dialogClock() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const tick = (ms = 30_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  return { hidden, tick };
}

it('refreshes details and the owner contact in the open reader every 30 seconds without overlapping reads', async () => {
  const { hidden, tick } = dialogClock();
  let displayName = 'Mira';
  const members = vi.fn(async () => [{ id: 'o', role: 'owner', displayName, projectAccess: 'edit' }]);
  const { info, teamProjectProfile, refresh } = await openDialog(false, async () => ({ ...initial, details }), members);
  expect(info()!.textContent).toContain('Ask the team owner (Mira)');
  hidden.mockReturnValue(true);
  await tick();
  expect(members).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  const next = Promise.withResolvers<ProjectProfile>();
  teamProjectProfile.mockReturnValueOnce(next.promise);
  displayName = 'Jo';
  await tick(29_999);
  expect(teamProjectProfile).toHaveBeenCalledOnce();
  await tick(1);
  expect(teamProjectProfile).toHaveBeenCalledTimes(2);
  await tick();
  expect(teamProjectProfile).toHaveBeenCalledTimes(2);
  await act(async () => next.resolve({ ...initial, revision: 4, name: 'Orchard',
    details: { color: 'blue', goal: 'Second release', standards: 'Review in pairs' } }));
  for (const text of ['Orchard', 'Blue', 'Second release', 'Review in pairs', 'Ask the team owner (Jo)'])
    expect(info()!.textContent).toContain(text);
  expect(info()!.textContent).not.toContain(details.goal);
  expect(refresh).not.toHaveBeenCalled();
});

it('hides unconfirmed details after a failed dialog refresh and lets the reader retry', async () => {
  const { tick } = dialogClock();
  const { info, teamProjectProfile } = await openDialog(false, async () => ({ ...initial, details }));
  teamProjectProfile.mockRejectedValueOnce(Error('Offline'));
  await tick();
  expect(info()!.querySelector('[role=alert]')?.textContent).toContain('could not confirm');
  expect(info()!.querySelector('dl, .team-project-info-owner')).toBeNull();
  expect(info()!.textContent).not.toContain(details.goal);
  await act(async () => info()!.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(teamProjectProfile.mock.calls).toEqual([[scope], [scope], [scope]]);
  expect(info()!.textContent).toContain(details.goal);
  expect(info()!.querySelector('[role=alert], form')).toBeNull();
});

it('refreshes the profile past a pending contact read and ignores its late answer', async () => {
  const { tick } = dialogClock();
  const owner = { id: 'o', role: 'owner', displayName: 'Mira', projectAccess: 'edit' };
  const late = Promise.withResolvers<(typeof owner)[]>();
  const members = vi.fn(async () => [owner]);
  const { info, teamProjectProfile, renderNode, close } = await openDialog(false, async () => initial, members);
  expect(info()!.textContent).toContain('Mira');
  members.mockReturnValueOnce(late.promise).mockResolvedValueOnce([{ ...owner, displayName: 'Jo' }]);
  teamProjectProfile.mockResolvedValueOnce({ ...initial, revision: 4, name: 'Orchard' })
    .mockResolvedValueOnce({ ...initial, revision: 5, name: 'Garden' });
  await tick();
  expect(info()!.textContent).toContain('Orchard');
  expect(info()!.textContent).not.toContain('Mira');
  await tick();
  expect(info()!.textContent).toContain('Garden');
  expect(info()!.textContent).toContain('Ask the team owner (Jo)');
  await act(async () => late.resolve([owner]));
  expect(info()!.textContent).toContain('Ask the team owner (Jo)');
  await act(async () => info()!.querySelector<HTMLButtonElement>('header button')!.click());
  expect(close).toHaveBeenCalledOnce();
  await renderNode(null);
  await tick();
  expect(teamProjectProfile).toHaveBeenCalledTimes(3);
  expect(members).toHaveBeenCalledTimes(3);
});

it('does not start a second read if the reader retries during automatic recovery', async () => {
  const { tick } = dialogClock();
  const { info, teamProjectProfile } = await openDialog(false, async () => initial);
  const recovery = Promise.withResolvers<ProjectProfile>();
  teamProjectProfile.mockRejectedValueOnce(Error('Offline')).mockReturnValueOnce(recovery.promise);
  await tick();
  const retry = () => info()!.querySelector<HTMLButtonElement>('[role=alert] button');
  expect(retry()?.disabled).toBe(false);
  await tick();
  expect(teamProjectProfile).toHaveBeenCalledTimes(3);
  await act(async () => retry()?.click());
  expect(teamProjectProfile).toHaveBeenCalledTimes(3);
  await act(async () => recovery.resolve({ ...initial, revision: 4, details }));
  expect(info()!.textContent).toContain(details.goal);
  expect(info()!.querySelector('[role=alert]')).toBeNull();
});

it('leaves the owner draft and its original revision alone while the editor is open', async () => {
  const { tick } = dialogClock();
  const { change, input, teamProjectProfile } = await openDialog(true, async () => initial);
  await change('Unsaved project name');
  await tick(60_000);
  expect(teamProjectProfile).toHaveBeenCalledExactlyOnceWith(scope);
  expect(input().value).toBe('Unsaved project name');
});

it('explains a failed read and tries again', async () => {
  let answer = () => Promise.reject<ProjectProfile>(Error('offline'));
  const context = await openDialog(true, () => answer());
  expect(context.info()?.querySelector('[role=alert]')?.textContent).toContain('could not confirm');
  answer = async () => initial;
  await act(async () => context.info()!.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(context.info()).toBeNull();
  expect(context.dialog()?.open).toBe(true);
  await context.renderNode(null);
  const older = await openDialog(true, async () => { throw Error(profileUnavailable); });
  expect(older.info()?.querySelector('[role=alert]')?.textContent).toContain('does not yet support');
  expect(older.info()?.querySelector('[role=alert] button')).toBeNull();
});

it('changes a project on this device without any team field', async () => {
  const context = await setup();
  const close = vi.fn();
  let answer: () => Promise<unknown> = async () => ({ ...initial, name: 'C:/Atlas', revision: 0, details: emptyDetails });
  const localProjectProfile = vi.fn((_input: unknown) => answer());
  vi.stubGlobal('studio', { localProjectProfile });
  await context.renderNode(<ProjectDialog scope={{ projectId: 'p' }} name="Atlas" editable close={close} />);
  const form = context.dialog()!;
  expect(form.querySelectorAll('textarea, details')).toHaveLength(0);
  expect(form.textContent).not.toMatch(/team/i);
  // An existing name may contain anything. Only a new one has to fit.
  await context.chooseColor('ochre');
  answer = async () => { throw Error('disk full'); };
  await act(async () => context.save().click());
  expect(form.querySelector('[role=alert]')?.textContent).toBe('That didn’t work. Please try again.');
  answer = async () => { throw Error(projectProfileConflict); };
  await act(async () => context.save().click());
  expect(form.querySelector('[role=alert]')?.textContent).toContain('Reload');
  answer = async () => ({ ...initial, name: 'C:/Atlas', revision: 4, details: emptyDetails });
  await act(async () => [...form.querySelectorAll('button')].find(button => button.textContent === 'Discard draft and reload')!.click());
  await context.change('Orchard');
  answer = async () => ({ ...initial, name: 'Orchard', revision: 5, details: { ...emptyDetails } });
  await act(async () => context.save().click());
  expect(localProjectProfile).toHaveBeenLastCalledWith({ projectId: 'p',
    change: { expectedRevision: 4, name: 'Orchard', picture: null, color: 'none' } });
  expect(close).toHaveBeenCalledOnce();
  expect(context.refresh).toHaveBeenCalledOnce();
});
