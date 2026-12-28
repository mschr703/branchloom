// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CodexReserve } from '../../src/renderer/components/CodexReserve';
import type { ReserveChoice } from '../../src/shared/usage-reserve';

function setup() {
  const codexReserve = vi.fn(async (choice: ReserveChoice = { fiveHours: 0, week: 0 }) => ({
    choice, reading: { measuredAt: new Date().toISOString(), windows: [
      { minutes: 10080, leftPercent: 42, resetsAt: new Date(Date.now() + 120000).toISOString() },
    ] }, blocked: choice.fiveHours > 0 ? 'unknown' : null,
  }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const old = window.studio;
  Object.defineProperty(window, 'studio', { value: { codexReserve }, configurable: true });
  const container = document.createElement('div'), root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    Object.defineProperty(window, 'studio', { value: old, configurable: true });
    vi.unstubAllGlobals();
  });
  return { codexReserve, container, root };
}
it('sets one reserve without inventing the missing window or replacing the other choice', async () => {
  const { root, container, codexReserve } = setup();
  await act(async () => root.render(<CodexReserve language="de" settings />));
  expect(container.textContent).toContain('58% genutzt · 42% frei');
  expect(container.textContent).toContain('Kein Messwert');
  const select = container.querySelector('select')!;
  await act(async () => { select.value = '15'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(codexReserve).toHaveBeenLastCalledWith({ fiveHours: 15, week: 0 });
  expect(container.textContent).toContain('Neue Codex-Starts gesperrt');
  expect(container.textContent).toContain('gespeichertem Verlauf');
});
it('reads the private report only on request in usage and offers no controls there', async () => {
  const { root, container, codexReserve } = setup();
  await act(async () => root.render(<CodexReserve language="en" />));
  expect(codexReserve).not.toHaveBeenCalled();
  await act(async () => {
    container.querySelector('details')!.open = true;
    container.querySelector('details')!.dispatchEvent(new Event('toggle'));
  });
  expect(container.textContent).toContain('42% left');
  expect(container.textContent).not.toContain('5 hours');
  expect(container.querySelector('select')).toBeNull();
});
