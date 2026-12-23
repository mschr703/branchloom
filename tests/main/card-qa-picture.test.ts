import { describe, expect, it, vi } from 'vitest';
import { captureBounded, MAX_SCREENSHOT_BYTES } from '../../src/main/card-qa';

/** A window whose picture weighs so many bytes for each pixel. */
function contents(width: number, height: number, weight: number) {
  const picture = (w: number, h: number): unknown => ({ getSize: () => ({ width: w, height: h }), toPNG: () => Buffer.alloc(Math.ceil(w * h * weight)),
    resize: (to: { width: number; height: number }) => picture(to.width, to.height) });
  return { capturePage: vi.fn(async () => picture(width, height)) } as unknown as Electron.WebContents;
}
const bytes = (width: number, height: number) => width * height / 10;

describe('the picture of a page call', () => {
  it('keeps the size of the window, so a reviewer can read it', async () => {
    expect(await captureBounded(contents(390, 844, 0.1), { width: 390, height: 844 })).toHaveLength(bytes(390, 844));
    expect(await captureBounded(contents(2560, 1600, 0.1), { width: 1280, height: 800 })).toHaveLength(bytes(1280, 800));
  });
  it('makes a heavy picture smaller before it gives up', async () => {
    const heavy = 1.2;
    expect(1280 * 800 * heavy).toBeGreaterThan(MAX_SCREENSHOT_BYTES);
    expect(await captureBounded(contents(1280, 800, heavy), { width: 1280, height: 800 })).toHaveLength(960 * 600 * heavy);
    await expect(captureBounded(contents(1280, 800, 3), { width: 1280, height: 800 })).rejects.toThrow('size');
  });
  it('stays small where nobody asked for more', async () => {
    expect(await captureBounded(contents(1280, 800, 0.1))).toHaveLength(bytes(960, 600));
  });
});
