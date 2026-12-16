import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { isTeamJoinLaunch, officialTeamOrigin, teamServiceOrigin } from '../../src/main/team-entry';
import { cloudAccountOrigin, profileForDistribution } from '../../src/main/cloud-account-origin';
import type { StudioAPI } from '../../src/shared/types';

it('keeps the normal desktop profile and selects a fixed service independently of the invitation', () => {
  expect(cloudAccountOrigin(officialTeamOrigin)).toBe('https://team.gitbranchloom.com');
  expect(teamServiceOrigin(null, false)).toBe(officialTeamOrigin);
  expect(teamServiceOrigin(null, true)).toBeNull();
  const dedicated = 'https://other.example.test';
  expect(teamServiceOrigin(dedicated, false)).toBe(dedicated);
  expect(profileForDistribution('root', true, null)).toBe(profileForDistribution('root', false, null));
  expect(profileForDistribution('root', true, dedicated)).not.toBe(profileForDistribution('root', true, null));
});

it('accepts only a request to open the form, with no supplied server, code or credentials', () => {
  expect(isTeamJoinLaunch(['app', 'branchloom://join'])).toBe(true);
  expect(isTeamJoinLaunch(['app', '--', 'branchloom://join/'])).toBe(true);
  for (const bad of ['branchloom://join?code=0000', 'branchloom://join#token', 'branchloom://join@elsewhere',
    'https://join', 'branchloom://join/path', 'branchloom://join:42', 'branchloom://join\n']) {
    expect(isTeamJoinLaunch(['app', bad])).toBe(false);
  }
  expect(isTeamJoinLaunch(['app', 'branchloom://join', 'branchloom://other'])).toBe(false);
});

it('delivers a cold launch once through preload and keeps the latest invitation listener active', async () => {
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn() });
  const exposeInMainWorld = vi.fn<(name: string, api: StudioAPI) => void>();
  vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer }));
  try {
    await import('../../src/main/preload');
    const [, api] = exposeInMainWorld.mock.calls[0]!;
    const open = () => ipcRenderer.emit('studio:open-team-invitation', {}, 'ignored');
    open();
    open();
    const first = vi.fn();
    const removeFirst = api.onOpenTeamInvitation(first);
    expect(first).toHaveBeenCalledExactlyOnceWith();

    const second = vi.fn();
    const removeSecond = api.onOpenTeamInvitation(second);
    expect(second).not.toHaveBeenCalled();
    removeFirst();
    open();
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledExactlyOnceWith();

    removeSecond();
    open();
    expect(second).toHaveBeenCalledOnce();
    const next = vi.fn();
    const removeNext = api.onOpenTeamInvitation(next);
    expect(next).toHaveBeenCalledExactlyOnceWith();
    removeNext();
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
  } finally { vi.doUnmock('electron'); }
});
