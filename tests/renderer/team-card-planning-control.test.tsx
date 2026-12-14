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
  const onReload = vi.fn(async () => undefined);
  const setTeamCardPlanning = vi.fn(async () => ({ cardId: 'card', revision: 4, planningArea: 'Access',
    nextStep: 'Review roles', repeated: false }));
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  try {
    await act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace" projectId="project"
      card={card} canApply={false} onReload={onReload} />); });
    expect(host.querySelector<HTMLInputElement>('input')?.readOnly).toBe(true);
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    await act(async () => { root.render(<TeamCardPlanningControl key="admin" workspaceId="workspace" projectId="project"
      card={card} canApply onReload={onReload} />); });
    const step = host.querySelectorAll<HTMLInputElement>('input')[1]!;
    await act(async () => { type(step, 'Review roles'); });
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(setTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'card',
      planningArea: 'Access', nextStep: 'Review roles', expectedRevision: 3 }));
    expect(onReload).toHaveBeenCalledOnce();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('shows only confirmed fields while read-only and restores unsaved input for the same editor after an outage', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { id: 'card', planningArea: 'Access', nextStep: null, revision: 3 };
  const setTeamCardPlanning = vi.fn().mockRejectedValue(new Error('Unconfirmed edit'));
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  const render = (canApply: boolean) => act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace"
    projectId="project" card={card} canApply={canApply} onReload={async () => undefined} />); });
  const fields = () => [...host.querySelectorAll<HTMLInputElement>('input')];
  const submit = () => act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  try {
    await render(true);
    await act(async () => { type(fields()[0]!, 'Draft area'); type(fields()[1]!, 'Draft step'); });
    await submit();
    expect(host.textContent).toContain('Unconfirmed edit');
    await render(false);
    expect(fields().map((field) => field.value)).toEqual(['Access', '']);
    expect(fields().every((field) => field.readOnly)).toBe(true);
    expect(host.textContent).toContain('Bestätigter Stand');
    expect(host.textContent).not.toContain('Unconfirmed edit');
    await submit();
    expect(setTeamCardPlanning).toHaveBeenCalledOnce();
    await render(true);
    expect(fields().map((field) => field.value)).toEqual(['Draft area', 'Draft step']);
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
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardPlanning } });
  try {
    await act(async () => { root.render(<TeamCardPlanningControl workspaceId="workspace" projectId="project"
      card={card} canApply onReload={onReload} onSaved={onSaved} />); });
    await act(async () => { type(host.querySelectorAll<HTMLInputElement>('input')[1]!, 'Review roles'); });
    const submit = async () => act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await submit();
    expect(onSaved).not.toHaveBeenCalled();
    await submit();
    const first = setTeamCardPlanning.mock.calls[0]![0];
    const second = setTeamCardPlanning.mock.calls[1]![0];
    expect(second.mutationId).toBe(first.mutationId);
    expect(second.expectedRevision).toBe(first.expectedRevision);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Planung gespeichert. Der aktuelle Teamstand');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
