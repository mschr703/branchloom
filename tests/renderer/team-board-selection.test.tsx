// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTeamBoardSelection } from '../../src/renderer/components/TeamBoardSelection';
import { cardFieldLabels } from '../../src/renderer/components/team-card-fields-language';
import { boardLabels } from '../../src/renderer/board-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';

type Props = Parameters<typeof useTeamBoardSelection>[0];
type Card = Props['visibleCards'][number];
const card = (id: string, columnId = 'todo'): Card => ({
  id, columnId, title: 'Task ' + id, revision: 3, priority: 'none', planningArea: null, nextStep: null,
  runningSince: null, memberRun: null, assigneeMemberId: null, plannedDueDate: null, completedAt: null,
});
const first = card('A');
const second = card('B');
const alreadyThere = card('C', 'done');
const columns = [
  { id: 'todo', name: 'To do', startsAgent: false }, { id: 'done', name: 'Done', startsAgent: false },
  { id: 'auto', name: 'Start work', startsAgent: true },
];
const prototype = HTMLDialogElement.prototype;
const original = Object.getOwnPropertyDescriptors(prototype);
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const move = vi.fn<Props['onMove']>();
const gesture = vi.fn();
let props: Props;

function Board(options: Props) {
  const selection = useTeamBoardSelection(options);
  return <section data-selecting={selection.selecting} onClick={gesture} onPointerDown={gesture} onDragStart={gesture}>
    {selection.toggle}{selection.toolbar}
    {options.visibleCards.map(item => <div key={item.id} data-card-id={item.id}>
      {selection.checkbox(item)}<button type="button" disabled={selection.selecting}>{item.title}</button>
    </div>)}
  </section>;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
  document.body.appendChild(host);
  root = createRoot(host);
  move.mockReset().mockResolvedValue(true);
  props = { scopeKey: 'board', enabled: true, busy: false, language: 'en', columns,
    visibleCards: [first, second, alreadyThere], onMove: move };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  for (const key of ['showModal', 'close'] as const) {
    if (original[key]) Object.defineProperty(prototype, key, original[key]!);
    else Reflect.deleteProperty(prototype, key);
  }
  vi.unstubAllGlobals();
});
function render(changes: Partial<Props> = {}) {
  props = { ...props, ...changes };
  act(() => root.render(<Board {...props} />));
}
const find = <T extends HTMLElement = HTMLElement,>(selector: string) => host.querySelector<T>(selector)!;
const toggle = '.board-selection-toggle';
const all = '.team-selection-tools > label > input';
const review = 'button[aria-haspopup="dialog"]';
const confirm = 'dialog .primary-button';
const checkbox = (id: string) => find<HTMLInputElement>('[data-card-id="' + id + '"] input');
const click = (selector: string) => act(() => find(selector).click());
function preview() {
  click(toggle);
  click(all);
  click(review);
  const target = find<HTMLSelectElement>('dialog select');
  expect(target.value).toBe('');
  expect(find<HTMLButtonElement>(confirm).disabled).toBe(true);
  act(() => { target.value = 'done'; target.dispatchEvent(new Event('change', { bubbles: true })); });
}

it('lists only visible movable cards, previews unchanged cards and commits one batch with the reviewed revisions', async () => {
  const run = { runId: 'run', actorId: 'user', actorName: 'Sam', updatedAt: '', stopRequestedAt: null };
  render({ busyCardIds: ['local'], visibleCards: [first, second, alreadyThere, card('local'),
    { ...card('host'), runningSince: '2026-01-01T10:00:00Z' },
    ...(['reserved', 'dispatching', 'running'] as const).map(state => ({ ...card(state), memberRun: { ...run, state } }))] });
  preview();
  for (const id of ['local', 'host', 'reserved', 'dispatching', 'running']) {
    expect(checkbox(id).disabled).toBe(true);
    expect(checkbox(id).checked).toBe(false);
  }
  expect(find('dialog').textContent).not.toContain('Start work');
  expect(find('dialog').textContent).toContain('Already in the destination column');
  expect(find('dialog [role=status]').textContent).toContain('2 cards → Done');
  expect(move).not.toHaveBeenCalled();
  render({ visibleCards: [...props.visibleCards.map(item => ({ ...item })), card('new')] });
  expect(checkbox('new').checked).toBe(false);
  await act(async () => find(confirm).click());
  expect(move).toHaveBeenCalledExactlyOnceWith([first, second], 'done');
  expect(find('[role=status]').textContent).toContain('Moved 2 cards');
  expect(find('input')).toBeNull();
});

