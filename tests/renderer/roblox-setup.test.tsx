// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, afterEach } from 'vitest';
import { RobloxSetup } from '../../src/renderer/components/RobloxSetup';
import type { ToolAction } from '../../src/shared/device-tools';

afterEach(() => vi.unstubAllGlobals());

it('keeps Dev lightweight, starts a snapshot only on request, and stops when leaving', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const deviceTools = vi.fn(async ({ action }: ToolAction) => ({
    studio: true, tools: [{ id: 'rojo', state: 'managed', name: 'Rojo' }],
    rojo: action === 'startRojo' ? { port: 43210, target: 'Branchloom_demo', count: 1 } : undefined,
  }));
  vi.stubGlobal('studio', { deviceTools });
  const click = (name: string) => act(async () => {
    [...host.querySelectorAll('button')].find(button => button.textContent === name)!.click();
  });
  await act(async () => root.render(<RobloxSetup language="de" packId="roblox-dev" />));
  expect(host.textContent).not.toContain('Module auswählen');
  await act(async () => root.render(<RobloxSetup language="de" packId="roblox-game" />));
  expect(deviceTools).toHaveBeenCalledTimes(1);
  await click('Module auswählen');
  expect(host.textContent).toContain('127.0.0.1:43210');
  expect(host.textContent).toContain('ServerStorage / Branchloom_demo');
  await click('Rojo stoppen');
  expect(host.textContent).not.toContain('43210');
  await click('Module auswählen');
  await act(async () => root.render(<RobloxSetup language="de" packId="roblox-dev" />));
  expect(deviceTools).toHaveBeenLastCalledWith({ action: 'stopRojo' });
  expect(host.textContent).not.toContain('43210');
  await act(async () => root.render(<RobloxSetup language="de" packId="roblox-game" />));
  await click('Module auswählen');
  await act(async () => root.unmount());
  expect(deviceTools).toHaveBeenLastCalledWith({ action: 'stopRojo' });
});
