// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreationDecisions } from '../../src/renderer/components/CreationDecisions';
import { DecisionParts } from '../../src/renderer/components/DecisionParts';
import { INBOX_CHANGED_EVENT } from '../../src/renderer/decision-navigation';
import type { Creation, CreationCall, CreationsView } from '../../src/shared/creations';

const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='3'/></svg>";
const thing = (id: string, more: Partial<Creation> = {}): Creation => ({ id, name: `Ding ${id}`, kind: 'icon', svg, cards: [], mine: false, waits: true, ...more });
const cards = [{ id: 'c1', title: 'Tor bauen' }, { id: 'c2', title: 'Hafen beleuchten' }];
let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, refuse: string | undefined, changed: ReturnType<typeof vi.fn<() => void>>;
const creations = vi.fn(async (call: CreationCall) => {
  if (refuse) { const reason = refuse; if (call.action !== 'read') refuse = undefined; throw new Error(reason); }
  if (call.action === 'passCreation') view.collection = view.collection.map(({ waits, notYet, ...item }) => item.id === call.creationId ? item : { ...item, ...(waits && { waits }), ...(notYet !== undefined && { notYet }) });
  if (call.action === 'returnCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, notYet: call.say ?? '' } : item);
  return structuredClone(view);
});

beforeEach(() => {
  view = { projectId: 'p', may: true, paused: false, rounds: [], needs: [], checks: { kinds: ['icon'], may: true },
    collection: [thing('a', { name: 'Tor', by: 'Mira', cards: ['c1', 'c2'] }), thing('b', { name: 'Münze', waits: undefined }), thing('c', { name: 'Bumm', kind: 'sound', svg: undefined, roblox: '9112854440' }), thing('d', { name: 'Fass', notYet: 'Runder' })] };
  refuse = undefined; changed = vi.fn(); window.addEventListener(INBOX_CHANGED_EVENT, changed);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('studio', { creations });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); window.removeEventListener(INBOX_CHANGED_EVENT, changed); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const show = (props = {}) => act(async () => { root.render(<DecisionParts><CreationDecisions scope={{ projectId: 'p' }} cards={cards} {...props} /></DecisionParts>); });
const rows = () => [...node.querySelectorAll('.decision-item')].map(row => `${row.querySelector('h4')!.textContent}|${row.querySelector('.decision-context')!.textContent}`);
const button = (name: string) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const steps = () => creations.mock.calls.map(([{ projectId: _, ...call }]) => call).filter(({ action }) => action !== 'read');
const field = () => node.querySelector<HTMLInputElement>('.creation-not-yet input');
const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value); field()!.dispatchEvent(new Event('input', { bubbles: true })); });
const send = () => act(async () => { field()!.form!.requestSubmit(); });
const quiet = () => node.querySelector('.decision-quiet') !== null;

it('shows what waits for this person, and says yes right there', async () => {
  await show();
  expect(node.querySelector('h3')!.textContent).toBe('Zu prüfen');
  // What fits already is not here, nor what somebody gave back.
  expect(rows()).toEqual(['Tor|IconVon Mira · Tor bauen, Hafen beleuchten', 'Bumm|Sound']);
  expect([node.querySelector('.decision-sign img')!.getAttribute('src')!.startsWith('data:image/svg+xml'), quiet()]).toEqual([true, false]);
  await press('„Bumm“ bei Roblox anhören');
  await press('„Tor“ passt');
  expect(steps()).toEqual([{ action: 'openSound', creationId: 'c' }, { action: 'passCreation', creationId: 'a' }]);
  // The number beside the entry of the page follows.
  expect([rows(), changed.mock.calls.length]).toEqual([['Bumm|Sound'], 1]);
  await press('„Bumm“ passt');
  expect([rows(), quiet()]).toEqual([[], true]);
});

