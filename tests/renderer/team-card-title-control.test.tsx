// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamCardTitleControl } from '../../src/renderer/components/TeamCardTitleControl';

it('keeps an unsaved title visible when another team view changes the card', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const update = vi.fn();
  const onEditing = vi.fn();
  const reload = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardTitle: update } });
  try {
    await act(async () => { root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project"
      card={{ id: 'card', title: 'Initial title', revision: 2 }} onReload={reload} onEditing={onEditing} />); });
    expect(onEditing).toHaveBeenLastCalledWith(false);
    const input = host.querySelector<HTMLInputElement>('input')!;
    const reloadButton = () => host.querySelector<HTMLButtonElement>('form > .text-button')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'My title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project"
      card={{ id: 'card', title: 'Changed elsewhere', revision: 3 }} onReload={reload} onEditing={onEditing} />); });
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    expect(input.value).toBe('My title');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Im Team heißt die Karte jetzt „Changed elsewhere“');
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(update).not.toHaveBeenCalled();
    await act(async () => { reloadButton().click(); });
    expect(reload).not.toHaveBeenCalled();
    expect(input.value).toBe('My title');
    expect(host.textContent).toContain('ungespeicherte Eingabe');
    expect(reloadButton().textContent).toContain('verwerfen');
    expect(onEditing).toHaveBeenLastCalledWith(true);
    await act(async () => { reloadButton().click(); });
    expect(reload).toHaveBeenCalledOnce();
    expect(input.value).toBe('Changed elsewhere');
    expect(onEditing).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('saves the title again on its own when only the position of the card changed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let card = { id: 'card', title: 'Initial title', revision: 2 };
  const update = vi.fn().mockRejectedValueOnce(new Error('Card changed. Reload it first.'))
    .mockImplementation(async ({ title }) => (card = { id: 'card', title, revision: 4 }));
  const render = () => root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project" card={card} onReload={reload} />);
  const reload = async () => { if (card.revision === 2) card = { ...card, revision: 3 }; render(); };
  vi.stubGlobal('studio', { setTeamCardTitle: update });
  try {
    await act(async () => render());
    const input = host.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'My title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(update.mock.calls.map(([request]) => request.expectedRevision)).toEqual([2, 3]);
    expect(update.mock.calls[0]![0].mutationId).not.toBe(update.mock.calls[1]![0].mutationId);
    expect(input.value).toBe('My title');
    expect(host.querySelector('[role="alert"], [role="status"]')).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('keeps saying that a title was not saved when somebody else renamed the card, and lets the person insist', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let card = { id: 'card', title: 'Initial title', revision: 2 };
  const update = vi.fn().mockRejectedValueOnce(new Error('Card changed. Reload it first.')).mockResolvedValue({ title: 'My title', revision: 5 });
  const render = () => root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project" card={card} onReload={async () => render()} />);
  vi.stubGlobal('studio', { setTeamCardTitle: update });
  const submit = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  try {
    await act(async () => render());
    const input = host.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'My title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    card = { ...card, title: 'Theirs', revision: 3 };
    await act(async () => { submit().click(); });
    card = { ...card, revision: 4 };
    await act(async () => render());
    await vi.waitFor(async () => { await act(async () => undefined); expect(input.disabled).toBe(false); });
    expect(update).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('„Theirs“');
    expect(submit().disabled).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>('[role="status"] button')!.click(); });
    await act(async () => { submit().click(); });
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'My title', expectedRevision: 4 }));
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('locks an uncertain title offline and retries with the original mutation ID after reconnection', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const update = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockResolvedValueOnce({ cardId: 'card', title: 'My title', revision: 3, repeated: true });
  const reload = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockResolvedValueOnce(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardTitle: update } });
  const onEditing = vi.fn();
  const render = (offline: boolean) => act(async () => {
    root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project" expectedMemberId="owner" offline={offline} onEditing={onEditing}
      card={{ id: 'card', title: 'Initial title', revision: 2 }} onReload={reload} />);
  });
  try {
    await render(false);
    const input = host.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'My title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => { submit.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('kann bereits gespeichert sein');
    await render(true);
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    expect(input.disabled).toBe(true);
    expect(input.value).toBe('My title');
    expect(submit.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('.text-button')!.disabled).toBe(true);
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(update).toHaveBeenCalledOnce();
    await render(false);
    expect(input.disabled).toBe(false);
    expect(submit.disabled).toBe(false);
    await act(async () => { host.querySelector<HTMLButtonElement>('.text-button')!.click(); });
    expect(reload).not.toHaveBeenCalled();
    expect(input.value).toBe('My title');
    await act(async () => { host.querySelector<HTMLButtonElement>('.text-button')!.click(); });
    expect(input.value).toBe('My title');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Eingabe bleibt erhalten');
    expect(submit.textContent).toBe('Dieselbe Änderung prüfen');
    expect(onEditing).toHaveBeenLastCalledWith(true);
    await act(async () => { submit.click(); });
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[0]?.[0]).toEqual(update.mock.calls[1]?.[0]);
    expect(update.mock.calls[0]?.[0]).toMatchObject({ expectedMemberId: 'owner', title: 'My title', expectedRevision: 2 });
    expect(reload).toHaveBeenCalledTimes(2);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Unfinished title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onEditing).toHaveBeenLastCalledWith(true);
    await act(async () => { root.render(null); });
    expect(onEditing).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
