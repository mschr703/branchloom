// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';

const sha = '0123456789abcdef'.repeat(2) + '12345678';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function showPanel(revision: unknown, language: 'en' | 'de' = 'de', phase = 'unsupported') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('__BRANCHLOOM_CORE_REVISION__', revision);
  const releaseUpdateState = vi.fn(async () => ({ phase, currentVersion: '1.2.3', availableVersion: '1.2.4' }));
  const installReleaseUpdate = vi.fn();
  vi.stubGlobal('studio', { releaseUpdateState, installReleaseUpdate });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<ProjectSettingsView language={language} />); });
  expect(releaseUpdateState).not.toHaveBeenCalled();
  await act(async () => { host.querySelector<HTMLButtonElement>('#settings-tab-updates')!.click(); });
  expect(releaseUpdateState).toHaveBeenCalledTimes(1);
  const panel = host.querySelector<HTMLElement>('#settings-panel-updates')!;
  return { panel, installReleaseUpdate, close: () => act(async () => root.unmount()) };
}

it('shows app version and public commit separately and copies only the full SHA on request', async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { panel, installReleaseUpdate, close } = await showPanel(sha);
  try {
    expect(panel.textContent).toContain('App-Version');
    expect(panel.textContent).toContain('1.2.3');
    expect(panel.textContent).not.toContain('1.2.4');
    expect(panel.textContent).toContain('Kernstand');
    expect(panel.querySelector('code')?.textContent).toBe(sha.slice(0, 12) + '…');
    expect(panel.textContent).toContain('entpacke das neue Paket');
    expect(writeText).not.toHaveBeenCalled();
    await act(async () => { panel.querySelector<HTMLButtonElement>('code + button')!.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(sha);
    expect(panel.querySelector('[role=status]')?.textContent).toBe('Kopiert');
    expect(installReleaseUpdate).not.toHaveBeenCalled();
  } finally { await close(); }
});

it('provides a manually selectable SHA when the clipboard is unavailable', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('unavailable')) } });
  const { panel, close } = await showPanel(sha, 'en', 'current');
  try {
    expect(panel.textContent).toContain('Core revision');
    expect(panel.textContent).toContain('Windows app');
    await act(async () => { panel.querySelector<HTMLButtonElement>('code + button')!.click(); });
    expect(panel.querySelector('code')?.textContent).toBe(sha);
    expect(panel.querySelector('[role=status]')?.textContent).toContain('manually');
  } finally { await close(); }
});

it.each([null, '1.2.3', 'unconfirmed text', sha + 'suffix'])('does not present an unverified revision as a commit', async revision => {
  const { panel, close } = await showPanel(revision);
  try {
    expect(Array.from(panel.querySelectorAll('.release-build-info :is(code, button)'), item => item.textContent)).toEqual(['Was ist neu']);
    expect(panel.textContent).toContain('Öffentlicher Commit nicht bestätigt');
    expect(panel.textContent).not.toContain('unconfirmed text');
    expect(panel.textContent).not.toContain(sha);
  } finally { await close(); }
});
