// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedbackBar, FeedbackWindowAPI } from '../../src/shared/feedback-round';
import type { QuestionLook } from '../../src/shared/question';

const ears = vi.hoisted(() => ({ listen: vi.fn(), level: vi.fn(() => 0) }));
vi.mock('../../src/renderer/feedback-ears', () => ({ FeedbackEars: class { listen = ears.listen; level = ears.level; } }));
import { Bar, Draw, Small } from '../../src/renderer/feedback-window';
import { drawMarks, isMark } from '../../src/renderer/feedback-drawing';

const api = { photo: vi.fn(), pause: vi.fn(), resume: vi.fn(), finish: vi.fn(), move: vi.fn(), hold: vi.fn(), draw: vi.fn(), drawn: vi.fn(), picture: vi.fn(), microphone: vi.fn(), piece: vi.fn() };
const given = api as unknown as FeedbackWindowAPI;
const bar = (changes: Partial<FeedbackBar> = {}): FeedbackBar => ({ state: 'recording', spokenMs: 64_000, since: null, pictures: 0, photoKeys: ['F4'], microphone: '', language: 'de', look: {} as QuestionLook, ...changes });
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const show = (content: ReactNode) => act(async () => root.render(content));
const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === label)!;
const click = (label: string) => act(async () => button(label).click());
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  api.picture.mockResolvedValue(new Uint8Array([1])); api.drawn.mockResolvedValue(undefined);
  Object.assign(URL, { createObjectURL: () => 'blob:picture', revokeObjectURL: () => undefined });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });

describe('the bar over the game', () => {
  it('listens while the round runs and stops with it', async () => {
    await show(<Bar bar={bar()} api={given} />);
    expect(ears.listen).toHaveBeenLastCalledWith(true);
    expect(host.textContent).toContain('1:04');
    await show(<Bar bar={bar({ state: 'paused' })} api={given} />);
    expect(ears.listen).toHaveBeenLastCalledWith(false);
    expect(host.textContent).toContain('Angehalten');
  });

  it('moves its dots only with sound that comes in', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => frames.push(next)); vi.stubGlobal('cancelAnimationFrame', () => undefined);
    await show(<Bar bar={bar()} api={given} />);
    const levels = () => [...host.querySelectorAll<HTMLElement>('.dots i')].map(dot => Number(dot.style.getPropertyValue('--level')));
    const run = (count: number) => { for (let index = 0; index < count; index++) frames.shift()!(0); };
    run(20); expect(levels()).toEqual([0, 0, 0, 0, 0]);
    ears.level.mockReturnValue(0.8); run(20);
    expect(levels().every(level => level > 0.4)).toBe(true); expect(Math.max(...levels())).toBe(levels()[2]);
    ears.level.mockReturnValue(0);
    await show(<Bar bar={bar({ state: 'paused' })} api={given} />);
    expect(levels()).toEqual([0, 0, 0, 0, 0]);
  });

  it('offers the picture with its key, the break and the end', async () => {
    await show(<Bar bar={bar({ pictures: 2 })} api={given} />);
    expect(host.textContent).toContain('2 Bilder');
    await click('Bild aufnehmen (F4)'); await click('Anhalten'); await click('Fertig');
    for (const name of ['photo', 'pause', 'finish'] as const) expect(api[name]).toHaveBeenCalledOnce();
    await show(<Bar bar={bar({ state: 'paused' })} api={given} />);
    await click('Weiter aufnehmen'); expect(api.resume).toHaveBeenCalledOnce();
  });

  it('names no key that another program holds', async () => {
    await show(<Bar bar={bar({ photoKeys: [] })} api={given} />);
    expect(button('Bild aufnehmen')).toBeTruthy(); expect(host.querySelector('kbd')).toBeNull();
  });

  it('says what is wrong in place of the time', async () => {
    for (const [language, words] of [['de', 'Schreibt nicht mit'], ['en', 'Not getting the words'], ['fr', 'Paroles non notées'], ['zh-CN', '文字没有记下'], ['ru', 'Слова не распознаны']]) {
      await show(<Bar bar={bar({ problem: 'unwritten', language })} api={given} />);
      expect(host.querySelector('.time')!.textContent).toBe(words); expect(host.querySelector('.time')!.getAttribute('role')).toBe('status');
    }
    await show(<Bar bar={bar({ state: 'paused', problem: 'denied', language: 'fr' })} api={given} />);
    expect(host.querySelector('[role=status]')!.textContent).toBe('Micro bloqué');
    expect(button('Reprendre l’enregistrement').disabled).toBe(false);
  });

  it('takes nothing more while the last words are written', async () => {
    await show(<Bar bar={bar({ state: 'finishing' })} api={given} />);
    expect([...host.querySelectorAll('button')].every(item => item.disabled)).toBe(true);
    expect(host.textContent).toContain('Letzte Worte');
  });

  it('moves with the pointer, but not from one of its buttons', async () => {
    await show(<Bar bar={bar()} api={given} />);
    const box = host.querySelector<HTMLElement>('.bar')!;
    box.setPointerCapture = vi.fn();
    const send = (target: Element, type: string, x: number, y: number) => act(async () => { target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, screenX: x, screenY: y }), { pointerId: 1 })); });
    await send(button('Fertig'), 'pointerdown', 10, 10); await send(box, 'pointermove', 50, 50);
    expect(api.move).not.toHaveBeenCalled();
    await send(box, 'pointerdown', 10, 10); await send(box, 'pointermove', 50, 70); await send(box, 'pointerup', 50, 70); await send(box, 'pointermove', 90, 90);
    expect(api.move).toHaveBeenCalledExactlyOnceWith(40, 60);
  });
});

