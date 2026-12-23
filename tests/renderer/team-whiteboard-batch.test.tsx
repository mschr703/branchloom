// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWhiteboardBatch } from '../../src/renderer/components/TeamWhiteboardBatch';
import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'm' };
const task = (id: string): TeamWhiteboardNode => ({
  id, projectId: 'p', title: id, description: 'Sketch ' + id, revision: 1, shape: 'step', reference: null,
  planState: 'draft', x: 0, y: 0, width: null, height: null, createdAt: '', updatedAt: '',
});
const snapshot: TeamWhiteboardSnapshot = {
  projectId: 'p', revision: 6, edges: [], nodes: [task('a'), task('b'), task('waiting'), task('pair'), task('question?'),
    { ...task('linked'), reference: { kind: 'card', cardId: 'card' } }, { ...task('file'), localAttachment: true }],
};
const selector = (key: string) => '[data-wb-batch="' + key + '"]';
const button = (key: string) => document.querySelector<HTMLButtonElement>(selector(key))!;
const click = async (key: string) => act(async () => button(key).click());
const remotePreview = ({ nodeId }: { nodeId: string }) => ({
  projectId: 'p', nodeId, targetColumnId: 'safe', mode: 'create', cardId: null, cardTitle: nodeId, title: nodeId,
  description: task(nodeId).description, columnName: 'Safe', sourceRevision: 1, previewToken: 'token-' + nodeId,
});
let root: ReturnType<typeof createRoot>;

async function mount(accept: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const prototype = HTMLDialogElement.prototype;
  if (!prototype.showModal) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
    installed = true;
  }
  const studio = {
    teamBoard: vi.fn(async () => ({ columns: [{ id: 'auto', startsAgent: true }, { id: 'safe', name: 'Safe' }], cards: [] })),
    teamWhiteboard: vi.fn(async () => snapshot),
    listTeamPlanRequests: vi.fn(async () => [{ nodeId: 'waiting', projectId: 'p', status: 'pending' }]),
    listTeamPlanBundles: vi.fn(async () => [{ projectId: 'p', status: 'pending', preview: { sourceNodeId: 'pair', targetNodeId: 'x' } }]),
    previewTeamPlanRequest: vi.fn(remotePreview),
    previewTeamWhiteboardPromotion: vi.fn(remotePreview),
    submitTeamPlanRequest: vi.fn(), acceptTeamWhiteboardPromotion: vi.fn(),
  };
  vi.stubGlobal('studio', studio);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const render = async (board: TeamWhiteboardSnapshot) => act(async () => root.render(<TeamWhiteboardBatch
    {...scope} memberId="m" accept={accept} snapshot={board} ids={board.nodes.map(node => node.id)}
    disabled={false} onClose={vi.fn()} onBusyChange={vi.fn()} refresh={vi.fn()} />));
  await render(snapshot);
  const select = document.querySelector<HTMLSelectElement>(selector('column'))!;
  expect(select.options).toHaveLength(2);
  const choices = document.querySelectorAll<HTMLInputElement>(selector('choose'));
  expect(choices).toHaveLength(2);
  expect(button('prepare').disabled).toBe(true);
  await act(async () => {
    select.value = 'safe';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    choices.forEach(item => item.click());
  });
  await click('prepare');
  expect(studio.acceptTeamWhiteboardPromotion).not.toHaveBeenCalled();
  expect(studio.submitTeamPlanRequest).not.toHaveBeenCalled();
  return { studio, render };
}
let installed = false;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  if (installed) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    installed = false;
  }
});

