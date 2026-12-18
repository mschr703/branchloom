// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardPlanningControl } from '../../src/renderer/components/TeamCardPlanningControl';

const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
  if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function type(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('shows members the canonical plan read-only and lets an authorized admin save with its revision', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { id: 'card', planningArea: 'Access', nextStep: 'Agree on roles', revision: 3 };
  const onEditing = vi.fn();
  let finishReload!: () => void;
  const onReload = vi.fn(() => new Promise<void>(resolve => { finishReload = resolve; }));
  let finishSave!: () => void;
  const setTeamCardPlanning = vi.fn(async () => {
    await new Promise<void>(resolve => { finishSave = resolve; });
    return { cardId: 'card', revision: 4, planningArea: 'Access', nextStep: 'Review roles', repeated: false };
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  try {
    await act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace" projectId="project"
      card={card} canApply={false} onReload={onReload} />); });
    expect(host.querySelector<HTMLInputElement>('input')?.readOnly).toBe(true);
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    await act(async () => { root.render(<TeamCardPlanningControl key="admin" workspaceId="workspace" projectId="project"
      card={card} canApply onReload={onReload} onEditing={onEditing} />); });
    const step = host.querySelectorAll<HTMLInputElement>('input')[1]!;
    await act(async () => { type(step, ' Agree on roles '); });
    expect(onEditing).toHaveBeenLastCalledWith(false);
    await act(async () => { type(step, 'Review roles'); });
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(setTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'card',
      planningArea: 'Access', nextStep: 'Review roles', expectedRevision: 3 }));
    expect(onEditing).toHaveBeenLastCalledWith(true);
    await act(async () => { finishSave(); });
    expect(onReload).toHaveBeenCalledOnce();
    expect(onEditing).toHaveBeenLastCalledWith(false);
    await act(async () => { finishReload(); });
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps unsent fields locked during an outage and discards them if approval rights are lost', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { id: 'card', planningArea: 'Access', nextStep: null, revision: 3 };
  const setTeamCardPlanning = vi.fn().mockRejectedValue(new Error('Unconfirmed edit'));
  const onEditing = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  const render = (canApply: boolean, offline = false) => act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace"
    projectId="project" card={card} canApply={canApply} offline={offline} onEditing={onEditing} onReload={async () => undefined} />); });
  const fields = () => [...host.querySelectorAll<HTMLInputElement>('input')];
  const submit = () => act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  try {
    await render(true);
    await act(async () => { type(fields()[0]!, 'Draft area'); type(fields()[1]!, 'Draft step'); });
    await submit();
    expect(host.textContent).toContain('Unconfirmed edit');
    await render(true, true);
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    expect(fields().map((field) => field.value)).toEqual(['Draft area', 'Draft step']);
    expect(fields().every((field) => field.disabled)).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    await submit();
    expect(setTeamCardPlanning).toHaveBeenCalledOnce();
    await render(true);
    expect(fields().map((field) => field.value)).toEqual(['Draft area', 'Draft step']);
    expect(fields().every((field) => !field.disabled)).toBe(true);
    await render(false);
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(fields().map((field) => field.value)).toEqual(['Access', '']);
    expect(fields().every((field) => field.readOnly)).toBe(true);
    expect(host.textContent).toContain('Bestätigter Stand');
    expect(host.textContent).not.toContain('Unconfirmed edit');
    await submit();
    expect(setTeamCardPlanning).toHaveBeenCalledOnce();
    await render(true);
    expect(fields().map((field) => field.value)).toEqual(['Access', '']);
    expect(host.textContent).not.toContain('Unconfirmed edit');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps edits on new revisions and requires review before saving against the latest team fields', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { id: 'card', planningArea: 'Access', nextStep: 'Check roles', revision: 3 };
  const onEditing = vi.fn();
  const setTeamCardPlanning = vi.fn().mockResolvedValue({ cardId: 'card', planningArea: 'API', nextStep: 'Check bindings', revision: 6 });
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  const render = (next: typeof card, projectId = 'project') => act(async () => {
    root.render(<TeamCardPlanningControl workspaceId="workspace" projectId={projectId} card={next} canApply onEditing={onEditing} onReload={async () => undefined} />);
  });
  const fields = () => [...host.querySelectorAll<HTMLInputElement>('input')];
  const save = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  try {
    await render(card);
    await act(async () => { type(fields()[1]!, 'Check bindings'); });
    await render({ ...card, revision: 4 });
    expect(fields()[1]!.value).toBe('Check bindings');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('geändert');
    expect(save().disabled).toBe(true);
    await render({ ...card, planningArea: 'API', nextStep: 'Check endpoints', revision: 5 });
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Check endpoints');
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(setTeamCardPlanning).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('[role="status"] button')!.click(); });
    expect(fields().map(field => field.value)).toEqual(['API', 'Check bindings']);
    expect(onEditing).toHaveBeenLastCalledWith(true);
    expect(setTeamCardPlanning).not.toHaveBeenCalled();
    await act(async () => { save().click(); });
    expect(setTeamCardPlanning).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      expectedRevision: 5, planningArea: 'API', nextStep: 'Check bindings',
    }));
    expect(fields()[1]!.value).toBe('Check bindings');
    expect(save().disabled).toBe(true);
    await render({ ...card, revision: 7 });
    expect(fields()[1]!.value).toBe('Check roles');
    await act(async () => { type(fields()[1]!, 'Discard this'); });
    await render({ ...card, revision: 8, nextStep: 'Shared step' });
    await act(async () => { host.querySelector<HTMLButtonElement>('[role="status"] button:last-child')!.click(); });
    expect(fields()[1]!.value).toBe('Shared step');
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(save().disabled).toBe(true);
    expect(setTeamCardPlanning).toHaveBeenCalledOnce();
    await act(async () => { type(fields()[0]!, 'Only this project'); });
    await render({ ...card, revision: 8 }, 'other-project');
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(fields()[0]!.value).toBe('Access');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('retries an uncertain reply with the same mutation ID and keeps a successful save distinct from reload', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { id: 'card', planningArea: 'Access', nextStep: 'Agree on roles', revision: 3 };
  const setTeamCardPlanning = vi.fn()
    .mockRejectedValueOnce(new Error('Coordinator is unavailable'))
    .mockResolvedValueOnce({ cardId: 'card', revision: 4, planningArea: 'Access',
      nextStep: 'Review roles', repeated: true });
  const onReload = vi.fn().mockRejectedValueOnce(new Error('Offline'));
  const onSaved = vi.fn();
  const onEditing = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  try {
    await act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace" projectId="project"
      card={card} canApply onReload={onReload} onSaved={onSaved} onEditing={onEditing} />); });
    await act(async () => { type(host.querySelectorAll<HTMLInputElement>('input')[1]!, 'Review roles'); });
    const submit = async () => act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await submit();
    expect(onSaved).not.toHaveBeenCalled();
    await act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace" projectId="project"
      card={{ ...card, revision: 5, nextStep: 'Later change' }} canApply onReload={onReload} onSaved={onSaved} onEditing={onEditing} />); });
    expect(onEditing.mock.calls).toEqual([[false], [true]]);
    await submit();
    const first = setTeamCardPlanning.mock.calls[0]![0];
    const second = setTeamCardPlanning.mock.calls[1]![0];
    expect(second.mutationId).toBe(first.mutationId);
    expect(second.expectedRevision).toBe(first.expectedRevision);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(host.querySelectorAll<HTMLInputElement>('input')[1]!.value).toBe('Later change');
    expect(host.textContent).toContain('Planung gespeichert. Der aktuelle Teamstand');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
