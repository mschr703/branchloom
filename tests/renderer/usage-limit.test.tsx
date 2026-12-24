// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sessionStatus } from '../../src/renderer/activity-data';
import { activityLabel } from '../../src/renderer/components/activity-language';
import { CardOverview } from '../../src/renderer/components/CardOverview';
import { DeviceRunLimitSettings } from '../../src/renderer/components/DeviceRunLimit';
import { DeviceRunsDialog } from '../../src/renderer/components/DeviceRunsDialog';
import { SessionRecoveryPanel } from '../../src/renderer/components/SessionRecoveryPanel';
import { LimitContinueNotice, limitSummary } from '../../src/renderer/components/UsageLimit';
import { usageLimitCopy } from '../../src/renderer/components/usage-limit-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { sessionAttention } from '../../src/renderer/session-dock-model';
import type { DevicePaused, DeviceRunOverview } from '../../src/shared/device-runs';
import type { SessionRecoveryState } from '../../src/shared/session-recovery';
import type { Card, Session } from '../../src/shared/types';
import type { LimitWait } from '../../src/shared/usage-limit';

// Local times, so that the shown clock does not depend on the time zone of the computer.
const today = (hour: number, minute = 0) => { const date = new Date(); date.setHours(hour, minute, 0, 0); return date.toISOString(); };
const planned: LimitWait = { program: 'Codex', reachedAt: today(0, 1), resetsAt: today(23, 57), resumeAt: today(23, 58), ask: null, detail: null, waitsForSlot: false };
const nextWeek = new Date(Date.now() + 6 * 86_400_000);
nextWeek.setHours(9, 0, 0, 0);
const weekly: LimitWait = { ...planned, resumeAt: null, resetsAt: nextWeek.toISOString(), ask: 'weekly' };
const day = nextWeek.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
const paused = (title: string, limit: LimitWait): DevicePaused => ({ id: `limit:${title}`, kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt',
  sourceId: `s-${title}`, cardId: `c-${title}`, title, reason: 'limit', detail: null, since: limit.reachedAt, limit });
const overview: DeviceRunOverview = { observedAt: today(0, 2), limit: null, answerPauseMinutes: null, limitContinue: true, occupied: 0, leftovers: [], morePaused: 0,
  waiting: [], projects: [], running: [], paused: [paused('Gleisplan', planned), paused('Fahrkarten', weekly)] };
const session = (limitWait?: LimitWait): Session => ({ id: 's1', projectId: 'p1', cardId: 'c1', agentId: 'a', state: 'stopped', startedAt: today(0), endedAt: today(0, 1),
  exitCode: null, output: '', codexThreadId: 't1', ...(limitWait ? { limitWait } : {}) });
const card = { id: 'c1', projectId: 'p1', columnId: 'k1', title: 'Gleisplan', description: 'Plan zeichnen', labels: [], priority: 'none', archivedAt: null, updatedAt: today(0) } as unknown as Card;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let restore: Array<() => void>;
const api = { deviceRuns: vi.fn(), setLimitContinue: vi.fn(), planLimitContinue: vi.fn(), endLimitWait: vi.fn(), resumeCodexSession: vi.fn(), sessionRecovery: vi.fn() };
const row = (title: string) => [...host.querySelectorAll('li')].find(item => item.textContent!.includes(title))!;
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(item => item.textContent === name)!;
const click = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const render = (node: React.ReactNode) => act(async () => root.render(node));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  for (const mock of Object.values(api)) mock.mockReset();
  api.deviceRuns.mockResolvedValue(overview);
  api.setLimitContinue.mockImplementation(async ({ enabled }) => ({ ...overview, limitContinue: enabled }));
  for (const mock of [api.planLimitContinue, api.endLimitWait, api.resumeCodexSession]) mock.mockResolvedValue(undefined);
  vi.stubGlobal('studio', { ...api, onSessionEvent: () => () => undefined });
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  restore.forEach(undo => undo()); host.remove(); vi.unstubAllGlobals();
});
const dialog = (onOpen = vi.fn()) => render(<DeviceRunsDialog language="de" onClose={vi.fn()} onOpen={onOpen} />);

it('says when a run continues, on another day with its date, and when it needs a decision', () => {
  expect(limitSummary('de', planned)).toBe('Geht um 23:58 Uhr weiter');
  expect(limitSummary('de', { ...planned, resumeAt: nextWeek.toISOString() })).toBe(`Geht am ${day} um 09:00 Uhr weiter`);
  expect(limitSummary('de', { ...planned, waitsForSlot: true })).toBe('Wartet auf einen freien Platz');
  expect(limitSummary('de', weekly)).toBe('Nutzungslimit erreicht, wartet auf dich');
  expect(limitSummary('en', planned)).toMatch(/^Continues at 11:58/);
});