it('gives something back with a few words, or without any', async () => {
  await show();
  await press('„Tor“ passt noch nicht');
  expect([document.activeElement, field()!.getAttribute('aria-label'), field()!.maxLength]).toEqual([field(), 'Was soll daran anders sein?', 300]);
  // One at a time, so nobody writes into the wrong field.
  await press('„Bumm“ passt noch nicht');
  expect(node.querySelectorAll('.creation-not-yet')).toHaveLength(1);
  await act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect([field(), document.activeElement, steps()]).toEqual([null, button('„Bumm“ passt noch nicht'), []]);
  await press('„Tor“ passt noch nicht'); await type('  Das Dach höher '); await send();
  await press('„Bumm“ passt noch nicht'); await type('  '); await send();
  expect(steps()).toEqual([{ action: 'returnCreation', creationId: 'a', say: 'Das Dach höher' }, { action: 'returnCreation', creationId: 'c' }]);
  expect([rows(), quiet(), changed.mock.calls.length]).toEqual([[], true, 2]);
});

it('keeps the words when it did not work, and says why', async () => {
  await show();
  await press('„Tor“ passt noch nicht'); await type('Höher');
  refuse = 'Dazu hat schon jemand „Passt“ gesagt.';
  await send();
  expect([node.querySelector('[role=alert]')!.textContent, field()!.value, changed.mock.calls.length]).toEqual(['Dazu hat schon jemand „Passt“ gesagt.', 'Höher', 0]);
  await send();
  expect([node.querySelector('[role=alert]'), rows()]).toEqual([null, ['Bumm|Sound']]);
});

it('opens a closer look with the same two answers', async () => {
  const onOpenCard = vi.fn();
  await show({ onOpenCard });
  await press('„Tor“ ansehen');
  const dialog = () => node.querySelector('dialog'), inside = (name: string) => [...dialog()!.querySelectorAll('button')].find(item => item.textContent === name)!;
  expect(dialog()!.textContent).toContain('Hängt an');
  // Closing it leads back to where the person was.
  await press('Schließen');
  expect([dialog(), document.activeElement]).toEqual([null, button('„Tor“ ansehen')]);
  await press('„Tor“ ansehen');
  await act(async () => inside('Noch nicht').click()); await type('Breiter'); await send();
  expect([steps(), dialog()]).toEqual([[{ action: 'returnCreation', creationId: 'a', say: 'Breiter' }], null]);
  await press('„Bumm“ ansehen'); await act(async () => inside('Passt').click());
  expect([steps().at(-1), dialog()]).toEqual([{ action: 'passCreation', creationId: 'c' }, null]);
  expect(changed).toHaveBeenCalledTimes(2);
});

it('leads from the closer look to a card', async () => {
  const onOpenCard = vi.fn();
  await show({ onOpenCard });
  await press('„Tor“ ansehen'); await press('Tor bauen');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('c1');
});

it('has nothing for somebody who may not say it, for an older server and for a window without it', async () => {
  view.checks!.may = false;
  await show();
  expect([rows(), node.querySelector('section'), quiet()]).toEqual([[], null, true]);
  delete view.checks;
  await show({ scope: { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' } } });
  expect([creations.mock.lastCall![0], node.querySelector('section'), quiet()]).toEqual([{ projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' }, action: 'read' }, null, true]);
  vi.stubGlobal('studio', {});
  await show({ scope: { projectId: 'q' } });
  expect([node.querySelector('section'), quiet()]).toEqual([null, true]);
});

it('does not call the page empty before it knows, and says when it could not find out', async () => {
  let answer!: (value: CreationsView) => void;
  creations.mockImplementationOnce(() => new Promise(done => { answer = done; }));
  await show();
  expect([quiet(), node.querySelector('.decision-wait') !== null]).toEqual([false, true]);
  await act(async () => answer({ ...view, collection: [] }));
  expect(quiet()).toBe(true);
  refuse = 'Der Teamserver antwortet nicht.';
  await show({ scope: { projectId: 'r' } });
  expect([quiet(), node.querySelector('.decision-wait'), node.querySelector('[role=alert]')!.textContent]).toEqual([false, null, 'Der Teamserver antwortet nicht.']);
});
