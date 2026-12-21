// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChatHost } from '../../src/renderer/components/ProjectChatHost';

afterEach(() => { document.body.replaceChildren(); });

it('keeps floating chat open for board clicks and outside Escape, closes locally and preserves an unfinished draft', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const edit = vi.fn();
  const boardEscape = vi.fn();
  function Harness() {
    const [open, setOpen] = useState(true);
    return <><button type="button" className="open-chat" onClick={() => setOpen(true)}>Open chat</button>
      <button type="button" className="board-action" onClick={edit}
        onKeyDown={event => { if (event.key === 'Escape') boardEscape(); }}>Edit board</button>
      <ProjectChatHost page={false} open={open} onClose={() => setOpen(false)}>
        <input aria-label="Unfinished question" defaultValue="First thought" />
      </ProjectChatHost></>;
  }
  try {
    await act(async () => { root.render(<Harness />); });
    const input = mount.querySelector<HTMLInputElement>('.project-chat-host input')!;
    input.value = 'Unfinished question';
    const board = mount.querySelector<HTMLButtonElement>('.board-action')!;
    const chat = mount.querySelector<HTMLElement>('.project-chat-host.dock')!;
    expect(mount.querySelector('.project-chat-backdrop, [aria-modal]')).toBeNull();
    const outside = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const globalEscape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    await act(async () => {
      board.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      board.focus();
      board.click();
      board.dispatchEvent(outside);
      window.dispatchEvent(globalEscape);
    });
    expect(edit).toHaveBeenCalledOnce();
    expect(boardEscape).toHaveBeenCalledOnce();
    expect(outside.defaultPrevented).toBe(false);
    expect(globalEscape.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(board);
    expect(chat.hidden).toBe(false);
    await act(async () => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(chat.hidden).toBe(true);
    await act(async () => { mount.querySelector<HTMLButtonElement>('.open-chat')!.click(); });
    expect(mount.querySelector<HTMLInputElement>('.project-chat-host input')).toBe(input);
    expect(input.value).toBe('Unfinished question');
    await act(async () => { mount.querySelector<HTMLButtonElement>('.project-chat-close')!.click(); });
    expect(mount.querySelector('.project-chat-host')?.hasAttribute('hidden')).toBe(true);
  } finally {
    await act(async () => { root.unmount(); });
  }
});

async function chatWindow(width = 1440, height = 900) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const resize = (width: number, height: number) => act(async () => {
    vi.stubGlobal('innerWidth', width); vi.stubGlobal('innerHeight', height);
    window.dispatchEvent(new Event('resize'));
  });
  await resize(width, height);
  const mount = document.createElement('main');
  const opener = document.createElement('button');
  document.body.append(opener, mount);
  const root = createRoot(mount);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
  const close = vi.fn();
  const scope = vi.fn();
  const changeSide = vi.fn();
  const get = <T extends HTMLElement = HTMLElement,>(selector: string) => mount.querySelector<T>(selector)!;
  const click = (selector: string) => act(async () => { get(selector).click(); });
  const render = ({ open = true, page = false, side = false, team = false, manager = false, nested = false } = {}) => act(async () => {
    root.render(<ProjectChatHost open={open} page={page} side={side} onSideChange={changeSide} projectName="Fjord" scope={team ? 'team' : 'private'}
      onScope={manager ? undefined : scope} privateManager={manager} onClose={close}>
      <div hidden={team}>
        <textarea id="project-chat-message" defaultValue="Plan" />
        <input id="panel" onKeyDown={event => event.preventDefault()} />
        {nested && <dialog open><button id="child" type="button">Child</button></dialog>}
      </div>
      <div className="project-chat-team" hidden={!team}>
        {manager ? <section className="manager-in-chat" /> : <textarea id="team-discussion-body" />}
      </div>
    </ProjectChatHost>);
  });
  opener.focus();
  await render();
  const box = get('.project-chat-host');
  const rect = () => {
    const { left, top, width, height } = box.style;
    return [left, top, width, height].map(value => Number.parseInt(value, 10));
  };
  const pointer = (kind: string, x: number, y: number, target: EventTarget = window, id = 1, button = 0) =>
    act(async () => {
      const event = new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
      Object.defineProperty(event, 'pointerId', { value: id });
      target.dispatchEvent(event);
    });
  const drag = async (target: string, x: number, y: number) => {
    await pointer('pointerdown', 10, 10, get(target));
    await pointer('pointermove', x + 10, y + 10);
    await pointer('pointerup', x + 10, y + 10);
  };
  const key = (selector: string, key: string, extra: KeyboardEventInit = {}) => act(async () => {
    get(selector).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...extra }));
  });
  return { close, opener, box, scope, changeSide, get, click, render, resize, rect, pointer, drag, key };
}

