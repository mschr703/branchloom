// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ParallelRunPanel } from '../../src/renderer/components/ParallelRunPanel';
import { DeviceRunsDialog } from '../../src/renderer/components/DeviceRunsDialog';
import { DeviceRunLimitSettings } from '../../src/renderer/components/DeviceRunLimit';
import { deviceRunCopy, deviceRunSummary } from '../../src/renderer/components/device-runs-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { DeviceRunOverview } from '../../src/shared/device-runs';
import type { Card } from '../../src/shared/types';

const at = '2026-01-01T10:00:00.000Z';
const empty: DeviceRunOverview = { observedAt: at, limit: null, answerPauseMinutes: null, occupied: 0, running: [], waiting: [], paused: [], leftovers: [], morePaused: 0, projects: [] };
const busy: DeviceRunOverview = {
  observedAt: at, limit: 2, answerPauseMinutes: null, occupied: 2, leftovers: [], morePaused: 3,
  running: [
    { id: 's1', kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt', cardId: 'c1', title: 'Fahrkarten prüfen', agentName: 'Codex',
      startedAt: at, stopping: false, lastOutputAt: at, question: { id: 'q1', askedAt: at }, wait: { silentSince: at, pauseAt: null, kept: null } },
    { id: 'w:p9:c9', kind: 'member', workspaceId: 'w', projectId: 'p9', projectName: null, cardId: 'c9', title: null, agentName: null,
      startedAt: at, stopping: false, lastOutputAt: null, question: null, wait: null },
  ],
  waiting: [
    { id: 'f1:c2', kind: 'workflow', projectId: 'p2', projectName: 'Webshop', workflowId: 'f1', cardId: 'c2', title: 'Warenkorb', reason: 'device',
      detail: null, position: 1, since: at, behind: 0 },
    { id: 'f2:c3', kind: 'workflow', projectId: 'p2', projectName: 'Webshop', workflowId: 'f2', cardId: 'c3', title: 'Kasse', reason: 'prerequisite',
      detail: 'Voraussetzung „Warenkorb“ ist noch nicht freigegeben.', position: null, since: null, behind: 0 },
    { id: 'queue:p1', kind: 'queue', projectId: 'p1', projectName: 'Beispielprojekt', workflowId: null, cardId: 'c4', title: 'Gleisplan', reason: 'queue',
      detail: null, position: null, since: null, behind: 4 },
  ],
  paused: [{ id: 'workflow:f3', kind: 'workflow', projectId: 'p2', projectName: 'Webshop', sourceId: 'f3', title: 'Versandroute', reason: 'approval', detail: null, since: at }],
  projects: [{ projectId: 'p1', projectName: 'Beispielprojekt', running: 1, capacity: 4, effective: { value: 1, source: 'queue' } },
    { projectId: 'p2', projectName: 'Webshop', running: 0, capacity: 4, effective: { value: 2, source: 'device' } }],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let restore: Array<() => void>;
const deviceRuns = vi.fn<() => Promise<DeviceRunOverview>>();
const setDeviceRunLimit = vi.fn<(input: { limit: number | null }) => Promise<DeviceRunOverview>>();
const row = (title: string) => [...host.querySelectorAll('li')].find(item => item.textContent!.includes(title))!;
const click = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const choose = (value: string) => act(async () => {
  const select = host.querySelector('select')!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  deviceRuns.mockReset().mockResolvedValue(busy);
  setDeviceRunLimit.mockReset().mockImplementation(async ({ limit }) => ({ ...busy, limit }));
  vi.stubGlobal('studio', { deviceRuns, setDeviceRunLimit, onSessionEvent: () => () => undefined });
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  restore.forEach(undo => undo()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers();
});
const show = (props: Partial<Parameters<typeof DeviceRunsDialog>[0]> = {}) => act(async () =>
  root.render(<DeviceRunsDialog language="de" onClose={vi.fn()} onOpen={vi.fn()} {...props} />));

it('names a running design review and leads to its card', async () => {
  const onOpen = vi.fn();
  const review = { id: 'r1', kind: 'review' as const, projectId: 'p1', projectName: 'Beispielprojekt', cardId: 'c5', title: 'Fahrplan zeigen', agentName: 'Claude Code',
    startedAt: at, stopping: false, lastOutputAt: null, question: null, wait: null };
  deviceRuns.mockResolvedValue({ ...empty, occupied: 1, running: [review] });
  await show({ onOpen });
  expect(row('Fahrplan zeigen').textContent).toContain('Designprüfung · Beispielprojekt · Claude Code · seit');
  expect(row('Fahrplan zeigen').textContent).not.toMatch(/Teamlauf|Ausgabe/);
  await click(host.querySelector('button[aria-label="Öffnen: Fahrplan zeigen"]')!);
  expect(onOpen).toHaveBeenCalledWith({ kind: 'card', projectId: 'p1', sourceId: 'c5' });
  deviceRuns.mockResolvedValue({ ...empty, occupied: 1, running: [{ ...review, stopping: true }] });
  await act(async () => root.render(null));
  await show({ language: 'en' });
  expect(row('Fahrplan zeigen').textContent).toContain('Design review · Beispielprojekt');
  expect(row('Fahrplan zeigen').textContent).toContain('Stop requested.');
  deviceRuns.mockResolvedValue({ ...empty, occupied: 1, running: [{ ...review, agentName: 'npm run test', look: 'npm' as const }] });
  await act(async () => root.render(null));
  await show({ onOpen });
  expect(row('Fahrplan zeigen').textContent).toContain('Test · Beispielprojekt · npm run test · seit');
  expect(row('Fahrplan zeigen').textContent).not.toContain('Designprüfung');
});

it('says that a reviewer looks at a card of the team, and leads nowhere because the card is not on this device', async () => {
  deviceRuns.mockResolvedValue({ ...empty, occupied: 1, running: [{ id: 'r2', kind: 'review' as const, look: 'test' as const, projectId: 'p9', projectName: null, cardId: 'c9', title: null, agentName: 'Claude Code',
    startedAt: at, stopping: false, lastOutputAt: null, question: null, wait: null }] });
  await show();
  expect(row('Teamlauf').textContent).toContain('Testprüfung · Claude Code · seit');
  expect(row('Teamlauf').textContent).toContain('Die Karte gehört zu einem Teamprojekt');
  expect(row('Teamlauf').querySelector('button')).toBeNull();
});

it('shows what a run left behind instead of claiming that nothing is going on', async () => {
  deviceRuns.mockResolvedValue({ ...empty, leftovers: [{ sessionId: 's9', projectId: 'p1', projectName: 'Beispielprojekt', cardId: 'c9', title: 'Signal bauen', certain: true,
    processes: [{ pid: 4711, program: 'codex', startedAt: at }] }] });
  await show();
  expect(row('Signal bauen').textContent).toContain('codex, PID 4711');
  expect(host.textContent).not.toContain('Gerade läuft, wartet und pausiert hier nichts.');
});

it('leads from an interrupted run to its card, where it can be continued', async () => {
  const onOpen = vi.fn();
  deviceRuns.mockResolvedValue({ ...empty, paused: [{ id: 'session:s8', kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt', cardId: 'c8', sourceId: 's8',
    title: 'Weiche stellen', reason: 'interrupted', detail: null, since: at }] });
  await show({ onOpen });
  await click(row('Weiche stellen').querySelector('button')!);
  expect(onOpen).toHaveBeenCalledWith({ kind: 'card', projectId: 'p1', sourceId: 'c8' });
});

it('names the wait reason, the place in line and the limit that really applies', async () => {
  await show();
  expect(host.textContent).toContain('2 von 2 Plätzen belegt');
  expect(row('Warenkorb').textContent).toContain('Wartet auf einen freien Platz auf diesem Gerät');
  expect(row('Warenkorb').textContent).toContain('Platz 1 in der Reihe');
  expect(row('Kasse').textContent).toContain('Voraussetzung „Warenkorb“ ist noch nicht freigegeben.');
  expect(row('Gleisplan').textContent).toContain('4 weitere Karten');
  expect(row('Versandroute').textContent).toContain('Wartet auf deine Freigabe');
  expect(host.textContent).toContain('3 ältere');
  const limits = [...host.querySelectorAll('[data-device-limits] li')].map(item => item.textContent);
  expect(limits[0]).toContain('höchstens 1');
  expect(limits[0]).toContain('Warteschlange');
  expect(limits[1]).toContain('höchstens 2');
  expect(limits[1]).toContain('dieses Gerät');
});

it('opens exactly the entry that was chosen', async () => {
  const onOpen = vi.fn();
  await show({ onOpen });
  await click(row('Fahrkarten prüfen').querySelector('button')!);
  await click(row('Warenkorb').querySelector('button')!);
  await click(row('Gleisplan').querySelector('button')!);
  await click(row('Versandroute').querySelector('button')!);
  expect(onOpen.mock.calls.map(([target]) => target)).toEqual([
    { kind: 'question', projectId: 'p1', sourceId: 'q1' },
    { kind: 'workflow', projectId: 'p2', sourceId: 'f1' },
    { kind: 'queue', projectId: 'p1', sourceId: 'p1' },
    { kind: 'workflow', projectId: 'p2', sourceId: 'f3' },
  ]);
});

it('does not guess the card of a team run and offers no dead button for it', async () => {
  await show();
  const member = row('Teamlauf');
  expect(member.querySelector('button')).toBeNull();
  expect(member.textContent).not.toContain('null');
});

it('says that a stopping run still holds its place', async () => {
  deviceRuns.mockResolvedValue({ ...busy, running: [{ ...busy.running[0]!, stopping: true, question: null }] });
  await show();
  expect(row('Fahrkarten prüfen').textContent).toContain('Stopp angefordert');
});

it('saves the limit for this device and keeps the old value when saving fails', async () => {
  await show();
  await choose('3');
  expect(setDeviceRunLimit).toHaveBeenLastCalledWith({ limit: 3 });
  expect(host.querySelector('select')!.value).toBe('3');
  setDeviceRunLimit.mockRejectedValueOnce(new Error('Datenbank gesperrt'));
  await choose('');
  expect(setDeviceRunLimit).toHaveBeenLastCalledWith({ limit: null });
  expect(host.querySelector('select')!.value).toBe('3');
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Datenbank gesperrt');
});

it('keeps a newly saved limit when an older reading arrives late', async () => {
  vi.useFakeTimers();
  await show();
  let late!: (value: DeviceRunOverview) => void;
  deviceRuns.mockReturnValueOnce(new Promise(resolve => { late = resolve; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  await choose('4');
  await act(async () => { late(busy); });
  expect(host.querySelector('select')!.value).toBe('4');
});

it('shows the last reading and a hint when refreshing fails', async () => {
  vi.useFakeTimers();
  await show();
  deviceRuns.mockRejectedValue(new Error('weg'));
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(row('Warenkorb')).toBeTruthy();
  expect(host.querySelector('[role=alert]')!.textContent).toContain('nicht aktualisiert');
});

it('says plainly when nothing is running, waiting or paused', async () => {
  deviceRuns.mockResolvedValue(empty);
  await show();
  expect(host.textContent).toContain('Gerade läuft, wartet und pausiert hier nichts.');
  expect(host.querySelector('li')).toBeNull();
  expect(host.querySelector('select')!.value).toBe('');
});

it('closes with Escape', async () => {
  const onClose = vi.fn();
  await show({ onClose });
  await act(async () => { host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('offers the same limit in the device settings', async () => {
  await act(async () => root.render(<DeviceRunLimitSettings language="en" />));
  const limit = host.querySelector('select')!;
  expect(document.getElementById(limit.getAttribute('aria-labelledby')!)?.textContent).toBe('At most at the same time');
  expect(limit.value).toBe('2');
  await choose('5');
  expect(setDeviceRunLimit).toHaveBeenLastCalledWith({ limit: 5 });
});

it('shows beside the project setting that a smaller device limit applies', async () => {
  const gate = { cardId: 'c', projectId: 'p1', capacity: 3, runningCount: 0, running: [], dependency: null, dependencies: [], blockers: [], canStart: true };
  const panel = async (limit: number | null) => {
    vi.stubGlobal('studio', { cardRunGate: async () => ({ ...gate, device: { limit, running: 0 } }) });
    await act(async () => root.render(<ParallelRunPanel key={String(limit)} card={{ id: 'c', projectId: 'p1' } as Card} mutate={async run => run()} onGate={vi.fn()} />));
    return host.textContent!;
  };
  expect(await panel(2)).toContain('Auf diesem Gerät laufen höchstens 2 gleichzeitig, über alle Projekte.');
  expect(await panel(null)).not.toContain('Auf diesem Gerät');
});

it('keeps the settings in step with a change made in the overview', async () => {
  await act(async () => root.render(<><DeviceRunLimitSettings language="de" /><DeviceRunsDialog language="de" onClose={vi.fn()} onOpen={vi.fn()} /></>));
  deviceRuns.mockResolvedValue({ ...busy, limit: 6 });
  await act(async () => {
    const select = host.querySelector<HTMLSelectElement>('dialog select')!;
    select.value = '6'; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelector<HTMLSelectElement>('.device-run-settings select')!.value).toBe('6');
});

it('has every text in every interface language', () => {
  const german = deviceRunCopy('de');
  const texts = (value: unknown): string[] => typeof value === 'string' ? [value]
    : typeof value === 'function' ? [String((value as (...args: number[]) => string)(1, 2)), String((value as (...args: number[]) => string)(5, 7))]
      : Object.values(value as object).flatMap(texts);
  for (const { value } of LANGUAGE_OPTIONS) {
    const own = texts(deviceRunCopy(value));
    expect(own).toHaveLength(texts(german).length);
    expect(own.every(text => text.trim() && !text.includes('undefined'))).toBe(true);
  }
});

it('sums up the device in one short line', () => {
  expect(deviceRunSummary(busy, 'de')).toBe('Gerät: 2 laufen, 3 warten');
  expect(deviceRunSummary({ ...busy, waiting: [] }, 'de')).toBe('Gerät: 2 laufen');
  expect(deviceRunSummary(empty, 'de')).toBe('Alle Läufe dieses Geräts');
  expect(deviceRunSummary(null, 'de')).toBe('Alle Läufe dieses Geräts');
});
