// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import type { Creation, CreationsView } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', () => ({ useTeamProjectNews: vi.fn() }));

const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='3'/></svg>`;
const icon: Creation = { id: 'icon', kind: 'icon', name: 'Stern', svg, cards: [], mine: true };
const file = (id: string, kind: 'picture' | 'sound', name: string, ending: string, more: Partial<Creation> = {}): Creation => ({ id, kind, name, file: { file: `${name}.${ending}`, size: 2_400, sha256: 'a'.repeat(64) }, here: true, cards: [], mine: true, ...more });

/** As far as the page can tell, this is how the browser plays something. */
class Player extends EventTarget {
  static all: Player[] = [];
  static broken = false;
  paused = true; currentTime = 0; duration = Number.NaN;
  constructor(readonly src: string) { super(); Player.all.push(this); }
  async play() { if (Player.broken) throw new Error('codec'); if (this.currentTime === this.duration) this.currentTime = 0; this.paused = false; }
  pause() { if (this.paused) return; this.paused = true; void Promise.resolve().then(() => this.dispatchEvent(new Event('pause'))); }
  lasts(seconds: number) { this.duration = seconds; this.dispatchEvent(new Event('durationchange')); }
  ends() { this.currentTime = this.duration; this.paused = true; this.dispatchEvent(new Event('pause')); this.dispatchEvent(new Event('ended')); }
}

let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, frames: FrameRequestCallback[], content: ((id: string) => Promise<{ bytes: Uint8Array; type: string } | null>);
const creationContent = vi.fn(({ creationId }: { creationId: string }) => content(creationId));
beforeEach(() => {
  view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] };
  Player.all = []; Player.broken = false; frames = [];
  content = async () => ({ bytes: new Uint8Array([1]), type: 'audio/ogg' });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { creations: async () => structuredClone(view), creationContent, agents: async () => [], conversationAgent: async () => ({ settings: { agentId: null }, overrideId: null, workflowId: null }) });
  vi.stubGlobal('Audio', Player);
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => frames.push(next));
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames[frame - 1] = () => {}; });
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++made}`); URL.revokeObjectURL = vi.fn();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); delete document.documentElement.dataset.theme; vi.unstubAllGlobals(); vi.clearAllMocks(); });

const dialog = () => node.querySelector('dialog')!, field = () => dialog().querySelector<HTMLElement>('.creation-field')!;
const button = (name: string, from: ParentNode = dialog()) => [...from.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string, from?: ParentNode) => act(async () => { button(name, from).click(); });
const open = async (items: Creation[], name = items[0]!.name) => {
  view = { ...view, collection: items };
  await act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} cards={[]} />); });
  await press(name, node);
};
const grounds = () => [...dialog().querySelectorAll<HTMLInputElement>('.creation-grounds input')];
const slider = () => dialog().querySelector<HTMLInputElement>('.creation-timeline input')!, time = () => dialog().querySelector('.creation-timeline span')?.textContent;
const frame = () => act(async () => { for (const next of frames.splice(0)) next(0); });

it('shows an icon closer and on the ground it will lie on', async () => {
  document.documentElement.dataset.theme = 'dark';
  await open([icon]);
  expect(grounds().map(item => [item.getAttribute('aria-label'), item.checked])).toEqual([['Heller Grund', false], ['Dunkler Grund', true], ['Karierter Grund', false]]);
  expect([field().dataset.ground, field().hasAttribute('tabindex'), dialog().querySelector('output')!.textContent, button('Verkleinern').disabled]).toEqual(['dark', false, '1×', true]);
  await act(async () => { grounds()[2]!.click(); });
  for (const closer of ['2×', '4×', '8×']) {
    await press('Vergrößern');
    expect(dialog().querySelector('output')!.textContent).toBe(closer);
  }
  // The keyboard can move around in what is larger than its field.
  expect([field().dataset.ground, field().tabIndex, field().getAttribute('aria-label'), field().querySelector<HTMLElement>('.creation-closer')!.style.getPropertyValue('--closer'), button('Vergrößern').disabled]).toEqual(['none', 0, '„Stern“ vergrößert', '8', true]);
  expect(field().querySelector('img')!.getAttribute('src')).toContain('data:image/svg+xml');
  expect(creationContent).not.toHaveBeenCalled();
});

