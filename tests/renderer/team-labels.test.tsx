// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamLabel, TeamLabelAction, TeamLabelReceipt } from '../../src/shared/team-labels';
import { TeamCardLabels } from '../../src/renderer/components/TeamCardLabels';

const label = (id: string, name: string): TeamLabel => ({ id, name, color: 'red', revision: 1, cards: 0, stored: 0 });
const catalog = [label('l1', 'Bug'), label('l2', 'Ton'), label('l3', 'Licht')];
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const field = () => host.querySelector<HTMLInputElement>('input[role=combobox]')!;
const chips = () => [...host.querySelectorAll('.card-label-editor-chip')].map(item => item.textContent);
const option = (name: string) => [...host.querySelectorAll<HTMLElement>('[role=option]')].find(item => item.textContent === name)!;
const show = (card: { revision: number; labels?: string[] }, change: (action: TeamLabelAction) => Promise<TeamLabelReceipt>, reload = async () => undefined as unknown) =>
  act(async () => root.render(<TeamCardLabels card={{ id: 'c1', ...card }} catalog={catalog} language="de" change={change} reload={reload} />));

it('sends quick choices one after another, each on the revision before', async () => {
  const answers: ((receipt: TeamLabelReceipt) => void)[] = [];
  const change = vi.fn((_action: TeamLabelAction) => new Promise<TeamLabelReceipt>(resolve => answers.push(resolve)));
  await show({ revision: 4, labels: ['Bug'] }, change);
  await act(async () => field().focus());
  await act(async () => option('Ton').click());
  await act(async () => option('Licht').click());
  expect(chips()).toEqual(['Bug', 'Ton', 'Licht']);
  expect(change).toHaveBeenCalledTimes(1);
  await act(async () => answers[0]!({ revision: 5 }));
  expect(change.mock.calls.map(([action]) => action)).toEqual([
    { action: 'assign', cardId: 'c1', expectedRevision: 4, labelIds: ['l1', 'l2'] },
    { action: 'assign', cardId: 'c1', expectedRevision: 5, labelIds: ['l1', 'l2', 'l3'] }]);
  await act(async () => answers[1]!({ revision: 6 }));
  await show({ revision: 6, labels: ['Bug', 'Ton', 'Licht'] }, change);
  expect(chips()).toEqual(['Bug', 'Ton', 'Licht']);
});

it('returns to the confirmed labels and explains it when somebody else was faster', async () => {
  const reload = vi.fn(async () => undefined);
  await show({ revision: 4, labels: ['Bug'] }, async () => { throw Error('PROJECT_LABEL_CHANGED'); }, reload);
  await act(async () => field().focus());
  await act(async () => option('Ton').click());
  expect(chips()).toEqual(['Bug']);
  expect(reload).toHaveBeenCalledOnce();
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Hier steht der neue Stand');
});

it('creates a new label and assigns it before the board has loaded again', async () => {
  const change = vi.fn(async (action: TeamLabelAction): Promise<TeamLabelReceipt> => action.action === 'save' ? { label: label('l9', action.name) } : { revision: 5 });
  await show({ revision: 4 }, change);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'Lager');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Anlegen')!.click());
  expect(change.mock.calls.map(([action]) => action)).toEqual([{ action: 'save', id: null, name: 'Lager', color: 'default', revision: null },
    { action: 'assign', cardId: 'c1', expectedRevision: 4, labelIds: ['l9'] }]);
});
