// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sessionStatus } from '../../src/renderer/activity-data';
import { AgentQuestions } from '../../src/renderer/components/AgentQuestions';
import { answerPauseCopy } from '../../src/renderer/components/answer-pause-language';
import { DeviceRunLimitSettings } from '../../src/renderer/components/DeviceRunLimit';
import { DeviceRunsDialog } from '../../src/renderer/components/DeviceRunsDialog';
import { SessionRecoveryPanel } from '../../src/renderer/components/SessionRecoveryPanel';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { sessionAttention } from '../../src/renderer/session-dock-model';
import type { AgentQuestion } from '../../src/shared/agent-questions';
import type { DeviceRunning, DeviceRunOverview } from '../../src/shared/device-runs';
import type { SessionRecoveryState } from '../../src/shared/session-recovery';
import type { Session } from '../../src/shared/types';

const at = '2026-01-01T10:00:00.000Z', later = '2026-01-01T10:10:00.000Z';
const run = (title: string, wait: DeviceRunning['wait']): DeviceRunning => ({ id: title, kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt',
  cardId: `card-${title}`, title, agentName: 'Codex', startedAt: at, stopping: false, lastOutputAt: at, question: { id: `q-${title}`, askedAt: at }, wait });
const overview: DeviceRunOverview = {
  observedAt: at, limit: 2, answerPauseMinutes: 10, occupied: 2, leftovers: [], morePaused: 0, waiting: [], projects: [],
  running: [run('Gleisplan', { silentSince: at, pauseAt: later, kept: null }), run('Fahrkarten', { silentSince: at, pauseAt: null, kept: 'conversation' })],
  paused: [{ id: 'answer:s3', kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt', sourceId: 's3', cardId: 'c3', title: 'Speisekarte', reason: 'answer',
    detail: 'Welche Farbe soll die Karte haben?', since: later, wait: { questionId: 'q3', askedAt: at, silentSince: at, minutes: 10 } }],
};
const session: Session = { id: 's3', projectId: 'p1', cardId: 'c3', agentId: 'a', state: 'stopped', startedAt: at, endedAt: later, exitCode: null, output: '', answerPausedAt: later };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let restore: Array<() => void>;
const api = { deviceRuns: vi.fn(), setAnswerPauseMinutes: vi.fn(), resumeCodexSession: vi.fn(), endAnswerPause: vi.fn(), agentQuestions: vi.fn(), sessionRecovery: vi.fn() };
const row = (title: string) => [...host.querySelectorAll('li')].find(item => item.textContent!.includes(title))!;
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(item => item.textContent === name)!;
const click = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const render = (node: React.ReactNode) => act(async () => root.render(node));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const mock of Object.values(api)) mock.mockReset();
  api.deviceRuns.mockResolvedValue(overview);
  api.setAnswerPauseMinutes.mockImplementation(async ({ minutes }) => ({ ...overview, answerPauseMinutes: minutes }));
  api.resumeCodexSession.mockResolvedValue({ ...session, id: 's4', state: 'running' });
  api.endAnswerPause.mockResolvedValue(undefined);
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

it('says when a waiting run will be paused, or why it keeps running', async () => {
  await dialog();
  expect(row('Gleisplan').textContent).toContain('Wartet auf deine Antwort');
  expect(row('Gleisplan').textContent).toContain('Pause ab');
  expect(row('Gleisplan').querySelector(`time[datetime="${later}"]`)).not.toBeNull();
  expect(row('Fahrkarten').textContent).toContain('Läuft weiter');
  expect(row('Fahrkarten').textContent).not.toContain('Pause ab');
});

it('shows the open question of a paused run and continues it only on request', async () => {
  const onOpen = vi.fn();
  await dialog(onOpen);
  const paused = row('Speisekarte');
  expect(paused.textContent).toContain('Welche Farbe soll die Karte haben?');
  expect(paused.textContent).toContain('10 Minuten');
  expect(api.resumeCodexSession).not.toHaveBeenCalled();
  await click(button('Öffnen', paused));
  expect(onOpen).toHaveBeenCalledWith({ kind: 'card', projectId: 'p1', sourceId: 'c3' });
  api.deviceRuns.mockResolvedValue({ ...overview, paused: [] });
  await click(button('Fortsetzen', paused));
  expect(api.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's3' });
  expect(row('Speisekarte')).toBeUndefined();
});