it('centers a floating window, captures a two-axis resize and remembers the chosen frame and both drafts across close and page mode', async () => {
  const f = await chatWindow();
  expect(f.rect()).toEqual([260, 80, 920, 740]);
  expect(f.get('dialog').hasAttribute('aria-modal')).toBe(false);
  expect(f.get('.project-chat-bar').textContent).not.toContain('Fjord');
  expect(f.get('.project-chat-layer').getAttribute('aria-description')).toBe('Fjord');
  const privateField = f.get<HTMLTextAreaElement>('#project-chat-message');
  const teamField = f.get<HTMLTextAreaElement>('#team-discussion-body');
  privateField.value = 'Meine Frage';
  teamField.value = 'Teamfrage';
  await f.drag('.project-chat-drag', 65, -38);
  await f.drag('.project-chat-resize', 95, 55);
  const saved = [325, 42, 1015, 795];
  expect(f.rect()).toEqual(saved);
  await f.click('.project-chat-scope button:last-child');
  expect(f.scope).toHaveBeenCalledWith('team');
  await f.render({ team: true });
  expect(f.get('.project-chat-scope [aria-current]').textContent).toBe('Team');
  await f.render({ open: false, team: true });
  expect(f.box.hidden).toBe(true);
  expect(f.get('dialog').hasAttribute('aria-modal')).toBe(false);
  await f.render({ page: true, open: false });
  expect(f.box.matches('.page:not([hidden])')).toBe(true);
  expect(f.box.style.width).toBe('');
  expect(f.get('.project-chat-resize')).toBeNull();
  expect(f.get('.project-chat-maximize')).toBeNull();
  await f.key('#project-chat-message', 'Escape');
  expect(f.close).not.toHaveBeenCalled();
  await f.render({ team: true });
  expect(f.rect()).toEqual(saved);
  expect(f.get('#project-chat-message')).toBe(privateField);
  expect(f.get('#team-discussion-body')).toBe(teamField);
  expect([privateField.value, teamField.value]).toEqual(['Meine Frage', 'Teamfrage']);
});

it('bounds all four edges, supports keyboard movement and restores the preferred frame after a smaller screen', async () => {
  const f = await chatWindow();
  await f.drag('[data-edge="left"]', 100, -200);
  expect(f.rect()).toEqual([360, 80, 820, 740]);
  await f.drag('[data-edge="top"]', -200, 150);
  expect(f.rect()).toEqual([360, 230, 820, 590]);
  await f.drag('[data-edge="right"]', 5000, 0);
  await f.drag('[data-edge="bottom"]', 0, 5000);
  expect(f.rect()).toEqual([360, 230, 1080, 670]);
  await f.key('.project-chat-resize', 'Home');
  await f.key('.project-chat-drag', 'ArrowUp');
  await f.key('.project-chat-drag', 'ArrowRight', { shiftKey: true });
  await f.key('.project-chat-resize', 'ArrowLeft');
  await f.key('.project-chat-resize', 'ArrowDown');
  expect(f.rect()).toEqual([261, 64, 904, 756]);
  await f.resize(430, 760);
  expect(f.rect()).toEqual([0, 4, 430, 756]);
  await f.resize(314, 297);
  expect(f.rect()).toEqual([0, 0, 314, 297]);
  await f.resize(1440, 900);
  expect(f.rect()).toEqual([261, 64, 904, 756]);
  await f.key('.project-chat-drag', 'Home');
  expect(f.rect()).toEqual([268, 72, 904, 756]);
  await f.drag('.project-chat-resize', -2000, -2000);
  await f.drag('.project-chat-drag', -2000, 2000);
  expect(f.rect()).toEqual([0, 540, 360, 360]);
});

