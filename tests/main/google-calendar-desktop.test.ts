import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { calendarClientId } from '../../src/main/google-calendar-desktop';
import { removeFolder } from '../../src/main/remove-folder';
import type { StudioAPI } from '../../src/shared/types';

it('requires an explicit desktop client and never lets an environment setting replace packaged metadata', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-calendar-package-'));
  const app = { isPackaged: true, getAppPath: () => root };
  const id = 'example.apps.googleusercontent.com';
  const dev = 'test.apps.googleusercontent.com';
  const configure = (value: unknown) =>
    writeFileSync(join(root, 'package.json'), JSON.stringify({ branchloomGoogleCalendarClientId: value }));
  try {
    expect(calendarClientId(app, dev)).toBe('');
    configure('invalid');
    expect(calendarClientId(app, dev)).toBe('');
    configure(id);
    expect(calendarClientId(app, dev)).toBe(id);
    expect(calendarClientId({ ...app, isPackaged: false }, dev)).toBe(dev);
    expect(calendarClientId({ ...app, isPackaged: false }, '')).toBe('');
  } finally { removeFolder(root); }
});

it('passes only explicit calendar actions through the desktop bridge', async () => {
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn() });
  const exposeInMainWorld = vi.fn<(name: string, api: StudioAPI) => void>();
  vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer }));
  try {
    await import('../../src/main/preload');
    const [, api] = exposeInMainWorld.mock.calls[0]!;
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
    const input = { action: 'close' as const, workspaceId: 'ws', projectId: 'board', expectedMemberId: 'viewer', sessionId: 'window' };
    await api.googleCalendarAvailable();
    await api.googleCalendar(input);
    expect(ipcRenderer.invoke.mock.calls).toEqual([['studio:googleCalendarAvailable'], ['studio:googleCalendar', input]]);
  } finally { vi.doUnmock('electron'); }
});
