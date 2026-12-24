// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardTitleControl } from '../../src/renderer/components/TeamCardTitleControl';

type Card = { id: string; title: string; revision: number };
const conflict = () => new Error("Error invoking remote method 'setTeamCardTitle': Error: Team data changed. Reload before retrying.");
let host: HTMLElement, root: Root;
let card: Card;
const update = vi.fn();
const reload = vi.fn();
const saved = Object.getOwnPropertyDescriptor(window, 'studio');

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  card = { id: 'card', title: 'Pour a drink', revision: 2 };
  update.mockReset().mockImplementation(async (input: { title: string; expectedRevision: number }) =>
    ({ cardId: 'card', title: input.title, revision: input.expectedRevision + 1, repeated: false }));
  reload.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamCardTitle: update } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  if (saved) Object.defineProperty(window, 'studio', saved); else Reflect.deleteProperty(window, 'studio');
});

const control = () => <TeamCardTitleControl workspaceId="workspace" projectId="project" expectedMemberId="owner" card={card} onReload={reload} />;
const show = (next: Partial<Card> = {}) => {
  card = { ...card, ...next };
  return act(async () => root.render(control()));
};
const input = () => host.querySelector<HTMLInputElement>('input')!;
const submit = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const save = () => act(async () => { submit().click(); });

it('still saves a typed title after a colleague only moved the card', async () => {
  await show();
  await type('Pour a cold drink');
  await show({ revision: 3 });
  expect(input().value).toBe('Pour a cold drink');
  expect(submit().disabled).toBe(false);
  expect(host.querySelector('[role="status"]')).toBeNull();
  await save();
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Pour a cold drink', expectedRevision: 3 }));
});

it('never replaces a title the colleague really changed', async () => {
  await show();
  await type('Pour a cold drink');
  await show({ revision: 3 });
  await show({ title: 'Return change', revision: 4 });
  expect(submit().disabled).toBe(true);
  expect(host.querySelector('[role="status"]')!.textContent).toContain('Im Team heißt die Karte jetzt „Return change“');
  // A later move of the renamed card does not make the old entry valid again.
  await show({ revision: 5 });
  expect(submit().disabled).toBe(true);
  expect(update).not.toHaveBeenCalled();
});

it('sends a refused title again by itself once the fresh card arrived with the same title', async () => {
  update.mockRejectedValueOnce(conflict());
  reload.mockImplementationOnce(async () => { card = { ...card, revision: 3 }; root.render(control()); });
  await show();
  await type('Pour a cold drink');
  await save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1]![0]).toMatchObject({ title: 'Pour a cold drink', expectedRevision: 3 });
  expect(update.mock.calls[1]![0].mutationId).not.toBe(update.mock.calls[0]![0].mutationId);
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('explains a refused title in the chosen language when no fresh card arrives', async () => {
  update.mockRejectedValueOnce(conflict());
  await show();
  await type('Pour a cold drink');
  await save();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_200)); });
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('Die Karte wurde inzwischen geändert. Prüfe den aktuellen Stand vor einer neuen Übernahme.');
  expect(input().value).toBe('Pour a cold drink');
  expect(update).toHaveBeenCalledOnce();
});

it('keeps the refused title and its explanation when the fresh card cannot be loaded', async () => {
  update.mockRejectedValueOnce(conflict());
  reload.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  await type('Pour a cold drink');
  await save();
  expect(input().value).toBe('Pour a cold drink');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('inzwischen geändert');
});

it('repeats an uncertain save unchanged even if the card moved meanwhile', async () => {
  update.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  await type('Pour a cold drink');
  await save();
  await show({ revision: 3 });
  expect(submit().textContent).toBe('Dieselbe Änderung prüfen');
  await save();
  expect(update.mock.calls[1]![0]).toEqual(update.mock.calls[0]![0]);
});

it('uses the moved card again once an uncertain entry was edited', async () => {
  update.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  await type('Pour a cold drink');
  await save();
  await show({ revision: 3 });
  await type('Pour a hot drink');
  await save();
  expect(update.mock.calls[1]![0]).toMatchObject({ title: 'Pour a hot drink', expectedRevision: 3 });
});

it('repeats an uncertain save of a card that had moved before exactly as sent', async () => {
  await show();
  await type('Pour a cold drink');
  await show({ revision: 3 });
  update.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await save();
  await show({ revision: 4 });
  await save();
  expect(update.mock.calls[0]![0]).toMatchObject({ expectedRevision: 3 });
  expect(update.mock.calls[1]![0]).toEqual(update.mock.calls[0]![0]);
});
