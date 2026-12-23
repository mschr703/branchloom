import { randomUUID } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import type { TeamRemoteClient } from './team-remote-client';

/** Two members use one sub-board: the guest builds it over the network, the owner opens it on the visible canvas and adds to it. */
export async function exerciseTeamSubBoard(window: BrowserWindow, guest: TeamRemoteClient, scope: { workspaceId: string; projectId: string }): Promise<void> {
  const send = (operation: Parameters<TeamRemoteClient['mutateWhiteboard']>[0]['operation']) => guest.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation });
  const board = (await send({ kind: 'create-node', title: 'Checkout flow', x: 400, y: 420, subBoard: true })).node;
  if (!board?.subBoard) throw new Error('The coordinator did not store the sub-board.');
  await send({ kind: 'create-node', title: 'Pay by card', x: 40, y: 40, boardId: board.id });
  await send({ kind: 'create-node', title: 'Receipt', x: 0, y: 760 });
  const added = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Sub-board smoke timed out: ' + label);
    };
    const box = (title) => [...document.querySelectorAll('.team-wb-node:not(.team-wb-new-draft)')].find((node) => node.textContent?.includes(title));
    (await wait(() => box('Checkout flow')?.querySelector('.wb-sub-board-open'), 'sub-board of the other member')).click();
    await wait(() => document.querySelector('.wb-path h3')?.textContent === 'Checkout flow' && box('Pay by card'), 'opened level');
    if (box('Shared product direction')) throw new Error('A box of the main board lies on the open sub-board.');
    (await wait(() => document.querySelector('.team-wb-tool-add:enabled'), 'add tool')).click();
    (await wait(() => document.querySelector('.team-wb-tool-palette button[data-shape="card"]:enabled'), 'new area')).click();
    const title = await wait(() => document.querySelector('.team-wb-inspector input'), 'title');
    title.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Pay in cash');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    const saved = await wait(async () => (await window.studio.teamWhiteboard({ ...${JSON.stringify(scope)}, levels: true })).nodes.find((node) => node.title === 'Pay in cash'), 'saved box');
    await wait(() => box('Pay in cash'), 'saved box on the canvas');
    document.querySelector('.wb-path-back').click();
    await wait(() => box('Shared product direction') && !box('Pay by card') && !document.querySelector('.wb-path'), 'way back');
    // A box of the main board moves inside after a preview, and undo brings it back.
    const level = async () => (await window.studio.teamWhiteboard({ ...${JSON.stringify(scope)}, levels: true })).nodes.find((node) => node.title === 'Receipt')?.boardId ?? null;
    (await wait(() => box('Receipt'), 'box to move')).click();
    (await wait(() => document.querySelector('.wb-selection-bar [data-wb-move]:enabled'), 'move')).click();
    (await wait(() => [...document.querySelectorAll('.wb-move label')].find((label) => label.textContent.includes('Checkout flow'))?.querySelector('input'), 'place to move to')).click();
    (await wait(() => document.querySelector('.wb-move .primary-button:enabled'), 'confirmed move')).click();
    await wait(async () => await level() === saved.boardId && !box('Receipt'), 'moved box');
    (await wait(() => [...document.querySelectorAll('.wb-step')].slice(0, 1).find((step) => !step.disabled), 'undo')).click();
    await wait(async () => await level() === null && box('Receipt'), 'move taken back');
    return saved.boardId;
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`) as unknown;
  if (added !== board.id) throw new Error(typeof added === 'object' && added ? String((added as { smokeError?: string }).smokeError) : 'The new box is not on the open sub-board.');
  // An app that does not know levels keeps a clean main board and cannot lose anything.
  const older = await guest.whiteboard(scope);
  const locked = older.nodes.find(node => node.id === board.id);
  if (older.nodes.some(node => node.title.startsWith('Pay ')) || locked?.subBoard || !locked?.description.includes('Pay by card')) throw new Error('An older app does not get the main board on its own.');
  await send({ kind: 'delete-board', id: board.id, expectedRevision: locked.revision, contents: 2 });
  await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (![...document.querySelectorAll('.team-wb-node')].some((node) => node.textContent?.includes('Checkout flow'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The removed sub-board stayed on the visible canvas.');
  })()`);
}
