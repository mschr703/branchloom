import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Bounds { x: number; y: number; width: number; height: number }
interface Displays {
  getAllDisplays(): { workArea: Bounds }[];
  getPrimaryDisplay(): { workArea: Bounds };
  on(event: 'display-removed' | 'display-metrics-changed', listener: () => void): unknown;
  removeListener(event: 'display-removed' | 'display-metrics-changed', listener: () => void): unknown;
}
/** The part of an Electron window that is needed here. */
export interface PlacedWindow {
  getNormalBounds(): Bounds; isMaximized(): boolean; isDestroyed(): boolean; maximize(): void; setBounds(bounds: Bounds): void;
  on(event: 'move' | 'resize' | 'close' | 'closed', listener: () => void): unknown;
}

/** People grab a window by its title bar, so this much of it has to be on a screen. */
const GRIP = { width: 120, height: 32 };

function reachable({ x, y, width, height }: Bounds, screen: Displays): Bounds {
  const home = screen.getAllDisplays().map(display => display.workArea).find(area =>
    Math.min(x + width, area.x + area.width) - Math.max(x, area.x) >= GRIP.width && y >= area.y - 8 && y <= area.y + area.height - GRIP.height);
  const area = home ?? screen.getPrimaryDisplay().workArea;
  const size = { width: Math.min(width, area.width), height: Math.min(height, area.height) };
  if (home && size.width === width && size.height === height) return { x, y, ...size };
  return { x: area.x + Math.round((area.width - size.width) / 2), y: area.y + Math.round((area.height - size.height) / 2), ...size };
}

/** Remembers size and position of one kind of window on this device and keeps it on a visible screen. */
export class WindowPlace {
  private readonly file: string;
  private asked?: { width: number; height: number };

  constructor(directory: string, private readonly name: string, private readonly screen: Displays) {
    this.file = join(directory, 'window-places.json');
  }

  private all(): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch { return {}; }
  }

  private saved(): Bounds & { maximized: boolean } | null {
    const { x, y, width, height, maximized } = (this.all()[this.name] ?? {}) as Record<string, unknown>;
    if (![x, y, width, height].every(Number.isInteger) || (width as number) < 1 || (height as number) < 1) return null;
    return { x: x as number, y: y as number, width: width as number, height: height as number, maximized: maximized === true };
  }

  /** Spread into the options of a new window. Without a known place the usual size applies as it is. */
  options(usual: { width: number; height: number }): { width: number; height: number; x?: number; y?: number } {
    const saved = this.saved();
    return this.asked = saved ? reachable({ x: saved.x, y: saved.y, width: saved.width, height: saved.height }, this.screen) : usual;
  }

  follow(window: PlacedWindow): void {
    const { asked } = this, opened = { ...window.getNormalBounds() };
    if (this.saved()?.maximized) window.maximize();
    let wait: NodeJS.Timeout | undefined;
    const store = () => {
      clearTimeout(wait);
      if (window.isDestroyed()) return;
      const now = { ...window.getNormalBounds() };
      // On a scaled display a window opens a few pixels larger than asked and reports that size, and moving it can round
      // by one more. Saving this would let the window grow with every start, so an unchanged size stays as asked.
      if (asked) for (const side of ['width', 'height'] as const) if (Math.abs(now[side] - opened[side]) <= 1) now[side] = asked[side];
      this.store({ ...now, maximized: window.isMaximized() });
    };
    const later = () => { clearTimeout(wait); wait = setTimeout(store, 500); };
    const rescue = () => {
      if (window.isDestroyed()) return;
      const now = window.getNormalBounds(), next = reachable(now, this.screen);
      if ((['x', 'y', 'width', 'height'] as const).some(side => now[side] !== next[side])) window.setBounds(next);
    };
    window.on('move', later); window.on('resize', later); window.on('close', store);
    this.screen.on('display-removed', rescue); this.screen.on('display-metrics-changed', rescue);
    window.on('closed', () => {
      clearTimeout(wait);
      this.screen.removeListener('display-removed', rescue); this.screen.removeListener('display-metrics-changed', rescue);
    });
  }

  private store(place: Bounds & { maximized: boolean }): void {
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ ...this.all(), [this.name]: place }), { flag: 'wx' });
      renameSync(temporary, this.file);
    } catch { /* The window just opens at its usual place next time. */ }
    finally { try { rmSync(temporary, { force: true }); } catch { /* Nothing was written. */ } }
  }
}
