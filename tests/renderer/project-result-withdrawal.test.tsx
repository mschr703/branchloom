// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectResultView } from '../../src/renderer/components/ProjectResultView';
import type { ResultTrial, ResultTrialPage } from '../../src/shared/result-batch';
import type { ProjectSnapshot } from '../../src/shared/types';

const projectId = 'local';
const at = '2026-03-10T12:00:00Z';
const head = 'a'.repeat(40);
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl4bPgAAAAASUVORK5CYII=';
const cards = ['a', 'b', 'source'].map(id => ({ id, projectId, title: id, updatedAt: at }));
const trial: ResultTrial = { id: 'checked', projectId, targetBranch: 'main', targetHead: head, resultHead: 'b'.repeat(40),
  scriptName: 'check', testedAt: at, pages: ['index.html'], changes: [{ path: 'example.html', kind: 'added' }],
  cards: cards.slice(0, 2).map(card => ({ cardId: card.id, title: card.title, sourceHead: card.id.repeat(40) })) };

async function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    onDeviceLocked: vi.fn(() => () => {}), cancelTranscription: vi.fn(async () => {}),
    projectChangelog: vi.fn().mockResolvedValue({ projectId, head, commits: [], integrationReceipts: [] }),
    integrationQueue: vi.fn().mockResolvedValue([]),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head, available: false }),
    projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
    listProjectQaCaptures: vi.fn().mockResolvedValue({ items: [] }),
    cardQaReports: vi.fn().mockResolvedValue([]),
    resultBatchCandidates: vi.fn().mockResolvedValue(trial.cards),
    lastResultTrial: vi.fn(async (): Promise<ResultTrial | null> => trial),
    resultTrialPage: vi.fn(async (input: ResultTrialPage) => ({ ...input,
      frame: { kind: 'image', image: png, width: 1, height: 1, incomplete: false, clipped: false, links: [] } })),
    testResultBatch: vi.fn(), integrateResultBatch: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['show', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value(this: HTMLDialogElement) { this.open = method === 'show'; } });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    restore.forEach(cleanup => cleanup());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const render = (references = ['source'], changed = '') => act(async () => {
    const snapshot = { project: { id: projectId }, references,
      cards: cards.map(card => card.id === changed ? { ...card, updatedAt: '2026-03-10T12:01:00Z' } : card) } as ProjectSnapshot;
    root.render(<ProjectResultView projectId={projectId} projectName="Demo" inline snapshot={snapshot}
      language="en" items={[]} onClose={vi.fn()} onOpenCard={vi.fn()} onFeed={vi.fn()} />);
  });
  await render();
  const click = (selector: string) => act(async () => { host.querySelector<HTMLElement>(selector)!.click(); });
  await click('[data-tab=checks]');
  await click('.batch-trial > button');
  expect(host.querySelector('.batch-trial img')?.getAttribute('src')).toBe(png);
  return { api, host, render };
}

it.each(['withdrawn', 'edited'])('removes a visible trial before the next read resolves when a reference is %s', async change => {
  const { api, host, render } = await setup();
  await render(['source'], 'a');
  expect(api.lastResultTrial).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.batch-trial img')).toBeTruthy();
  host.querySelector<HTMLElement>('.batch-trial .joint-project')!.focus();

  let finish!: (value: null) => void;
  api.lastResultTrial.mockImplementationOnce(() => new Promise<ResultTrial | null>(resolve => { finish = resolve; }));
  await render(change === 'withdrawn' ? [] : ['source'], 'source');
  expect(api.lastResultTrial).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.batch-trial')).toBeNull();
  expect(host.textContent).not.toContain('example.html');
  expect(document.activeElement).toBe(host.querySelector('.batch-results .result-action-title'));
  await act(async () => finish(null));
  expect(host.querySelector('.batch-trial')).toBeNull();
  expect(api.resultTrialPage).toHaveBeenCalledTimes(1);
  expect(api.testResultBatch).not.toHaveBeenCalled();
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
});

it('ignores a superseded project read even when the reference is released again', async () => {
  const { api, host, render } = await setup();
  let deliver!: (value: ResultTrial) => void;
  api.lastResultTrial.mockImplementationOnce(() => new Promise<ResultTrial | null>(resolve => { deliver = resolve; })).mockResolvedValue(null);
  await render([]);
  await render(['source']);
  await act(async () => deliver(trial));
  expect(host.querySelector('.batch-trial')).toBeNull();
  expect(api.resultTrialPage).toHaveBeenCalledTimes(1);
});