it('takes the whole picture only for a closer look, and says nothing about the ground of a photo', async () => {
  content = async () => ({ bytes: new Uint8Array([1]), type: 'image/jpeg' });
  await open([file('photo', 'picture', 'Bahnhof', 'jpg')]);
  expect([grounds().length, field().querySelector('img')!.getAttribute('src'), creationContent.mock.calls.length]).toEqual([0, 'blob:1', 1]);
  await press('Vergrößern');
  expect([field().querySelector('img')!.getAttribute('src'), field().querySelector('img')!.alt, creationContent.mock.calls.length]).toEqual(['blob:2', 'Bahnhof', 2]);
  await press('Vergrößern');
  expect(creationContent).toHaveBeenCalledTimes(2);
  await press('Verkleinern'); await press('Verkleinern');
  expect(field().querySelector('img')!.getAttribute('src')).toBe('blob:1');
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:2');
});

it('keeps the small picture when the whole one does not come', async () => {
  content = async () => ({ bytes: new Uint8Array([1]), type: 'image/png' });
  await open([file('plan', 'picture', 'Plan', 'png')]);
  content = async () => { throw new Error('weg'); };
  await press('Vergrößern');
  expect([field().querySelector('img')!.getAttribute('src')?.startsWith('blob:'), dialog().querySelector('output')!.textContent, grounds().length]).toEqual([true, '2×', 3]);
});

it('plays a sound, waits in the middle, and goes to any place in it', async () => {
  await open([file('bell', 'sound', 'Glocke', 'ogg')]);
  const [sound] = Player.all;
  expect([slider().disabled, time()]).toEqual([true, undefined]);
  await act(async () => { sound!.lasts(4); });
  expect([slider().disabled, slider().max, time()]).toEqual([false, '4', '0,0 s / 4,0 s']);
  await press('„Glocke“ anhören');
  sound!.currentTime = 1.26;
  await frame();
  expect([time(), slider().getAttribute('aria-valuetext')]).toEqual(['1,3 s / 4,0 s', '1,3 s']);
  await press('„Glocke“ anhalten');
  expect([sound!.paused, sound!.currentTime, button('„Glocke“ anhören') !== undefined]).toEqual([true, 1.26, true]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider(), '3');
    slider().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect([sound!.currentTime, time(), sound!.paused]).toEqual([3, '3,0 s / 4,0 s', true]);
  await press('„Glocke“ anhören');
  expect([sound!.paused, sound!.currentTime]).toEqual([false, 3]);
  await act(async () => { sound!.ends(); });
  expect([time(), button('„Glocke“ anhören') !== undefined, creationContent.mock.calls.length]).toEqual(['4,0 s / 4,0 s', true, 1]);
  await act(async () => { sound!.lasts(75); });
  expect(time()).toBe('0:04 / 1:15');
});

it('plays one sound at a time, and none after the window is closed', async () => {
  await open([file('bell', 'sound', 'Glocke', 'ogg'), file('horn', 'sound', 'Hupe', 'ogg')]);
  await press('„Glocke“ anhören');
  // The keyboard has a key for that as well.
  await act(async () => { Player.all[0]!.pause(); });
  expect(button('„Glocke“ anhören')).toBeDefined();
  await press('„Glocke“ anhören');
  const list = node.querySelector('.creation-collection')!;
  await press('„Hupe“ anhören', list);
  expect([Player.all.map(({ paused }) => paused), button('„Glocke“ anhören') !== undefined]).toEqual([[true, false], true]);
  await press('„Glocke“ anhören');
  expect(Player.all.map(({ paused }) => paused)).toEqual([false, true]);
  await press('Schließen');
  expect([Player.all[0]!.paused, node.querySelector('dialog'), button('„Glocke“ anhören', list) !== undefined]).toEqual([true, null, true]);
});

it('says why a sound stays silent', async () => {
  Player.broken = true;
  await open([file('bell', 'sound', 'Glocke', 'ogg')]);
  await press('„Glocke“ anhören');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Dieser Sound lässt sich hier nicht abspielen.');
  expect(button('„Glocke“ anhören')).toBeDefined();
  // It lay here a moment ago.
  content = async () => null;
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await open([file('bell', 'sound', 'Glocke', 'ogg')]);
  await press('„Glocke“ anhören');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Die Datei liegt auf einem anderen Computer.');
  // Nothing to turn or to play where only the name is known.
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await open([file('bell', 'sound', 'Glocke', 'ogg', { here: undefined })]);
  expect([dialog().querySelector('.creation-look'), dialog().querySelector('.creation-field .creation-sign') !== null]).toEqual([null, true]);
});