describe('the small picture', () => {
  it('stays under the pointer and opens on a click', async () => {
    await show(<Small shownMs={3_000} language="de" api={given} />);
    expect(host.querySelector('img')!.getAttribute('src')).toBe('blob:picture');
    const small = host.querySelector('button')!;
    await act(async () => { small.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); }); expect(api.hold).toHaveBeenLastCalledWith(true);
    await act(async () => { small.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })); }); expect(api.hold).toHaveBeenLastCalledWith(false);
    await act(async () => small.click()); expect(api.draw).toHaveBeenCalledOnce();
  });

  it('says when there is nothing to show', async () => {
    api.picture.mockRejectedValue(new Error('gone'));
    await show(<Small shownMs={3_000} language="de" api={given} />);
    expect(host.textContent).toBe('Das Bild lässt sich nicht anzeigen.'); expect(host.querySelector('button')!.disabled).toBe(true);
  });
});

describe('drawing on a picture', () => {
  const context = { canvas: { width: 1_000, height: 500 }, drawImage: vi.fn(), beginPath: vi.fn(), ellipse: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), lineWidth: 0, strokeStyle: '' };
  let toBlob: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal('Image', class { onload?: () => void; naturalWidth = 1_000; naturalHeight = 500; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
    toBlob = vi.fn((done: (blob: unknown) => void) => done({ arrayBuffer: async () => new Uint8Array([7, 8]).buffer }));
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', { configurable: true, value: toBlob });
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
  });
  const draw = (points: [number, number][]) => act(async () => {
    const canvas = host.querySelector('canvas')!, send = (type: string, [x, y]: [number, number]) => { const event = new MouseEvent(type, { bubbles: true, button: 0 }); Object.defineProperties(event, { offsetX: { value: x }, offsetY: { value: y }, pointerId: { value: 1 } }); canvas.dispatchEvent(event); };
    send('pointerdown', points[0]!); for (const point of points.slice(1)) send('pointermove', point); send('pointerup', points.at(-1)!);
  });

  it('keeps the whole picture and draws in its own size', async () => {
    await show(<Draw language="de" api={given} />);
    const canvas = host.querySelector('canvas')!;
    expect([canvas.width, canvas.height]).toEqual([1_000, 500]);
    await click('Kreis'); await draw([[10, 10], [60, 40]]);
    // Twice as many pixels in the picture as on the screen.
    expect(context.ellipse).toHaveBeenLastCalledWith(70, 50, 50, 30, 0, 0, 2 * Math.PI);
    await click('Fertig');
    expect(api.drawn).toHaveBeenCalledExactlyOnceWith(new Uint8Array([7, 8]));
  });

  it('hands over what is drawn when the round ends', async () => {
    await show(<Draw language="de" api={given} />);
    await draw([[10, 10], [80, 90]]);
    await show(<Draw language="de" api={given} done />);
    expect(api.drawn).toHaveBeenCalledExactlyOnceWith(new Uint8Array([7, 8]));
  });

  it('saves nothing new when nothing was drawn, taken back or not wanted', async () => {
    await show(<Draw language="de" api={given} />);
    await press('Enter'); expect(api.drawn).toHaveBeenLastCalledWith(null);
    api.drawn.mockClear(); await show(null); await show(<Draw language="de" api={given} />);
    await draw([[10, 10], [80, 90]]); expect(button('Rückgängig').disabled).toBe(false);
    await press('z', { ctrlKey: true }); expect(button('Rückgängig').disabled).toBe(true);
    await draw([[10, 10], [80, 90]]); await press('Escape');
    expect(api.drawn).toHaveBeenCalledExactlyOnceWith(null); expect(toBlob).not.toHaveBeenCalled();
  });

  it('does not take a mere click for a mark', async () => {
    await show(<Draw language="de" api={given} />);
    await draw([[10, 10], [11, 11]]); expect(button('Rückgängig').disabled).toBe(true);
    expect(isMark({ kind: 'pen', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }] }, 1)).toBe(true);
    expect(isMark({ kind: 'pen', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }] }, 2)).toBe(false);
  });

  it('keeps the drawing when it could not be saved', async () => {
    api.drawn.mockRejectedValueOnce(new Error('disk'));
    await show(<Draw language="de" api={given} />);
    await draw([[10, 10], [80, 90]]); await click('Fertig');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Das Bild ließ sich nicht speichern. Versuch es noch einmal.');
    await click('Fertig'); expect(api.drawn).toHaveBeenCalledTimes(2);
  });

  it('gives every line a white edge below the red', () => {
    const colors: string[] = [], widths: number[] = [];
    context.stroke.mockImplementation(() => { colors.push(context.strokeStyle); widths.push(context.lineWidth); });
    drawMarks(context as never, {} as never, [{ kind: 'pen', points: [{ x: 0, y: 0 }, { x: 9, y: 9 }, { x: 20, y: 0 }] }], 2);
    context.stroke.mockReset();
    expect(colors).toEqual(['#ffffff', '#e3342b']); expect(widths[0]).toBeGreaterThan(widths[1]!);
    expect(context.lineTo).toHaveBeenLastCalledWith(20, 0);
  });
});
