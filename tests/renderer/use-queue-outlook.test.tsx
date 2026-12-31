// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useQueueOutlook } from '../../src/renderer/use-queue-outlook';
import type { QueueOutlook } from '../../src/shared/queue-cards';
import type { ProjectSnapshot } from '../../src/shared/types';

const board = (id = 'zug') => ({ project: { id } }) as ProjectSnapshot;
const says = (title: string) => ({ next: [{ id: title, title }] }) as unknown as QueueOutlook;
let root: ReturnType<typeof createRoot>, host: HTMLElement, open: { project: string; answer: (value: QueueOutlook) => void; refuse: (error: Error) => void }[];
function View({ snapshot, wanted }: { snapshot: ProjectSnapshot; wanted?: boolean }) {
  const answer = useQueueOutlook(snapshot, wanted);
  return <p>{answer ? answer.error || answer.outlook?.next[0]!.title : 'nothing yet'}</p>;
}
const show = (snapshot: ProjectSnapshot, wanted?: boolean) => act(async () => { root.render(<View snapshot={snapshot} wanted={wanted} />); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answer = (title: string) => act(async () => { open.at(-1)!.answer(says(title)); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  open = [];
  vi.stubGlobal('studio', { queueOutlook: vi.fn((project: string) => new Promise((resolve, reject) => { open.push({ project, answer: resolve, refuse: reject }); })) });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('asks one question at a time, although the board is new every moment', async () => {
  await show(board());
  for (let change = 0; change < 20; change++) await show(board());
  expect(open).toHaveLength(1);
  expect(host.textContent).toBe('nothing yet');
  await wait(9_000);
  await answer('Waggon');
  expect(host.textContent).toBe('Waggon');
  // What changed meanwhile is asked about exactly once more, and the last answer stays until then.
  expect(open).toHaveLength(2);
  await answer('Landschaft');
  expect(host.textContent).toBe('Landschaft');
  await wait(60_000);
  expect(open).toHaveLength(2);
});

it('leaves two seconds between quick answers', async () => {
  await show(board());
  await answer('Waggon');
  await show(board()); await show(board());
  expect(open).toHaveLength(1);
  await wait(1_900);
  expect(open).toHaveLength(1);
  await wait(200);
  expect(open).toHaveLength(2);
});

it('asks nothing for a closed window and never shows the answer for another project', async () => {
  await show(board(), false);
  expect(open).toHaveLength(0);
  await show(board(), true);
  await show(board('garten'), true);
  await act(async () => { open[0]!.answer(says('Waggon')); });
  expect(host.textContent).toBe('nothing yet');
  expect(open.map(item => item.project)).toEqual(['zug', 'garten']);
  await act(async () => { open[1]!.refuse(new Error('Git antwortet nicht.')); });
  expect(host.textContent).toBe('Git antwortet nicht.');
  await show(board('garten'), false);
  expect(host.textContent).toBe('nothing yet');
});
