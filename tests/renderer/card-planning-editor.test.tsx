// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Card } from '../../src/shared/types';
import type { Mutate } from '../../src/renderer/components/shared';
import { CardPlanningEditor } from '../../src/renderer/components/CardPlanningEditor';

const stamp = '2026-01-01T10:00:00.000Z';
const card: Card = { id: 'card', projectId: 'project', columnId: 'todo', title: 'Plan an invitation', description: '',
  priority: 'none', labels: ['Team'], wireframeRequired: false, position: 0,
  createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null,
  planningArea: null, nextStep: null };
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

it('saves explicitly edited planning fields through the actual card API and can clear them', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let saved = card;
  const updateCard = vi.fn(async (value: { id: string; planningArea: string | null; nextStep: string | null }) => {
    saved = { ...saved, planningArea: value.planningArea, nextStep: value.nextStep };
    return saved;
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: { updateCard } });
  function Harness() {
    const [current, setCurrent] = useState(card);
    const mutate: Mutate = async <T,>(action: () => Promise<T>) => {
      const result = await action(); setCurrent(result as Card); return result;
    };
    return <CardPlanningEditor card={current} mutate={mutate} />;
  }
  try {
    await act(async () => { root.render(<Harness />); });
    const inputs = host.querySelectorAll<HTMLInputElement>('.card-planning-editor input');
    const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);
    await act(async () => { type(inputs[0]!, 'Access'); type(inputs[1]!, 'Agree on roles'); });
    expect(submit.disabled).toBe(false);
    await act(async () => { host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(updateCard).toHaveBeenCalledWith({ id: 'card', planningArea: 'Access', nextStep: 'Agree on roles' });
    expect(submit.disabled).toBe(true);
    await act(async () => { type(inputs[0]!, ''); type(inputs[1]!, ''); });
    await act(async () => { host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(updateCard).toHaveBeenLastCalledWith({ id: 'card', planningArea: null, nextStep: null });
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('updates clean fields after a team decision, preserving edits and saving only the changed field', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const updateCard = vi.fn().mockResolvedValue({ ...card, planningArea: 'Local', nextStep: 'Next' });
  Object.defineProperty(window, 'studio', { configurable: true, value: { updateCard } });
  const render = (current: Card) => root.render(<CardPlanningEditor card={current} mutate={(action) => action()} />);
  try {
    await act(async () => { render(card); });
    const inputs = host.querySelectorAll<HTMLInputElement>('.card-planning-editor input');
    await act(async () => { type(inputs[0]!, 'Local'); });
    await act(async () => { render({ ...card, planningArea: 'Accepted', nextStep: 'Next' }); });
    expect(inputs[0]!.value).toBe('Local');
    expect(inputs[1]!.value).toBe('Next');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Accepted');
    expect(updateCard).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    expect(updateCard).toHaveBeenCalledWith({ id: card.id, planningArea: 'Local' });
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
