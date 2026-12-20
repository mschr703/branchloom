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
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'My title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { root.render(<TeamCardTitleControl workspaceId="workspace" projectId="project"
      card={{ id: 'card', title: 'Changed elsewhere', revision: 3 }} onReload={reload} onEditing={onEditing} />); });
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    expect(input.value).toBe('My title');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('hat sich geändert');
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(update).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.text-button')!.click(); });
    expect(reload).not.toHaveBeenCalled();
    expect(input.value).toBe('My title');
    expect(host.textContent).toContain('ungespeicherte Eingabe');
    expect(host.querySelector<HTMLButtonElement>('.text-button')!.textContent).toContain('verwerfen');
    expect(onEditing).toHaveBeenLastCalledWith(true);
    await act(async () => { host.querySelector<HTMLButtonElement>('.text-button')!.click(); });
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
