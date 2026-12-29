import { beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ open: 0 }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    session: { fromPartition: () => Object.assign(new EventEmitter(), {
      setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined,
      webRequest: { onBeforeRequest: () => undefined }, clearStorageData: async () => undefined,
    }) },
    BrowserWindow: class {
      gone = false;
      webContents = Object.assign(new EventEmitter(), {
        url: '', setAudioMuted: () => undefined, setWindowOpenHandler: () => undefined, isCrashed: () => false,
        async loadURL(url: string) { this.url = url; }, getURL() { return this.url; },
        executeJavaScriptInIsolatedWorld: async () => ({ title: 'Synthetic page', text: '', truncated: false, elements: [] }),
      });
      constructor() { fake.open++; }
      isDestroyed() { return this.gone; }
      destroy() { if (!this.gone) { this.gone = true; fake.open--; } }
    },
  };
});

import { AgentBrowserLive } from '../../src/main/agent-browser-live';
import { NO_BROWSER_RIGHTS } from '../../src/shared/agent-browser';
import { MAX_PROJECT_CAPACITY } from '../../src/shared/parallel-runs';

const origin = 'http://127.0.0.1:5173';
let browser: AgentBrowserLive;
const open = (sessionId: string) => browser.run({ sessionId, origin, rights: NO_BROWSER_RIGHTS, foreign: () => false },
  { action: 'open', path: '/' }, () => true);
beforeEach(() => { fake.open = 0; browser = new AgentBrowserLive(); });

it('gives every agent that may run in a project a page of its own and refuses only the next one', async () => {
  for (let index = 0; index < MAX_PROJECT_CAPACITY; index++)
    expect((await open(`run-${index}`)).page).toMatchObject({ url: `${origin}/`, title: 'Synthetic page' });
  expect(fake.open).toBe(MAX_PROJECT_CAPACITY);
  await expect(open('one-more')).rejects.toThrow('Too many agent pages are open right now.');
  expect(fake.open).toBe(MAX_PROJECT_CAPACITY);
  browser.close();
  expect(fake.open).toBe(0);
});

it('replaces the page of the same run and frees a place when a run ends', async () => {
  for (let index = 0; index < MAX_PROJECT_CAPACITY; index++) await open(`run-${index}`);
  await open('run-0');
  expect(fake.open).toBe(MAX_PROJECT_CAPACITY);
  browser.close('run-0');
  await expect(open('one-more')).resolves.toMatchObject({ page: { title: 'Synthetic page' } });
  expect(fake.open).toBe(MAX_PROJECT_CAPACITY);
  browser.close();
  expect(fake.open).toBe(0);
});
