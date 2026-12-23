import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { GraphicsAcceleration } from '../../src/main/graphics-acceleration';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
const folder = () => { const path = mkdtempSync(join(tmpdir(), 'branchloom-graphics-')); folders.push(path); return path; };
const start = (directory: string) => { const disable = vi.fn(); return { disable, settings: new GraphicsAcceleration(directory, disable) }; };

it('leaves acceleration on until someone turns it off, and applies that only with the next start', () => {
  const directory = folder();
  const first = start(directory);
  expect(first.disable).not.toHaveBeenCalled();
  expect(first.settings.change()).toEqual({ enabled: true, active: true });
  expect(readdirSync(directory)).toEqual([]);
  expect(first.settings.change(false)).toEqual({ enabled: false, active: true });
  expect(first.disable).not.toHaveBeenCalled();
  const second = start(directory);
  expect(second.disable).toHaveBeenCalledOnce();
  expect(second.settings.change()).toEqual({ enabled: false, active: false });
  expect(second.settings.change(true)).toEqual({ enabled: true, active: false });
  expect(start(directory).disable).not.toHaveBeenCalled();
  expect(readdirSync(directory)).toHaveLength(1);
});

it('starts normally with a damaged file and refuses anything but on and off', () => {
  const directory = folder();
  start(directory).settings.change(false);
  const [name] = readdirSync(directory);
  for (const text of ['', '{', 'null', '[]', '{"hardwareAcceleration":"no"}']) {
    writeFileSync(join(directory, name!), text);
    const { disable, settings } = start(directory);
    expect(disable).not.toHaveBeenCalled();
    expect(settings.change()).toEqual({ enabled: true, active: true });
  }
  const { settings } = start(directory);
  for (const value of ['false', 0, null, {}]) expect(() => settings.change(value as never)).toThrow();
});

it('keeps the previous choice when it cannot be saved', () => {
  const directory = folder();
  const { settings } = start(directory);
  rmSync(directory, { recursive: true });
  expect(() => settings.change(false)).toThrow();
  expect(settings.change()).toEqual({ enabled: true, active: true });
});
