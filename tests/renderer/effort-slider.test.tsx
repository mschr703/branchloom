// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { AgentModelFields, EffortSlider } from '../../src/renderer/components/AgentSetup';
import type { AgentPreset, ColumnEffort } from '../../src/shared/types';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { chooseEffort, effortSlider } from './effort-slider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

async function mount(node: React.ReactNode) {
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<UiLanguageContext.Provider value="de">{node}</UiLanguageContext.Provider>));
  return host;
}
const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** What somebody sees of the level: its colour, its name, and what it means. */
const shown = (host: ParentNode) => [host.querySelector<HTMLElement>('.agent-setup-level')!.dataset.level,
  host.querySelector('.effort-value')!.textContent, host.querySelector('.effort-meaning')?.textContent];

it('changes its colour and says what the level means while somebody moves it', async () => {
  function Slider() {
    const [effort, setEffort] = useState<ColumnEffort | ''>('');
    return <EffortSlider levels={levels} effort={effort} onEffort={setEffort} />;
  }
  const host = await mount(<Slider />), slider = effortSlider(host), rail = host.querySelector<HTMLElement>('.effort-rail')!;
  const passed = () => host.querySelectorAll('.effort-track > i[data-passed]').length;
  expect(shown(host)).toEqual([undefined, 'CLI-Standard', 'Das Programm entscheidet']);
  expect([rail.style.getPropertyValue('--at'), host.querySelectorAll('.effort-track > i').length, passed()]).toEqual(['0', 6, 1]);
  await act(async () => chooseEffort(slider, 'low'));
  expect(shown(host)).toEqual(['low', 'Low', 'Schnell und sparsam']);
  await act(async () => chooseEffort(slider, 'high'));
  expect(shown(host)).toEqual(['high', 'High', 'Gründlich']);
  expect([rail.style.getPropertyValue('--at'), passed()]).toEqual(['0.6', 4]);
  await act(async () => chooseEffort(slider, 'max'));
  expect(shown(host)).toEqual(['max', 'Max', 'Dauert lange, verbraucht viel']);
  expect(rail.style.getPropertyValue('--at')).toBe('1');
  // The name of the level alone is read out, as before.
  expect(slider.getAttribute('aria-valuetext')).toBe('Max');
});

it('takes a level by a click on its name and tells an upward move from a downward one', async () => {
  function Slider({ disabled }: { disabled?: boolean }) {
    const [effort, setEffort] = useState<ColumnEffort | ''>('medium');
    return <EffortSlider levels={levels} effort={effort} onEffort={setEffort} disabled={disabled} />;
  }
  const host = await mount(<Slider />), level = host.querySelector<HTMLElement>('.agent-setup-level')!;
  const click = (name: string, scope: ParentNode = host) => act(async () => scope.querySelector<HTMLElement>(`option[data-level="${name}"]`)!.click());
  // Nothing moves before somebody chooses.
  expect(level.dataset.moved).toBeUndefined();
  await click('max');
  expect([effortSlider(host).getAttribute('aria-valuetext'), level.dataset.moved]).toEqual(['Max', 'up']);
  await click('low');
  expect([effortSlider(host).getAttribute('aria-valuetext'), level.dataset.moved]).toEqual(['Low', 'down']);
  await act(async () => host.querySelector<HTMLButtonElement>('.effort-reset')!.click());
  expect([shown(host)[0], level.dataset.moved]).toEqual([undefined, 'down']);
  const locked = await mount(<Slider disabled />);
  await click('max', locked);
  expect(effortSlider(locked).getAttribute('aria-valuetext')).toBe('Medium');
});

it('keeps the colour of a level when a model offers fewer of them', async () => {
  const host = await mount(<EffortSlider levels={['high', 'max']} effort="high" onEffort={() => undefined} />);
  expect(shown(host)[0]).toBe('high');
  expect(host.querySelector<HTMLElement>('.effort-rail')!.style.getPropertyValue('--at')).toBe('0.5');
});

it('shows the level that counts when the column decides, and none that is not confirmed', async () => {
  const codex = { models: [{ id: 'model-a', efforts: ['low', 'high'] as ColumnEffort[] }], reload: () => undefined };
  const nora = { id: 'nora', name: 'Nora', kind: 'codex', model: 'model-a' } as AgentPreset;
  const fields = (effort: ColumnEffort | '', column?: { effort: ColumnEffort }) => <AgentModelFields profile={nora} model="" effort={effort} codex={codex}
    column={column} onModel={() => undefined} onEffort={() => undefined} />;
  const column = await mount(fields('', { effort: 'high' }));
  expect(shown(column)).toEqual(['high', 'High (Spalte)', 'Gründlich']);
  expect(column.querySelector<HTMLElement>('.agent-setup-level')!.dataset.inherited).toBe('true');
  // The knob stays at "nothing of its own", the level of the column is marked on the rail.
  expect([effortSlider(column).value, [...column.querySelectorAll<HTMLElement>('.effort-track > i')].map(stop => stop.dataset.counts)])
    .toEqual(['0', [undefined, undefined, 'true']]);
  const unknown = await mount(fields('max'));
  expect(shown(unknown)).toEqual([undefined, 'Max · nicht bestätigt', undefined]);
});
