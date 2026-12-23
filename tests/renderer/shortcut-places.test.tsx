// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { isMoveShortcut } from '../../src/renderer/components/BoardView';
import { DesignConversation } from '../../src/renderer/components/DesignConversation';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { TeamCardActions } from '../../src/renderer/components/TeamBoardPositions';
import { useTeamBoardMoves } from '../../src/renderer/components/TeamBoardMoves';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import type { ProjectSnapshot } from '../../src/shared/types';

beforeEach(() => { localStorage.clear(); resetAllShortcuts(); });

async function mount(node: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(node));
  const press = (selector: string, key: string, more: KeyboardEventInit = {}) => act(async () => {
    host.querySelector(selector)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
  });
  return { host, press };
}

it('asks in the design conversation with the chosen key and says so', async () => {
  saveShortcut('send', ['Mod+J']);
  const onAsk = vi.fn();
  const none = () => undefined;
  const { host, press } = await mount(<DesignConversation active guide={{ projectId: 'p', revision: 1, draft: null, approved: null, history: [] } as never}
    remote={false} profile={null} busy={false} sending={false} ready canClear={false} question="More contrast?" failure="" notice="" proposal={false} conflict={false}
    onChange={none} onAsk={onAsk} onClear={none} onReview={none} onReload={none} />);
  expect(host.querySelector('.design-guide-actions span')?.textContent).toBe('Strg+J');
  await press('textarea', 'Enter', { ctrlKey: true });
  expect(onAsk).not.toHaveBeenCalled();
  await press('textarea', 'j', { ctrlKey: true });
  expect(onAsk).toHaveBeenCalledOnce();
});

it('asks in the project chat with the chosen key and names it on the button', async () => {
  expect(saveShortcut('send', ['Mod+J', 'F8'])).toBeNull();
  const discussProject = vi.fn(() => new Promise(() => undefined));
  vi.stubGlobal('studio', { discussProject, workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }) });
  const snapshot = { project: { id: 'p', name: 'Synthetic workspace', path: '/synthetic', createdAt: '' }, columns: [], cards: [],
    agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
  const { host, press } = await mount(<ProjectChat snapshot={snapshot} onSaveTask={async () => undefined} onOpenCard={() => undefined} />);
  const button = host.querySelector('.chat-send')!;
  expect(button.getAttribute('title')).toBe('Strg+J zum Fragen');
  expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+J Meta+J F8');
  await act(async () => {
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'What is open?');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('#project-chat-message', 'Enter', { ctrlKey: true });
  expect(discussProject).not.toHaveBeenCalled();
  await press('#project-chat-message', 'F8');
  expect(discussProject).toHaveBeenCalledOnce();
});

it('moves cards on both boards with the chosen key and shows it in the menu', async () => {
  saveShortcut('moveCard', ['V']);
  const key = (value: string) => ({ key: value, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
  expect([isMoveShortcut(key('v')), isMoveShortcut(key('m'))]).toEqual([true, false]);

  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
  const card = { id: 'one', title: 'Synthetic card', columnId: 'todo', revision: 0 };
  const board = { columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }], cards: [card], queueState: 'off' } as never;
  const idle = { workspaceId: 'w', projectId: 'p', memberId: 'm', enabled: true, canStart: true, busyCardIds: [],
    reload: async () => undefined, onSending: () => undefined };
  function Fixture() {
    const moves = useTeamBoardMoves({ ...idle, board, language: 'de' });
    return <><button id="card" type="button" onKeyDown={event => moves.onKeyDown(event, card as never)}>Card</button>{moves.control}
      <TeamCardActions card={card as never} move={() => undefined} language="de" /></>;
  }
  const { host, press } = await mount(<Fixture />);
  await press('#card', 'm');
  expect(document.querySelector('.team-move-choice')).toBeNull();
  await act(async () => { host.querySelector<HTMLButtonElement>('#card ~ * button, #card ~ button')!.click(); });
  expect(document.querySelector('.card-quick-actions kbd')?.textContent).toBe('V');
  await press('#card', 'v');
  expect(document.querySelector('.team-move-choice')).not.toBeNull();
});

it('leaves no place with a fixed key for sending', () => {
  const root = join(process.cwd(), 'src/renderer');
  const fixed = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.tsx'))
    .filter(name => /(?:ctrlKey \|\| \w+\.metaKey\)[^\n]*'Enter'|'Enter'[^\n]*ctrlKey \|\| \w+\.metaKey\))/.test(readFileSync(join(root, name), 'utf8')))
    .map(name => name.replaceAll('\\', '/'));
  expect(fixed).toEqual([]);
});
