import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowPlace, type PlacedWindow } from '../../src/main/window-place';

const usual = { width: 1500, height: 930 };
const laptop = { x: 0, y: 0, width: 1920, height: 1040 }, second = { x: 1920, y: 0, width: 2560, height: 1400 };
class Screen extends EventEmitter {
  constructor(public areas = [laptop, second]) { super(); }
  getAllDisplays = () => this.areas.map(workArea => ({ workArea }));
  getPrimaryDisplay = () => ({ workArea: this.areas[0]! });
}
class Window extends EventEmitter {
  bounds = { x: 100, y: 80, width: 1500, height: 930 }; maximized = false; gone = false;
  getNormalBounds = () => this.bounds; isMaximized = () => this.maximized; isDestroyed = () => this.gone;
  maximize = vi.fn(() => { this.maximized = true; });
  setBounds = vi.fn((bounds: typeof this.bounds) => { this.bounds = bounds; });
}
let folder: string, screen: Screen, window: Window;
const place = (name = 'main') => new WindowPlace(folder, name, screen);
const follow = (target = place()) => target.follow(window as unknown as PlacedWindow);
const saved = () => JSON.parse(readFileSync(join(folder, 'window-places.json'), 'utf8'));
const save = (value: object, name = 'main') => writeFileSync(join(folder, 'window-places.json'), JSON.stringify({ [name]: value }));

beforeEach(() => { vi.useFakeTimers(); folder = mkdtempSync(join(tmpdir(), 'window-place-')); screen = new Screen(); window = new Window(); });
afterEach(() => { vi.useRealTimers(); rmSync(folder, { recursive: true, force: true }); });

describe('place of a window on this device', () => {
  it('starts as before when nothing is known', () => {
    expect(place().options(usual)).toEqual(usual);
    follow();
    expect(window.maximize).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toEqual([]);
  });

  it('comes back where it was, also on the second screen', () => {
    follow();
    window.bounds = { x: 2100, y: 60, width: 1700, height: 1200 };
    window.emit('move'); window.emit('resize');
    vi.advanceTimersByTime(1000);
    expect(place().options(usual)).toEqual({ x: 2100, y: 60, width: 1700, height: 1200 });
    expect(readdirSync(folder)).toEqual(['window-places.json']);
  });

  it('stores the last change even if the app closes right after it', () => {
    follow();
    window.bounds = { x: 40, y: 40, width: 900, height: 700 };
    window.emit('resize'); window.emit('close');
    expect(saved().main).toMatchObject({ width: 900, height: 700 });
  });

  it('does not grow with every start on a scaled display', () => {
    const chosen = { x: 27, y: 20, width: 867, height: 651 };
    save({ ...chosen, maximized: false });
    // Electron opens a window a little larger than asked there and reports the larger size.
    const start = () => {
      const target = place(), asked = target.options(usual);
      window = new Window(); window.bounds = { ...chosen, ...asked, width: asked.width + 3, height: asked.height + 1 };
      follow(target);
      return asked;
    };
    for (let count = 0; count < 3; count++) { expect(start()).toEqual(chosen); window.emit('close'); }
    // Moving can round the unchanged size the other way.
    start(); window.bounds = { x: 60, y: 41, width: 869, height: 653 }; window.emit('move'); window.emit('close');
    expect(start()).toEqual({ x: 60, y: 41, width: 867, height: 651 });
    window.bounds = { x: 60, y: 41, width: 940, height: 652 }; window.emit('resize'); window.emit('close');
    expect(start()).toEqual({ x: 60, y: 41, width: 940, height: 651 });
  });

  it('remembers a maximized window together with its normal size', () => {
    follow();
    window.maximized = true; window.emit('resize'); window.emit('close');
    expect(place().options(usual)).toEqual({ x: 100, y: 80, width: 1500, height: 930 });
    window = new Window(); follow();
    expect(window.maximize).toHaveBeenCalledOnce();
  });

  it.each([
    ['the second screen is gone', { x: 2500, y: 100, width: 1500, height: 930 }],
    ['only a sliver would be visible', { x: 1880, y: 100, width: 1500, height: 930 }],
    ['the title bar would be above the screen', { x: 100, y: -400, width: 1500, height: 930 }],
    ['the title bar would be below the screen', { x: 100, y: 1030, width: 1500, height: 930 }],
  ])('returns to the middle of a visible screen when %s', (_, bounds) => {
    screen.areas = [laptop];
    save({ ...bounds, maximized: false });
    expect(place().options(usual)).toEqual({ x: 210, y: 55, width: 1500, height: 930 });
  });

  it('never opens larger than the screen it is on', () => {
    screen.areas = [{ x: 0, y: 0, width: 1280, height: 680 }];
    save({ x: 20, y: 10, width: 2400, height: 1300, maximized: false });
    expect(place().options(usual)).toEqual({ x: 0, y: 0, width: 1280, height: 680 });
  });

  it('comes back while it is open when its screen is unplugged', () => {
    follow();
    window.bounds = { x: 2500, y: 100, width: 1500, height: 930 };
    screen.emit('display-metrics-changed');
    expect(window.setBounds).not.toHaveBeenCalled();
    screen.areas = [laptop]; screen.emit('display-removed');
    expect(window.setBounds).toHaveBeenCalledWith({ x: 210, y: 55, width: 1500, height: 930 });
    window.gone = true; window.emit('closed'); screen.areas = []; screen.emit('display-removed');
    expect(window.setBounds).toHaveBeenCalledOnce();
    expect(screen.listenerCount('display-removed')).toBe(0);
  });

  it.each(['', '{', 'null', '[]', '{"main":null}', '{"main":{"x":"1","y":2,"width":3,"height":4}}', '{"main":{"x":1,"y":2,"width":-5,"height":0}}'])(
    'ignores a damaged file: %s', text => {
      writeFileSync(join(folder, 'window-places.json'), text);
      expect(place().options(usual)).toEqual(usual);
      follow(); window.emit('close');
      expect(saved().main).toMatchObject({ width: 1500 });
    });

  it('keeps several windows apart', () => {
    window.bounds = { x: 20, y: 20, width: 1300, height: 800 };
    follow(); window.emit('close');
    window = new Window(); window.bounds = { x: 10, y: 10, width: 700, height: 600 };
    follow(place('preview')); window.emit('close');
    expect(place().options(usual).width).toBe(1300);
    expect(place('preview').options(usual).width).toBe(700);
  });

  it('never keeps the app from closing when the folder is not writable', () => {
    follow(new WindowPlace(join(folder, 'missing'), 'main', screen));
    expect(() => window.emit('close')).not.toThrow();
  });
});
