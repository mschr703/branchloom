// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LeftoverProcesses } from '../../src/renderer/components/LeftoverProcesses';
import { leftoverCopy } from '../../src/renderer/components/leftover-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { DeviceLeftover } from '../../src/shared/device-runs';

const at = '2026-01-01T10:00:00.000Z';
const own: DeviceLeftover = { sessionId: 's1', projectId: 'p1', projectName: 'Beispielprojekt', cardId: 'c1', title: 'Fahrkarten prüfen', certain: true,
  processes: [{ pid: 4711, program: 'codex', startedAt: at }] };
const maybe: DeviceLeftover = { ...own, certain: false, processes: [{ pid: 4712, program: 'node', startedAt: at }, { pid: 4713, program: 'bash', startedAt: at }] };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const endLeftoverProcess = vi.fn();
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const click = (label: string) => act(async () => { button(label)!.click(); });
const onEnded = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  endLeftoverProcess.mockReset().mockResolvedValue({ leftovers: [] }); onEnded.mockReset();
  vi.stubGlobal('studio', { endLeftoverProcess });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = (items: DeviceLeftover[]) => act(async () => root.render(<LeftoverProcesses language="de" items={items} time={value => value} onEnded={onEnded} onReload={vi.fn()} />));

it('ends a proven agent process only after a second click', async () => {
  await show([own]);
  expect(host.textContent).toContain('Agentenprozess läuft noch');
  expect(host.textContent).toContain('codex, PID 4711');
  await click('Beenden');
  expect(endLeftoverProcess).not.toHaveBeenCalled();
  await click('Abbrechen');
  expect(button('Jetzt beenden')).toBeUndefined();
  await click('Beenden');
  await click('Jetzt beenden');
  expect(endLeftoverProcess).toHaveBeenCalledWith({ projectId: 'p1', sessionId: 's1' });
  expect(onEnded).toHaveBeenCalledWith({ leftovers: [] });
});

it('shows uncertain processes without a way to end them', async () => {
  await show([maybe]);
  expect(host.textContent).toContain('Gehört möglicherweise zu diesem Lauf');
  expect(host.textContent).toContain('node, PID 4712');
  expect(host.textContent).toContain('bash, PID 4713');
  expect(host.querySelector('button')).toBeNull();
});

it('names the reason when ending failed', async () => {
  endLeftoverProcess.mockRejectedValue(new Error("Error invoking remote method 'endLeftoverProcess': Error: Dieser Prozess läuft nicht mehr."));
  await show([own]);
  await click('Beenden');
  await click('Jetzt beenden');
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Der Prozess wurde nicht beendet. Dieser Prozess läuft nicht mehr.');
  expect(onEnded).not.toHaveBeenCalled();
});

it('has every text in every language', () => {
  const keys = Object.keys(leftoverCopy('de'));
  for (const { value } of LANGUAGE_OPTIONS) expect(Object.entries(leftoverCopy(value)).filter(([, text]) => text.trim()).map(([key]) => key)).toEqual(keys);
});
