// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import type { CloudCoreInfo, CloudDesktopProgress } from '../../src/shared/cloud-account';

const sha = 'a'.repeat(40);
const info: CloudCoreInfo = { coreRevision: sha, apiVersion: 1, windows: { size: 202_800_000, sha256: 'b'.repeat(64) } };

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('__BRANCHLOOM_CORE_REVISION__', sha);
  let onProgress: (progress: CloudDesktopProgress) => void = () => undefined;
  const api = {
    cloudCoreInfo: vi.fn(async (): Promise<CloudCoreInfo | null> => info),
    saveCloudDesktop: vi.fn(async (_input: { requestId: string }): Promise<'saved' | 'cancelled'> => 'saved'),
    cancelCloudDesktop: vi.fn(async (_id: string) => undefined),
    installReleaseUpdate: vi.fn(),
    releaseUpdateState: vi.fn(async () => ({ phase: 'unsupported', currentVersion: '1.0.0' })),
    onCloudDesktopProgress: vi.fn((cb: typeof onProgress) => { onProgress = cb; return () => { onProgress = () => undefined; }; }),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = async (member = 'member') => act(async () => root.render(<ProjectSettingsView initialSection="updates"
    sharedProject={{ workspaceId: 'ws', projectId: 'pr', projectName: 'Hafen', expectedMemberId: member }} />));
  const panel = () => host.querySelector<HTMLElement>('#settings-panel-updates')!;
  const button = (text: string) => [...panel().querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  return { api, render, panel, button, emit: (p: CloudDesktopProgress) => onProgress(p), close: () => act(async () => root.unmount()) };
}

it('compares server and desktop without fetching a package or installing anything on open', async () => {
  const view = setup();
  try {
    await view.render();
    expect(view.api.cloudCoreInfo).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', expectedMemberId: 'member' });
    expect(view.panel().textContent).toContain('Gleicher Kernstand');
    expect(view.button('ZIP speichern')).toBeDefined();
    expect(view.api.saveCloudDesktop).not.toHaveBeenCalled();
    view.api.cloudCoreInfo.mockResolvedValueOnce({ apiVersion: 2, coreRevision: 'b'.repeat(40) });
    await act(async () => view.button('Erneut prüfen').click());
    expect(view.panel().textContent).toContain('Abweichender Kernstand');
    expect(view.panel().textContent).not.toContain('Gleicher Kernstand');
    expect(view.button('ZIP speichern')).toBeUndefined();
    expect(view.api.installReleaseUpdate).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('does not advertise a service on self-hosted workspaces or when a different member takes over', async () => {
  const view = setup();
  try {
    let finish!: (value: CloudCoreInfo) => void;
    view.api.cloudCoreInfo.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(null);
    await view.render();
    await view.render('other');
    await act(async () => finish(info));
    expect(view.panel().querySelector('.release-build-info')!.textContent).not.toContain('Teamserver');
    expect(view.button('ZIP speichern')).toBeUndefined();
  } finally { await view.close(); }
});

it('keeps destination errors with the file chooser and preserves the option to retry', async () => {
  const view = setup();
  try {
    await view.render();
    view.api.saveCloudDesktop.mockRejectedValueOnce(new Error('CLOUD_EXISTS'));
    const button = view.button('ZIP speichern');
    await act(async () => button.click());
    expect(view.panel().querySelector('.team-release-download [role=alert]')?.textContent).toContain('vorhandene Datei');
    expect(view.button('ZIP speichern')).toBeDefined();
    await act(async () => view.button('ZIP speichern').click());
    expect(view.panel().querySelector('[role=alert]')).toBeNull();
    expect(view.panel().textContent).toContain('ZIP geprüft und gespeichert.');
  } finally { await view.close(); }
});

it('shows only received bytes from the active save and cancels that request when leaving', async () => {
  const view = setup();
  try {
    let finish!: (value: 'saved') => void;
    view.api.saveCloudDesktop.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await view.render();
    await act(async () => view.button('ZIP speichern').click());
    const input = view.api.saveCloudDesktop.mock.calls[0]![0];
    expect(input).toEqual({ workspaceId: 'ws', expectedMemberId: 'member', requestId: expect.any(String),
      coreRevision: sha, sha256: info.windows!.sha256 });
    await act(async () => view.emit({ requestId: 'not-this-request', received: 10, size: 100 }));
    expect(view.panel().querySelector('progress')).toBeNull();
    await act(async () => view.emit({ requestId: input.requestId, received: 2000, size: 4000 }));
    expect(view.panel().querySelector('progress')?.value).toBe(2000);
    expect(view.panel().querySelector('.team-release-download')?.textContent).toMatch(/2\s*kB\s*\/\s*4\s*kB/i);
    await act(async () => view.emit({ requestId: input.requestId, received: 4000, size: 4000 }));
    expect(view.panel().textContent).toContain('Datei wird geprüft');
    await view.render('other');
    expect(view.api.cancelCloudDesktop).toHaveBeenCalledExactlyOnceWith(input.requestId);
    await act(async () => finish('saved'));
    expect(view.panel().textContent).not.toContain('gespeichert');
  } finally { await view.close(); }
});

it('keeps failure messages local and requires a fresh check when the package changes', async () => {
  const view = setup();
  try {
    await view.render();
    view.api.saveCloudDesktop.mockRejectedValueOnce(Error('CLOUD_CHANGED private test data'));
    await act(async () => view.button('ZIP speichern').click());
    expect(view.panel().querySelector('[role=alert]')?.textContent).toContain('Paket hat sich geändert');
    expect(view.panel().textContent).not.toContain('private test data');
    expect(view.button('ZIP speichern')).toBeUndefined();
    await act(async () => view.button('Erneut prüfen').click());
    await act(async () => view.button('ZIP speichern').click());
    expect(view.panel().textContent).toContain('ZIP geprüft und gespeichert');
    expect(view.api.installReleaseUpdate).not.toHaveBeenCalled();
  } finally { await view.close(); }
});