it('lists the time in the overview and cancels only this continuation', async () => {
  await dialog();
  const entry = row('Gleisplan');
  expect(entry.textContent).toContain('Geht um 23:58 Uhr weiter');
  expect(button('Um 23:58 Uhr fortsetzen', entry)).toBeUndefined();
  api.deviceRuns.mockResolvedValue({ ...overview, paused: [overview.paused[1]!] });
  await click(button('Nicht fortsetzen', entry));
  expect(api.endLimitWait).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', sessionId: 's-Gleisplan' });
  expect(api.resumeCodexSession).not.toHaveBeenCalled();
  expect(row('Gleisplan')).toBeUndefined();
  expect(row('Fahrkarten')).toBeDefined();
});

it('asks at the weekly limit and plans the continuation only after a yes', async () => {
  await dialog();
  const entry = row('Fahrkarten');
  expect(entry.textContent).toContain('Das Wochenlimit ist erreicht');
  expect(entry.textContent).not.toContain('Geht am');
  await click(button(`Am ${day} um 09:01 Uhr fortsetzen`, entry));
  expect(api.planLimitContinue).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', sessionId: 's-Fahrkarten' });
  expect(api.resumeCodexSession).not.toHaveBeenCalled();
});

it('keeps the entry and names the reason when continuing now fails', async () => {
  api.resumeCodexSession.mockRejectedValue(new Error("Error invoking remote method 'studio:resumeCodexSession': Error: Obergrenze dieses Geräts erreicht"));
  await dialog();
  await click(button('Jetzt fortsetzen', row('Gleisplan')));
  expect(api.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's-Gleisplan' });
  expect(row('Gleisplan').querySelector('[role=alert]')!.textContent).toBe('Das hat nicht geklappt. Obergrenze dieses Geräts erreicht');
  expect(button('Jetzt fortsetzen', row('Gleisplan')).disabled).toBe(false);
});

it('offers no time once the reset has passed or was never stated, and shows the recorded reason', async () => {
  const blocked: LimitWait = { ...planned, resumeAt: null, resetsAt: today(0, 1), ask: 'blocked', detail: 'Der frühere Agent läuft noch.' };
  api.deviceRuns.mockResolvedValue({ ...overview, paused: [paused('Gleisplan', blocked), paused('Fahrkarten', { ...blocked, resetsAt: null, ask: 'time', detail: null })] });
  await dialog();
  expect(row('Gleisplan').textContent).toContain('Der frühere Agent läuft noch.');
  for (const title of ['Gleisplan', 'Fahrkarten'])
    expect([...row(title).querySelectorAll('button')].map(item => item.textContent)).toEqual(['Jetzt fortsetzen', 'Nicht fortsetzen', 'Öffnen']);
  expect(row('Fahrkarten').textContent).toContain('keine Uhrzeit');
});

it('is on at first and can be switched off in the settings and in the overview', async () => {
  await render(<DeviceRunLimitSettings language="de" />);
  const box = () => host.querySelector<HTMLInputElement>('.limit-continue-settings input[type=checkbox]')!;
  expect(box().checked).toBe(true);
  expect(host.querySelector('.limit-continue-settings')!.textContent).toContain('Computer und Branchloom müssen dafür an sein');
  await click(box());
  expect(api.setLimitContinue).toHaveBeenCalledExactlyOnceWith({ enabled: false });
  expect(box().checked).toBe(false);
  api.setLimitContinue.mockRejectedValue(new Error('disk full'));
  await click(box());
  expect(box().checked).toBe(false);
  expect(host.querySelector('.limit-continue-settings [role=alert]')!.textContent).toContain('nicht gespeichert');
  await render(<DeviceRunsDialog key="dialog" language="de" onClose={vi.fn()} onOpen={vi.fn()} />);
  expect(host.querySelector<HTMLInputElement>('.device-runs-limit input[type=checkbox]')!.checked).toBe(true);
});