it('limits proposals to chosen eligible tasks, resolves missing acknowledgements by immutable member receipt', async () => {
  const { studio } = await mount(false);
  expect(studio.previewTeamPlanRequest.mock.calls.map(([input]) => input.nodeId)).toEqual(['a', 'b']);
  studio.submitTeamPlanRequest.mockImplementation(async input => {
    expect(input).toMatchObject(scope);
    const request = { ...input, requesterId: 'm', requestMutationId: input.mutationId, status: 'pending' };
    if (input.nodeId === 'b') {
      studio.listTeamPlanRequests.mockResolvedValueOnce([request]);
      throw Error('Connection interrupted');
    }
    return { request };
  });
  await click('confirm');
  expect(document.querySelector('[role=status]')?.textContent).toContain('2/2');
  expect(studio.submitTeamPlanRequest).toHaveBeenCalledTimes(2);
  expect(studio.acceptTeamWhiteboardPromotion).not.toHaveBeenCalled();
});

it('stops on an unrelated receipt, retries only the unconfirmed item with the original id', async () => {
  const { studio } = await mount(false);
  studio.submitTeamPlanRequest.mockImplementation(async input => {
    const request = { ...input, requesterId: 'm', requestMutationId: input.mutationId, status: 'pending' };
    if (studio.submitTeamPlanRequest.mock.calls.length === 2) {
      studio.listTeamPlanRequests.mockResolvedValueOnce([{ ...request, requesterId: 'other' }]);
      throw Error('Lost');
    }
    return { request };
  });
  await click('confirm');
  expect(document.querySelector('[role=status]')?.textContent).toContain('1/2');
  await click('confirm');
  const sent = studio.submitTeamPlanRequest.mock.calls.map(([input]) => input);
  expect(sent.map(item => item.nodeId)).toEqual(['a', 'b', 'b']);
  expect(sent[2].mutationId).toBe(sent[1].mutationId);
});

it('blocks changed boxes and newly pending requests even after preview', async () => {
  const { studio, render } = await mount(true);
  await render({ ...snapshot, nodes: snapshot.nodes.map(node => node.id === 'a' ? { ...node, revision: 2 } : node) });
  expect(button('confirm').disabled).toBe(true);
  await render(snapshot);
  studio.listTeamPlanRequests.mockResolvedValueOnce([{ nodeId: 'a', projectId: 'p', status: 'pending' }]);
  await click('confirm');
  expect(studio.acceptTeamWhiteboardPromotion).not.toHaveBeenCalled();
});

it('looks up the exact admin receipt only on a consumed preview', async () => {
  const { studio } = await mount(true);
  studio.acceptTeamWhiteboardPromotion.mockImplementation(async input => {
    if (studio.acceptTeamWhiteboardPromotion.mock.calls.length === 1) throw Error('Lost');
    return { projectId: 'p', nodeId: input.nodeId, cardId: 'new-' + input.nodeId, repeated: input.nodeId === 'a' };
  });
  studio.teamWhiteboard.mockResolvedValueOnce({ ...snapshot, nodes: [
    { ...task('a'), revision: 2, reference: { kind: 'card', cardId: 'new-a' }, planState: 'accepted' },
  ] });
  await click('confirm');
  const calls = studio.acceptTeamWhiteboardPromotion.mock.calls;
  expect(calls.map(([item]) => item.nodeId)).toEqual(['a', 'a', 'b']);
  expect(calls[0]).toEqual(calls[1]);
  // The accepted box may lie on a sub-board.
  expect(studio.teamWhiteboard).toHaveBeenCalledWith(expect.objectContaining({ levels: true }));
  expect(document.querySelector('[role=status]')?.textContent).toContain('2/2');
});

it('allows a deliberate stop and resumes without submitting confirmed items again', async () => {
  const { studio } = await mount(true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  studio.acceptTeamWhiteboardPromotion.mockImplementation(async input => {
    await gate;
    return { projectId: 'p', nodeId: input.nodeId, cardId: 'card-' + input.nodeId };
  });
  await click('confirm');
  await click('stop');
  await act(async () => release());
  expect(studio.acceptTeamWhiteboardPromotion).toHaveBeenCalledTimes(1);
  await click('confirm');
  expect(studio.acceptTeamWhiteboardPromotion).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[role=status]')?.textContent).toContain('2/2');
});
