// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuestionJumpSetting, questionJumpCopy } from '../../src/renderer/components/QuestionJumpSetting';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { setQuestionJump, useQuestionJump, type JumpQuestion } from '../../src/renderer/question-jump';
import type { DeviceRunning } from '../../src/shared/device-runs';

const start = Date.parse('2026-01-01T10:00:00.000Z');
const waiting = (id: string, minute: number, patch: Partial<DeviceRunning> = {}): DeviceRunning => ({ id: `run-${id}`, kind: 'session', projectId: 'p1', projectName: 'Beispielprojekt',
  cardId: `card-${id}`, title: `Karte ${id}`, agentName: 'Codex', startedAt: new Date(start).toISOString(), stopping: false, lastOutputAt: null,
  question: { id, askedAt: new Date(start + minute * 60_000).toISOString() }, wait: null, ...patch });

let host: HTMLDivElement, field: HTMLTextAreaElement;
let root: ReturnType<typeof createRoot>;
let running: DeviceRunning[];
const deviceRuns = vi.fn();
const jump = vi.fn<(question: JumpQuestion) => boolean>();
const Probe = () => { useQuestionJump(jump); return null; };
const pass = (seconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
const jumps = () => jump.mock.calls.map(([question]) => question.id);

beforeEach(async () => {
  vi.useFakeTimers({ now: start });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  running = [];
  deviceRuns.mockReset().mockImplementation(async () => ({ running }));
  jump.mockReset().mockReturnValue(true);
  vi.stubGlobal('studio', { deviceRuns });
  host = document.createElement('div'); field = document.createElement('textarea');
  document.body.append(host, field); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear();
});
const mount = async (enabled = true) => { if (enabled) setQuestionJump(true); await act(async () => root.render(<Probe />)); await pass(6); };

it('is off until it is chosen and reads nothing before that', async () => {
  running = [waiting('q1', 1)];
  await mount(false);
  await pass(60);
  expect(deviceRuns).not.toHaveBeenCalled();
  expect(jump).not.toHaveBeenCalled();
});

it('goes once to a new question that an agent provably waits on', async () => {
  running = [waiting('old', 1), waiting('silent', 1, { question: null })];
  await mount();
  await pass(30);
  expect(jump).not.toHaveBeenCalled();
  running = [...running, waiting('q2', 2)];
  await pass(5);
  expect(jump).toHaveBeenCalledExactlyOnceWith({ id: 'q2', projectId: 'p1', title: 'Karte q2' });
  await pass(60);
  expect(jump).toHaveBeenCalledTimes(1);
});

it('never moves while a text field has the focus or a key was just pressed', async () => {
  await mount();
  field.focus();
  running = [waiting('q1', 1)];
  await pass(60);
  expect(jump).not.toHaveBeenCalled();
  field.blur();
  for (let index = 0; index < 5; index += 1) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); await pass(2); }
  expect(jump).not.toHaveBeenCalled();
  await pass(8);
  expect(jumps()).toEqual(['q1']);
});

it('leaves an open dialog alone', async () => {
  await mount();
  const dialog = document.createElement('aside'); dialog.setAttribute('role', 'dialog'); document.body.append(dialog);
  running = [waiting('q1', 1)];
  await pass(30);
  expect(jump).not.toHaveBeenCalled();
  dialog.remove();
  await pass(5);
  expect(jumps()).toEqual(['q1']);
});

it('drops a question that was answered in the meantime', async () => {
  await mount();
  field.focus();
  running = [waiting('q1', 1)];
  await pass(10);
  running = [];
  field.blur();
  await pass(30);
  expect(jump).not.toHaveBeenCalled();
});

it('stays with the first question until it is answered, then takes the one that waits longest', async () => {
  await mount();
  running = [waiting('q1', 1)];
  await pass(6);
  running = [waiting('q3', 3), waiting('q1', 1), waiting('q2', 2)];
  await pass(30);
  expect(jumps()).toEqual(['q1']);
  running = [waiting('q3', 3), waiting('q2', 2)];
  await pass(6);
  expect(jumps()).toEqual(['q1', 'q2']);
});

it('does not ask again when unsaved work keeps the current view', async () => {
  await mount();
  jump.mockReturnValue(false);
  running = [waiting('q1', 1)];
  await pass(60);
  expect(jumps()).toEqual(['q1']);
  jump.mockReturnValue(true);
  running = [waiting('q1', 1), waiting('q2', 2)];
  await pass(6);
  expect(jumps()).toEqual(['q1', 'q2']);
});

it('stops as soon as it is switched off and survives a failed reading', async () => {
  await mount();
  deviceRuns.mockRejectedValueOnce(new Error('closed'));
  await pass(5);
  running = [waiting('q1', 1)];
  await pass(6);
  expect(jumps()).toEqual(['q1']);
  await act(async () => setQuestionJump(false));
  running = [waiting('q2', 2)];
  await pass(60);
  expect(jumps()).toEqual(['q1']);
});

it('offers the choice in the device settings in every language', async () => {
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = questionJumpCopy(value);
    for (const text of [t.title, t.hint, t.choice, t.jumped('Gleisplan')]) expect(text.trim()).not.toBe('');
    expect(t.jumped('Gleisplan')).toContain('Gleisplan');
  }
  await act(async () => root.render(<QuestionJumpSetting language="de" />));
  const box = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(box.checked).toBe(false);
  await act(async () => box.click());
  expect(box.checked).toBe(true);
  expect(localStorage.getItem('branchloom:jump-to-question')).toBe('on');
  await act(async () => box.click());
  expect(localStorage.getItem('branchloom:jump-to-question')).toBeNull();
});