it('workflow binding in a batch warns only when the chosen destination moves the bound card', () => {
  render({ language: 'de', visibleCards: [{ ...first, workflowBound: true }, alreadyThere] });
  click(toggle);
  click(all);
  click(review);
  const warning = cardFieldLabels('de')('workflowMove');
  const target = find<HTMLSelectElement>('dialog select');
  const choose = (id: string) => act(() => {
    target.value = id;
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(find('dialog').textContent).not.toContain(warning);
  choose('done');
  expect(find('dialog').textContent).toContain(warning);
  choose('todo');
  expect(find<HTMLButtonElement>(confirm).disabled).toBe(false);
  expect(find('dialog').textContent).not.toContain(warning);
  expect(move).not.toHaveBeenCalled();
});

it('workflow binding in a batch invalidates an open review when it changes at the same revision', () => {
  const free = { ...first, workflowBound: false };
  render({ visibleCards: [free, second] });
  preview();
  expect(find<HTMLButtonElement>(confirm).disabled).toBe(false);
  render({ visibleCards: [{ ...free, workflowBound: true }, second] });
  expect(find('dialog')).toBeNull();
  expect(find('input:checked')).toBeNull();
  expect(find('[role=status]').textContent).toContain('The selection is out of date');
  expect(move).not.toHaveBeenCalled();
});

it('keeps the button in its place while a filter hides every card', () => {
  render({ visibleCards: [], filtered: true });
  expect(find<HTMLButtonElement>(toggle).disabled).toBe(true);
  render({ visibleCards: [first], filtered: true });
  expect(find<HTMLButtonElement>(toggle).disabled).toBe(false);
  render({ visibleCards: [], filtered: false });
  expect(find(toggle)).toBeNull();
});

it.each([
  ['different scope or filter', { scopeKey: 'other' }],
  ['hidden or deleted', { visibleCards: [second, alreadyThere] }],
  ['new revision', { visibleCards: [{ ...first, revision: 4 }, second, alreadyThere] }],
  ['changed column', { visibleCards: [{ ...first, columnId: 'done' }, second, alreadyThere] }],
  ['local start', { busyCardIds: ['A'] }],
  ['automatic destination', { columns: columns.map(item => ({ ...item, startsAgent: item.id !== 'todo' })) }],
  ['renamed destination', { columns: columns.map(item => ({ ...item, name: item.id })) }],
  ['permission or capability lost', { enabled: false }],
] satisfies [string, Partial<Props>][])('discards the whole reviewed selection on %s and does not restore it later', (_, update) => {
  render();
  const originalProps = props;
  preview();
  render(update);
  expect(find('dialog')).toBeNull();
  expect(find('input:checked')).toBeNull();
  render({ ...originalProps, busyCardIds: [] });
  expect(find('section').dataset.selecting).toBe('false');
  expect(move).not.toHaveBeenCalled();
});

it('does not expose selection without permission or a manual destination, and blocks competing actions', () => {
  render({ enabled: false });
  expect(find(toggle)).toBeNull();
  render({ enabled: true, columns: columns.filter(item => item.id !== 'done'), visibleCards: [first] });
  expect(find(toggle)).toBeNull();
  render({ columns, busy: true });
  expect(find<HTMLButtonElement>(toggle).disabled).toBe(true);
  render({ busy: false });
  preview();
  render({ busy: true });
  expect(find<HTMLButtonElement>(confirm).disabled).toBe(true);
  click(confirm);
  act(() => { find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(find('dialog')).toBeNull();
  expect(move).not.toHaveBeenCalled();
});

it('isolates checkbox clicks and drag gestures and caps manual selection at 50 without silently truncating', () => {
  const cards = Array.from({ length: 51 }, (_, index) => card(String(index)));
  render({ visibleCards: cards });
  click(toggle);
  expect(find(all)).toBeNull();
  expect(host.textContent).toContain('50 cards');
  gesture.mockClear();
  act(() => {
    checkbox('0').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    checkbox('0').dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    checkbox('0').click();
  });
  expect(gesture).not.toHaveBeenCalled();
  expect(checkbox('0').checked).toBe(true);
  for (let index = 1; index < 50; index++) act(() => checkbox(String(index)).click());
  expect(checkbox('50').disabled).toBe(true);
  act(() => checkbox('1').click());
  expect(checkbox('50').disabled).toBe(false);
  expect(move).not.toHaveBeenCalled();
});

it('blocks repeat submits, ignores late replies from a previous scope and never retries on its own', async () => {
  let resolve!: (ok: boolean) => void;
  move.mockReturnValueOnce(new Promise<boolean>(done => { resolve = done; }));
  render();
  preview();
  const submit = find(confirm);
  act(() => { submit.click(); submit.click(); });
  expect(find<HTMLButtonElement>(toggle).disabled).toBe(true);
  render({ scopeKey: 'other' });
  await act(async () => resolve(false));
  expect(host.textContent).not.toContain('unconfirmed');
  expect(move).toHaveBeenCalledTimes(1);
});

it('keeps the confirmation outcome when a server refresh returns changed revisions before the move settles', async () => {
  let resolve!: (ok: boolean) => void;
  move.mockReturnValueOnce(new Promise<boolean>(done => { resolve = done; }));
  render();
  preview();
  click(confirm);
  render({ busy: true, visibleCards: [{ ...first, revision: 4, columnId: 'done' }] });
  expect(find('[role=status]').textContent).toBe('Saving…');
  await act(async () => resolve(false));
  expect(find('[role=alert]').textContent).toContain('Move unconfirmed');
  expect(find('input:checked')).toBeNull();
  expect(move).toHaveBeenCalledTimes(1);
});

it.each(LANGUAGE_OPTIONS)('uses $label throughout selection and explains an unconfirmed move', async ({ value }) => {
  const t = boardLabels(value);
  move.mockRejectedValueOnce(new Error('private transport detail'));
  render({ language: value });
  expect(find(toggle).textContent).toBe(t('selectCards'));
  preview();
  expect(find('dialog').getAttribute('aria-label')).toBe(t('bulkMove'));
  expect(find(confirm).textContent).toBe(t('move'));
  await act(async () => find(confirm).click());
  expect(find('[role=alert]').textContent).toMatch(/Lade das Board neu|Reload the board|Rechargez le tableau|重新加载看板|Обновите доску/);
  expect(host.textContent).not.toContain('private transport detail');
  expect(move).toHaveBeenCalledTimes(1);
});
