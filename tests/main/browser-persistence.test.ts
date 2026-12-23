import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserSessionPersistence, MAX_BROWSER_TABS } from '../../src/main/browser-persistence';

const directories: string[] = [];
function directory(): string {
  const path = mkdtempSync(join(tmpdir(), 'studio-browser-test-'));
  directories.push(path);
  return path;
}
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
const spaces = (key: string, urls: Array<string | null>, activeIndex: number) => ({ assignedTo: null, spaces: new Map([[key, { urls, activeIndex }]]) });

describe('BrowserSessionPersistence', () => {
  it('saves web URLs and blank tabs per owner only in a fixed versioned userData file', () => {
    const path = directory();
    const store = new BrowserSessionPersistence(path);
    const saved = { assignedTo: 'project:b', spaces: new Map([
      ['project:a', { urls: ['https://example.test/path', null, 'http://localhost:3000/'], activeIndex: 2 }],
      ['team:w:p:ada', { urls: ['https://team.test/'], activeIndex: 0 }]]) };
    store.save(saved);
    expect(store.load()).toEqual(saved);
    expect(JSON.parse(readFileSync(join(path, 'browser-spaces.json'), 'utf8'))).toMatchObject({ version: 2, assignedTo: 'project:b' });
  });

  it('rejects unsafe URLs, invalid active indices and unknown owners before writing', () => {
    const store = new BrowserSessionPersistence(directory());
    expect(() => store.save(spaces('none', ['file:///C:/private.txt'], 0))).toThrow('Ungültiger Browser-Snapshot');
    expect(() => store.save(spaces('none', ['javascript:alert(1)'], 0))).toThrow('Ungültiger Browser-Snapshot');
    expect(() => store.save(spaces('else', ['https://example.test/'], 0))).toThrow('Ungültiger Browser-Snapshot');
    expect(() => store.save(spaces('none', [null], -1))).toThrow('Ungültiger aktiver');
    expect(() => store.save(spaces('none', Array(MAX_BROWSER_TABS + 1).fill(null), 0))).toThrow('Ungültiger Browser-Snapshot');
  });

  it('reads the one list from before the separation as belonging to no project and leaves it alone', () => {
    const path = directory(), store = new BrowserSessionPersistence(path), old = join(path, 'browser-session.json');
    const text = JSON.stringify({ version: 1, urls: ['https://one.test/', null], activeIndex: 1 });
    writeFileSync(old, text);
    expect(store.load()).toEqual(spaces('none', ['https://one.test/', null], 1));
    store.save(spaces('project:a', ['https://a.test/'], 0));
    expect(store.load()).toEqual(spaces('project:a', ['https://a.test/'], 0));
    expect(readFileSync(old, 'utf8')).toBe(text);
    expect(store.hasEarlier).toBe(true);
    store.forgetEarlier();
    expect(existsSync(old)).toBe(false);
  });

  it('filters tampered data and never restores file URLs', () => {
    const path = directory(), store = new BrowserSessionPersistence(path), empty = { assignedTo: null, spaces: new Map() };
    const write = (value: unknown) => writeFileSync(join(path, 'browser-spaces.json'), typeof value === 'string' ? value : JSON.stringify(value));
    write({ version: 2, assignedTo: null, spaces: { 'project:a': { urls: ['file:///C:/private.txt', 'https://safe.test/', null], activeIndex: 1 }, '../b': { urls: ['https://safe.test/'], activeIndex: 0 }, 'project:c': { urls: 'x' } } });
    expect(store.load()).toEqual(spaces('project:a', ['https://safe.test/', null], 0));
    write({ version: 2, assignedTo: 'none', spaces: {} }); expect(store.load()).toEqual(empty);
    write('{broken'); expect(store.load()).toEqual(empty);
    write('x'.repeat(5_000_000)); expect(store.load()).toEqual(empty);
  });
});