it('shows time and choices on the card and beside its recorded run', async () => {
  const onResumed = vi.fn();
  await render(<CardOverview card={card} column={undefined} columnAgent={undefined} latestSession={session(planned)} assigneeContent={null} onResumed={onResumed} />);
  expect(host.textContent).toContain('Geht um 23:58 Uhr weiter');
  expect(host.textContent).not.toContain('Letzter Lauf gestoppt');
  await click(button('Nicht fortsetzen'));
  expect(api.endLimitWait).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', sessionId: 's1' });
  expect(onResumed).toHaveBeenCalledOnce();
  api.sessionRecovery.mockResolvedValue({ sessionId: 's1', signal: 'online', checkedAt: today(0, 2), sessionState: 'stopped', process: 'ended', events: [], finalization: null,
    review: null, answerPause: null } as unknown as SessionRecoveryState);
  const mutate = vi.fn(async <T,>(action: () => Promise<T>) => action());
  await render(<SessionRecoveryPanel key="panel" session={session(weekly)} mutate={mutate} />);
  expect(host.textContent).toContain('Das Wochenlimit ist erreicht');
  expect(host.textContent).not.toContain('Für diesen Lauf wurde Stoppen angefordert');
  await click(button('Jetzt fortsetzen'));
  expect(api.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1' });
  expect(mutate).toHaveBeenCalled();
});

it('says a refusal in every language', () => {
  for (const reason of ['Dieser Lauf wartet nicht mehr auf sein Nutzungslimit.', 'Ungültige Auswahl für das Weiterarbeiten nach dem Nutzungslimit.',
    'Der Anbieter hat keine Uhrzeit genannt. Setze das Gespräch selbst fort, sobald es wieder geht.'])
    expect(new Set(LANGUAGE_OPTIONS.map(({ value }) => shownFailure(value, reason))).size).toBe(LANGUAGE_OPTIONS.length);
});

it('offers nothing for an archived card', async () => {
  await render(<CardOverview card={{ ...card, archivedAt: today(0) }} column={undefined} columnAgent={undefined} latestSession={session(planned)} assigneeContent={null} onResumed={vi.fn()} />);
  expect(button('Nicht fortsetzen')).toBeUndefined();
});

it('calls a waiting run neither finished, stopped nor failed', () => {
  expect(sessionStatus(session(planned))).toEqual({ status: 'paused', label: 'Wartet' });
  expect(sessionStatus({ ...session(planned), state: 'failed', exitCode: 1 })).toEqual({ status: 'paused', label: 'Wartet' });
  expect(activityLabel('en', 'Wartet')).toBe('Waiting');
  expect(sessionStatus(session())).toEqual({ status: 'stopped', label: 'Gestoppt' });
  expect(sessionAttention(session(planned), null)).toMatchObject({ kind: 'paused', title: 'Nutzungslimit erreicht', detail: 'Geht um 23:58 Uhr weiter' });
  expect(sessionAttention({ ...session(weekly), state: 'failed' }, null)).toMatchObject({ kind: 'paused', next: expect.stringContaining('Wochenlimit') });
});

it('points out the automatic continuation once and lets the person switch it off right there', async () => {
  await render(<LimitContinueNotice language="de" active={false} />);
  expect(host.textContent).toBe('');
  expect(api.deviceRuns).not.toHaveBeenCalled();
  await render(<LimitContinueNotice language="de" active />);
  expect(host.querySelector('[role=status]')!.textContent).toContain('Erreicht Codex oder Claude Code sein Nutzungslimit');
  // The end of the run does not take it away again: the page would jump with every run.
  await render(<LimitContinueNotice language="de" active={false} />);
  await click(button('Verstanden'));
  expect(host.textContent).toBe('');
  expect(api.setLimitContinue).not.toHaveBeenCalled();
  await render(<LimitContinueNotice key="next-start" language="de" active />);
  expect(host.textContent).toBe('');
  localStorage.clear();
  await render(<LimitContinueNotice key="other" language="de" active />);
  await click(button('Ausschalten'));
  expect(api.setLimitContinue).toHaveBeenCalledExactlyOnceWith({ enabled: false });
  expect(host.textContent).toBe('');
});

it('does not advertise what is switched off and keeps the notice when switching off fails', async () => {
  api.deviceRuns.mockResolvedValue({ ...overview, limitContinue: false });
  await render(<LimitContinueNotice language="de" active />);
  expect(host.textContent).toBe('');
  localStorage.clear();
  api.deviceRuns.mockResolvedValue(overview);
  api.setLimitContinue.mockRejectedValue(new Error('disk full'));
  await render(<LimitContinueNotice key="again" language="de" active />);
  await click(button('Ausschalten'));
  expect(host.querySelector('[role=alert]')!.textContent).toContain('nicht gespeichert');
  expect(button('Verstanden')).toBeDefined();
});

it('has every text in every interface language', () => {
  const keys = (value: object): string[] => Object.entries(value).flatMap(([key, item]) => item && typeof item === 'object' ? keys(item).map(child => `${key}.${child}`) : [key]);
  const expected = keys(usageLimitCopy('de'));
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = usageLimitCopy(value);
    expect(keys(t)).toEqual(expected);
    expect(JSON.stringify(t)).not.toMatch(/""/);
    expect(limitSummary(value, planned)).toMatch(/\d/);
    if (value !== 'de') expect(t.hint).not.toBe(usageLimitCopy('de').hint);
  }
});