it('maximizes without overwriting the prior bounds and preserves the private manager label', async () => {
  const f = await chatWindow(430, 760);
  await f.render({ team: true, manager: true });
  expect(f.get('.project-chat-scope').textContent).toContain('Privater Manager');
  expect(f.get('.project-chat-scope button')).toBeNull();
  expect(f.rect()).toEqual([8, 10, 414, 740]);
  await f.drag('.project-chat-resize', -40, -30);
  await f.click('.project-chat-maximize');
  expect(f.rect()).toEqual([0, 0, 430, 760]);
  expect(f.get('.project-chat-maximize').getAttribute('aria-label')).toBe('Fenster wiederherstellen');
  expect(f.get('.project-chat-resize')).toBeNull();
  await f.drag('.project-chat-drag', 90, 90);
  await f.resize(470, 840);
  expect(f.rect()).toEqual([0, 0, 470, 840]);
  await act(async () => { f.get('.project-chat-drag').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(f.rect()).toEqual([8, 10, 374, 710]);
});

it('ignores extra pointers and aborts a pointer operation before closing the conversation', async () => {
  const f = await chatWindow();
  const original = f.rect();
  await f.pointer('pointerdown', 12, 12, f.get('.project-chat-drag'), 1, 2);
  await f.pointer('pointermove', 100, 100);
  expect(f.rect()).toEqual(original);
  await f.pointer('pointerdown', 12, 12, f.get('.project-chat-drag'));
  await f.pointer('pointermove', 100, 100, window, 2);
  expect(f.rect()).toEqual(original);
  await f.pointer('pointermove', 40, 50);
  expect(f.rect()).not.toEqual(original);
  await f.key('#project-chat-message', 'Escape');
  expect(f.close).not.toHaveBeenCalled();
  expect(f.rect()).toEqual(original);
  await f.pointer('pointerdown', 12, 12, f.get('.project-chat-resize'));
  await f.pointer('pointermove', 80, 60);
  await f.pointer('pointercancel', 80, 60);
  expect(f.rect()).toEqual(original);
  await f.key('#project-chat-message', 'Escape');
  expect(f.close).toHaveBeenCalledOnce();
});

it('focuses only the visible composer and respects inner Escape, native dialogs, IME and focus return', async () => {
  const f = await chatWindow();
  expect(document.activeElement).toBe(f.get('#project-chat-message'));
  await f.key('#panel', 'Escape');
  await f.key('#project-chat-message', 'Escape', { isComposing: true });
  // Info and agent controls normally consume keydown in the capture phase.
  // Native cancel must not dismiss the parent if either panel remains open.
  for (const markup of ['<button class="project-chat-info" aria-expanded="true"></button>', '<aside role="dialog"></aside>']) {
    f.box.insertAdjacentHTML('beforeend', markup);
    await act(async () => { f.get('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); });
    f.box.lastElementChild!.remove();
  }
  await f.render({ nested: true });
  await f.key('#child', 'Escape');
  await act(async () => { f.get('dialog dialog').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })); });
  expect(f.close).not.toHaveBeenCalled();
  await f.render({ open: false });
  expect(document.activeElement).toBe(f.opener);
  await f.render({ team: true });
  expect(document.activeElement).toBe(f.get('#team-discussion-body'));
  await f.key('#team-discussion-body', 'Escape');
  expect(f.close).toHaveBeenCalledOnce();
});

it('docks on release when the floating window reaches the right edge before the pointer does', async () => {
  const f = await chatWindow();
  await f.pointer('pointerdown', 720, 100, f.get('.project-chat-drag'));
  await f.pointer('pointermove', 1000, 100);
  const [left, , width] = f.rect();
  expect(left + width).toBe(1440);
  expect(f.changeSide).not.toHaveBeenCalled();
  await f.pointer('pointerup', 1000, 100);
  expect(f.changeSide.mock.calls).toEqual([[true]]);
});

it('does not dock on cancellation, retreat, resizing to the edge or dragging vertically along it', async () => {
  const f = await chatWindow();
  const bar = f.get('.project-chat-drag');
  const original = f.rect();
  await f.pointer('pointerdown', 720, 100, bar);
  await f.pointer('pointerup', 720, 100);
  await f.click('.project-chat-drag');
  expect(f.rect()).toEqual(original);
  await f.pointer('pointerdown', 720, 100, bar);
  await f.pointer('pointermove', 1000, 100);
  await f.pointer('pointercancel', 1000, 100);
  expect(f.rect()).toEqual(original);
  await f.pointer('pointerdown', 720, 100, bar);
  await f.pointer('pointermove', 1000, 100);
  await f.pointer('pointermove', 730, 100);
  await f.pointer('pointerup', 730, 100);
  await f.drag('[data-edge="right"]', 1000, 0);
  const [left, top, width] = f.rect();
  expect(left + width).toBe(1440);
  await f.pointer('pointerdown', 720, 100, bar);
  await f.pointer('pointermove', 720, 140);
  await f.pointer('pointerup', 720, 140);
  expect(f.rect()[1]).toBe(top + 40);
  expect(f.changeSide).not.toHaveBeenCalled();
});

it('undocks only after a leftward pull and continues moving the floating chat in the same gesture', async () => {
  const f = await chatWindow();
  await f.render({ side: true });
  const bar = f.get('.project-chat-drag');
  const field = f.get('#project-chat-message');
  await f.pointer('pointerdown', 1220, 24, bar);
  await f.pointer('pointerup', 1220, 24);
  await f.click('.project-chat-drag');
  await f.pointer('pointerdown', 1220, 24, bar);
  await f.pointer('pointermove', 1212, 48);
  expect(f.changeSide).not.toHaveBeenCalled();
  await f.pointer('pointermove', 850, 48);
  expect(f.changeSide.mock.calls).toEqual([[false]]);
  await f.render();
  const [left] = f.rect();
  await f.pointer('pointermove', 700, 60);
  expect(f.rect()[0]).toBeLessThan(left);
  await f.pointer('pointerup', 700, 60);
  const released = f.rect();
  await f.pointer('pointermove', 550, 80);
  expect(f.rect()).toEqual(released);
  expect(f.get('#project-chat-message')).toBe(field);
  expect(f.changeSide.mock.calls).toEqual([[false]]);
});

it('docks the same conversation beside the board without a backdrop or global Escape interception', async () => {
  const f = await chatWindow();
  const field = f.get<HTMLTextAreaElement>('#project-chat-message');
  const dialog = f.get<HTMLDialogElement>('dialog');
  field.value = 'Unsent';
  const original = f.rect();
  await f.click('.project-chat-side-toggle');
  expect(f.changeSide).toHaveBeenLastCalledWith(true);
  await f.render({ side: true });
  expect(f.get('.project-chat-layer.side')).toBe(dialog);
  expect(f.get('.project-chat-host.side')).toBe(f.box);
  expect(f.get('#project-chat-message')).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(dialog.hasAttribute('aria-modal')).toBe(false);
  expect(f.get('.project-chat-backdrop')).toBeNull();
  expect(f.get('.project-chat-maximize')).toBeNull();
  expect(f.get('.project-chat-resize')).toBeNull();
  expect(f.box.style.width).toBe('');
  const escape = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
  await act(async () => {
    f.opener.focus(); f.opener.click();
    f.opener.dispatchEvent(escape);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  expect(f.close).not.toHaveBeenCalled();
  expect(escape.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(f.opener);
  await f.click('.project-chat-side-toggle');
  expect(f.changeSide).toHaveBeenLastCalledWith(false);
  await f.render();
  expect(f.get('.project-chat-host.dock')).toBe(f.box);
  expect(f.get('.project-chat-backdrop')).toBeNull();
  expect(dialog.hasAttribute('aria-modal')).toBe(false);
  expect(f.get('#project-chat-message')).toBe(field);
  expect(field.value).toBe('Unsent');
  expect(f.rect()).toEqual(original);
});

it('uses show() in both modes, keeps board focus on auto-open and restores composer focus after undocking', async () => {
  const f = await chatWindow();
  await f.render({ open: false });
  const dialog = f.get<HTMLDialogElement>('dialog');
  const show = vi.fn(() => {
    dialog.open = true;
    if (!dialog.inert) f.get('.project-chat-scope button').focus();
  });
  const showModal = vi.fn(() => { dialog.open = true; });
  const close = vi.fn(() => { dialog.open = false; f.opener.focus(); });
  Object.assign(dialog, { show, showModal, close });
  f.opener.focus();
  await f.render({ side: true, team: true });
  expect(show).toHaveBeenCalledOnce();
  expect(showModal).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(f.opener);
  expect(dialog.inert).toBe(false);
  await f.render({ team: true });
  expect(close).toHaveBeenCalledOnce();
  expect(show).toHaveBeenCalledTimes(2);
  expect(showModal).not.toHaveBeenCalled();
  expect(f.get('.project-chat-layer.dock')).toBe(dialog);
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(f.get('#team-discussion-body'));
  await f.render({ side: true, team: true });
  expect(show).toHaveBeenCalledTimes(3);
  expect(showModal).not.toHaveBeenCalled();
  expect(f.get('.project-chat-layer.side')).toBe(dialog);
  expect(document.activeElement).toBe(f.get('#team-discussion-body'));
  await f.key('#team-discussion-body', 'Escape');
  expect(f.close).toHaveBeenCalledOnce();
});

it('keeps 480px of board usable and measures the handle against the stage rather than the whole display', async () => {
  const f = await chatWindow();
  const dialog = f.get('dialog');
  const stage = dialog.parentElement!;
  stage.className = 'project-stage';
  let width = 1000;
  Object.defineProperty(stage, 'clientWidth', { configurable: true, get: () => width });
  await f.render({ side: true });
  const grip = '.project-chat-side-resize';
  expect(f.get(grip).getAttribute('aria-valuenow')).toBe('400');
  expect(f.get(grip).getAttribute('aria-valuemax')).toBe('520');
  await f.drag(grip, -500, 0);
  expect(f.get(grip).getAttribute('aria-valuenow')).toBe('520');
  await f.drag(grip, 12, 0);
  expect(f.get(grip).getAttribute('aria-valuenow')).toBe('508');
  width = 820;
  await f.resize(1080, 900);
  expect(f.get(grip).getAttribute('aria-valuenow')).toBe('340');
  width = 1000;
  await f.resize(1440, 900);
  expect(f.get(grip).getAttribute('aria-valuenow')).toBe('508');
});

it('resizes from the left with pointer or keyboard, clips only temporarily, and leaves floating bounds intact', async () => {
  const f = await chatWindow();
  await f.drag('.project-chat-resize', -60, -35);
  const original = f.rect();
  await f.click('.project-chat-maximize');
  await f.render({ side: true });
  const width = () => f.get('dialog').style.getPropertyValue('--project-chat-side-width');
  const grip = '.project-chat-side-resize';
  expect(f.get(grip).getAttribute('aria-orientation')).toBe('vertical');
  expect(width()).toBe('440px');
  await f.drag(grip, -120, 45);
  expect(width()).toBe('560px');
  await f.key(grip, 'ArrowRight');
  await f.key(grip, 'ArrowLeft', { shiftKey: true });
  expect(width()).toBe('545px');
  await f.resize(800, 700);
  expect(width()).toBe('440px');
  expect(f.get(grip).getAttribute('aria-valuemax')).toBe('440');
  await f.resize(1440, 900);
  expect(width()).toBe('545px');
  await f.drag(grip, -700, 0);
  expect(width()).toBe('700px');
  await f.drag(grip, 700, 0);
  expect(width()).toBe('340px');
  await f.key(grip, 'Home');
  expect(width()).toBe('440px');
  await f.drag(grip, -40, 0);
  await f.render({ side: true, open: false });
  expect(width()).toBe('');
  await f.render({ side: true });
  expect(width()).toBe('480px');
  await f.render();
  expect(width()).toBe('');
  await f.click('.project-chat-maximize');
  expect(f.rect()).toEqual(original);
});
