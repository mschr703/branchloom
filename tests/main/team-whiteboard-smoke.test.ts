// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { editTeamWhiteboardDraft, selectTeamDraft, waitForDraftEditors } from '../../scripts/team-whiteboard-smoke.mjs';

const title = 'Shared box';
const pending = 'Speichert automatisch…';
const saved = 'Alle Änderungen gespeichert';

const draft = { id: 'target', title, description: 'Shared text', x: 428 };

function profile() {
  const root = document.implementation.createHTMLDocument();
  root.body.innerHTML = `<section class="team-shared-whiteboard">
    <div class="team-wb-toolbar"><button class="team-wb-tool-add"></button></div>
    <div class="team-wb-status">Live verbunden</div>
    <div class="team-wb-node" data-id="other">Shared box</div>
    <div class="team-wb-node" data-id="target">Shared box</div>
    <aside class="team-wb-inspector"></aside></section>`;
  const target = root.querySelector<HTMLElement>('[data-id=target]')!;
  target.checkVisibility = () => !target.hidden;
  const other = vi.spyOn(root.querySelector<HTMLElement>('[data-id=other]')!, 'click');
  const inspector = root.querySelector('aside')!;
  const previous = () => { inspector.innerHTML = '<form><h4>Verknüpfte Aufgabe</h4><input disabled></form>'; };
  const selected = () => {
    inspector.innerHTML = `<form><h4>Box bearbeiten</h4><input value="Shared box">
      <textarea>Shared text</textarea><div class="team-wb-coordinates"><input type="number" value="428"></div>
      <p class="team-wb-save-status">${saved}</p></form>`;
  };
  previous();
  const click = vi.spyOn(target, 'click').mockImplementation(selected);
  const probe = () => selectTeamDraft(draft, root);
  return { target, inspector, previous, selected, click, other, probe, page: { evaluate: async () => probe() } };
}

it.each(['owner', 'member'])('waits for both drafts when %s is ready first and a late snapshot replaces a form', async first => {
  const owner = profile(), member = profile();
  const pages = first === 'member' ? { member: member.page, owner: owner.page } : { owner: owner.page, member: member.page };
  if (first === 'member') {
    member.selected();
    // The node exists on both canvases, but the owner still sees the creation form.
    owner.inspector.innerHTML = '<form><h4>Neue Bereich</h4><input value="Shared box"></form>';
  } else {
    owner.selected();
    member.target.hidden = true;
  }
  const poll = async (check: () => Promise<boolean>) => {
    expect(await check()).toBe(false);
    expect(owner.click).not.toHaveBeenCalled();
    expect(member.click).not.toHaveBeenCalled();
    owner.selected();
    member.target.hidden = false;
    if (first === 'owner') expect(await check()).toBe(false);
    expect(await check()).toBe(false);
    owner.previous();
    expect(await check()).toBe(false);
    expect(await check()).toBe(false);
    expect(await check()).toBe(true);
  };
  await waitForDraftEditors(poll, pages, draft);
  expect(owner.click).toHaveBeenCalledOnce();
  expect(member.click).toHaveBeenCalledTimes(first === 'member' ? 0 : 1);
  expect(owner.other).not.toHaveBeenCalled();
  expect(member.other).not.toHaveBeenCalled();
});

it('retries an ignored clean selection, never clicks through a pending save or accepts stale coordinates', () => {
  const view = profile();
  view.selected();
  const status = view.inspector.querySelector('p')!;
  const position = view.inspector.querySelector<HTMLInputElement>('input[type=number]')!;
  position.value = '10';
  for (const message of [pending, 'Speichert…', 'Änderung nicht bestätigt']) {
    status.textContent = message;
    expect(view.probe().ready).toBe(false);
  }
  expect(view.click).not.toHaveBeenCalled();
  status.textContent = saved;
  view.click.mockImplementationOnce(() => {});
  expect(view.probe().ready).toBe(false);
  expect(view.probe().ready).toBe(false);
  expect(view.probe().ready).toBe(true);
  expect(view.click).toHaveBeenCalledTimes(2);
});

function inspector() {
  vi.useFakeTimers();
  document.body.innerHTML = `<aside class="team-wb-inspector"><form>
    <input value="Shared box"><textarea></textarea>
    <div class="team-wb-coordinates"><input type="number" value="10"></div>
    <p class="team-wb-save-status"></p>
  </form></aside>`;
  const form = document.querySelector('form')!;
  const status = form.querySelector('p')!;
  status.textContent = saved;
  const text = form.querySelector('textarea')!;
  const name = form.querySelector('input')!;
  const x = form.querySelector<HTMLInputElement>('input[type=number]')!;
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
  return { form, status, text, name, x, disconnect };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

it.each([5, 700])('captures a %i ms dirty state before a delayed debugger poll, with no title edit or submit', async duration => {
  const { form, status, text, name, disconnect } = inspector();
  const submit = vi.spyOn(form, 'requestSubmit');
  const titleChanged = vi.fn();
  name.addEventListener('input', titleChanged);
  text.addEventListener('input', () => {
    setTimeout(() => { status.textContent = pending; }, 1);
    setTimeout(() => { status.textContent = saved; }, 1 + duration);
  });
  const editing = editTeamWhiteboardDraft({ action: 'text', title, value: 'New text' });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(status.textContent).toBe(saved);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  await editing;
  expect(text.value).toBe('New text');
  expect(titleChanged).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('holds the entered description until the remote position arrives, then restores exactly the original title', async () => {
  const { form, name, text, x, status, disconnect } = inspector();
  form.addEventListener('input', () => {
    status.textContent = name.value ? pending : 'Erst einen Titel eingeben.';
  });
  const value = 'Local draft';
  await editTeamWhiteboardDraft({ action: 'hold-text', title, value });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(name.value).toBe('');
  expect(text.value).toBe(value);
  x.value = '428';
  await editTeamWhiteboardDraft({ action: 'restore-title', title, value });
  expect(name.value).toBe(title);
  expect(text.value).toBe(value);
  expect(x.value).toBe('428');
  expect(disconnect).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it('submits the member position only once the form has acknowledged the coordinate edit', async () => {
  const { form, x, status } = inspector();
  const submit = vi.spyOn(form, 'requestSubmit').mockImplementation(() => {});
  const editing = editTeamWhiteboardDraft({ action: 'position', title, value: 428 });
  expect(x.value).toBe('428');
  expect(submit).not.toHaveBeenCalled();
  status.textContent = pending;
  await editing;
  expect(submit).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects a saved value without a dirty transition in the same form and releases the observer', async () => {
  const { disconnect } = inspector();
  document.body.insertAdjacentHTML('afterbegin', '<p class="team-wb-save-status">' + pending + '</p>');
  const editing = editTeamWhiteboardDraft({ action: 'text', title, value: 'Synthetic note', timeoutMs: 20 });
  const rejection = expect(editing).rejects.toThrow(/Timed out waiting for draft text/);
  await vi.advanceTimersByTimeAsync(21);
  await rejection;
  expect(disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