it('keeps the paused run and names the reason when it cannot continue', async () => {
  api.resumeCodexSession.mockRejectedValue(new Error("Error invoking remote method 'studio:resumeCodexSession': Error: Obergrenze dieses Geräts erreicht"));
  await dialog();
  await click(button('Fortsetzen', row('Speisekarte')));
  expect(row('Speisekarte').querySelector('[role=alert]')!.textContent).toBe('Der Lauf wurde nicht fortgesetzt. Obergrenze dieses Geräts erreicht');
  expect(button('Fortsetzen', row('Speisekarte')).disabled).toBe(false);
});

it('offers the waiting time in the overview and in the device settings', async () => {
  await dialog();
  const select = () => host.querySelector<HTMLSelectElement>('.answer-pause-choice select')!;
  const choose = (value: string) => act(async () => { select().value = value; select().dispatchEvent(new Event('change', { bubbles: true })); });
  expect(select().value).toBe('10');
  await choose('30');
  expect(api.setAnswerPauseMinutes).toHaveBeenLastCalledWith({ minutes: 30 });
  expect(select().value).toBe('30');
  await choose('');
  expect(api.setAnswerPauseMinutes).toHaveBeenLastCalledWith({ minutes: null });
  api.deviceRuns.mockResolvedValue({ ...overview, answerPauseMinutes: 7 });
  await render(<DeviceRunLimitSettings key="settings" language="de" />);
  expect(select().value).toBe('7');
  expect(host.querySelector('.answer-pause-settings')!.textContent).toContain('Das Gespräch bleibt gespeichert');
});

it('keeps a paused question on the open list and asks to continue before answering', async () => {
  const question: AgentQuestion = { id: 'q3', projectId: 'p1', cardId: 'c3', cardTitle: 'Speisekarte', sessionId: 's3', agentName: 'Codex', cardRevision: 1,
    currentRevision: 1, cardArchived: false, sessionState: 'stopped', question: 'Welche Farbe?', askedAt: at, answerId: null, answer: null, answerSource: null,
    answeredAt: null, delivery: 'open', deliveredAt: null, deliveryNote: null, receivable: false, paused: true, continued: false };
  api.agentQuestions.mockResolvedValue([question]);
  await render(<AgentQuestions projectId="p1" onOpenCard={vi.fn()} onOpenSession={vi.fn()} />);
  expect(host.textContent).toContain('1 offen');
  expect(host.textContent).toContain('Pausiert');
  expect(button('Antworten')).toBeUndefined();
  api.agentQuestions.mockResolvedValue([{ ...question, id: 'q4', sessionId: 's4', sessionState: 'running', receivable: true, paused: false },
    { ...question, delivery: 'stale', paused: false, continued: true }]);
  await click(button('Fortsetzen'));
  expect(api.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's3' });
  expect(button('Antworten')).toBeDefined();
  expect(host.querySelector('details')!.textContent).toContain('Im fortgesetzten Lauf weiter offen');
});

it('offers both decisions beside the recorded run', async () => {
  const state = { sessionId: 's3', signal: 'online', checkedAt: later, sessionState: 'stopped', process: 'ended', events: [], finalization: null, review: null,
    answerPause: { question: 'Welche Farbe?', pausedAt: later, minutes: 10 } } as unknown as SessionRecoveryState;
  api.sessionRecovery.mockResolvedValue(state);
  await render(<SessionRecoveryPanel session={session} mutate={async action => action()} />);
  expect(host.textContent).toContain('Welche Farbe?');
  expect(host.textContent).not.toContain('Für diesen Lauf wurde Stoppen angefordert');
  await click(button('Fortsetzen'));
  expect(api.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's3' });
  api.sessionRecovery.mockResolvedValue({ ...state, answerPause: null });
  await click(button('Nicht fortsetzen'));
  expect(api.endAnswerPause).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', sessionId: 's3' });
  expect(button('Nicht fortsetzen')).toBeUndefined();
});

it('calls a paused run neither finished, stopped nor failed', () => {
  expect(sessionStatus(session)).toEqual({ status: 'paused', label: 'Pausiert' });
  expect(sessionStatus({ ...session, answerPausedAt: undefined })).toEqual({ status: 'stopped', label: 'Gestoppt' });
  expect(sessionAttention(session, null)).toMatchObject({ kind: 'paused', title: 'Pausiert' });
});

it('has every text in every interface language', () => {
  const keys = (value: object): string[] => Object.entries(value).flatMap(([key, item]) => item && typeof item === 'object' ? keys(item).map(child => `${key}.${child}`) : [key]);
  const expected = keys(answerPauseCopy('de'));
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = answerPauseCopy(value);
    expect(keys(t)).toEqual(expected);
    expect(JSON.stringify(t)).not.toMatch(/""/);
    if (value !== 'de') expect(t.hint).not.toBe(answerPauseCopy('de').hint);
  }
});
