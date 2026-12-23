import { afterEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexUsageLimit, limitPlan, type CodexUsageLimit } from '../../src/main/codex-usage-limit';

const homes: string[] = [];
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

const ID = '01a2a27e-6208-7ac1-a60d-7c167851d8b3';
const at = (time: string) => `2026-12-01T${time}.000Z`;
const seconds = (time: string) => Date.parse(at(time)) / 1000;
const event = (time: string, payload: object) => JSON.stringify({ timestamp: at(time), type: 'event_msg', payload });
const started = (time: string) => event(time, { type: 'task_started', turn_id: 'turn' });
const usage = (time: string, limits: object) => event(time, { type: 'token_count', info: null, rate_limits: { limit_id: 'codex', limit_name: null, credits: null, individual_limit: null,
  spend_control_reached: null, plan_type: null, rate_limit_reached_type: null, ...limits } });
const FIVE_HOURS = { used_percent: 100, window_minutes: 300, resets_at: seconds('15:44:00') };
const WEEK = { used_percent: 41, window_minutes: 10_080, resets_at: seconds('15:44:00') + 4 * 86_400 };
const limited = (time: string) => event(time, { type: 'task_complete', turn_id: 'turn', last_agent_message: null,
  error: { message: 'You’ve hit your usage limit. Try again at 3:44 PM.', codex_error_info: 'usage_limit_exceeded' } });

/** The record of the real CLI 0.180.0 at its limit, shortened to the lines that matter. */
function record(...lines: string[]) {
  const home = mkdtempSync(join(tmpdir(), 'branchloom-codex-limit-'));
  homes.push(home);
  const folder = join(home, 'sessions', '2026', '12', '01');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `rollout-2026-12-01T10-00-00-${ID}.jsonl`);
  writeFileSync(file, [JSON.stringify({ timestamp: at('10:00:00'), type: 'session_meta', payload: { id: ID, cwd: '/synthetic' } }), ...lines].join('\n') + '\n');
  return { home, file, read: (since = at('10:00:00')) => codexUsageLimit({ conversation: ID, since }, { home }) };
}

describe('usage limit in the record of Codex', () => {
  it('reads the end of the turn and every window of the last reading', async () => {
    const { read } = record(started('10:00:01'), usage('12:00:00', { primary: FIVE_HOURS, secondary: WEEK }), limited('12:00:01'));
    expect(await read()).toEqual({ reachedAt: at('12:00:01'), reachedType: null, windows: [
      { usedPercent: 100, minutes: 300, resetsAt: at('15:44:00') },
      { usedPercent: 41, minutes: 10_080, resetsAt: '2026-12-05T15:44:00.000Z' }] });
  });

  it('knows nothing about a turn that runs, ended normally or failed for another reason', async () => {
    const full = usage('12:00:00', { primary: FIVE_HOURS, secondary: WEEK });
    expect(await record(started('10:00:01'), full).read()).toBeNull();
    expect(await record(started('10:00:01'), full, event('12:00:01', { type: 'task_complete', last_agent_message: 'Done.' })).read()).toBeNull();
    expect(await record(started('10:00:01'), full, event('12:00:01', { type: 'task_complete', last_agent_message: null,
      error: { message: 'usage_limit_exceeded', codex_error_info: 'server_overloaded' } })).read()).toBeNull();
    // Somebody continued in the terminal. The old limit is history.
    expect(await record(started('10:00:01'), full, limited('12:00:01'), started('12:05:00')).read()).toBeNull();
  });

  it('does not believe a text of the model or a tool that looks like a limit', async () => {
    const { read } = record(started('10:00:01'), JSON.stringify({ timestamp: at('12:00:00'), type: 'response_item', payload: { type: 'message', role: 'assistant',
      error: { codex_error_info: 'usage_limit_exceeded' }, content: [{ type: 'output_text', text: limited('12:00:00') }] } }));
    expect(await read()).toBeNull();
  });

  it('keeps the limit without windows when Codex gave none and skips damaged lines', async () => {
    const { read } = record(started('10:00:01'), '{"timestamp":"2026-12-01T11', limited('12:00:01'), '{"type":"event_msg","payl');
    expect(await read()).toEqual({ reachedAt: at('12:00:01'), reachedType: null, windows: [] });
  });

  it('reads only the end of a long record and finds nothing in one that this run did not touch', async () => {
    const long = JSON.stringify({ timestamp: at('11:00:00'), type: 'response_item', payload: { type: 'message', text: 'x'.repeat(3_000_000) } });
    const { read, file } = record(started('10:00:01'), long, usage('12:00:00', { primary: FIVE_HOURS }), limited('12:00:01'));
    expect((await read())?.windows).toHaveLength(1);
    utimesSync(file, new Date(at('09:00:00')), new Date(at('09:00:00')));
    expect(await read()).toBeNull();
    appendFileSync(file, '');
    expect(await codexUsageLimit({ conversation: '00000000-0000-0000-0000-000000000000', since: at('10:00:00') }, { home: homes.at(-1)! })).toBeNull();
  });
});

describe('plan after the usage limit', () => {
  const plan = (limits: Partial<CodexUsageLimit>, round = 1) => limitPlan({ reachedAt: at('12:00:00'), reachedType: null, windows: [], ...limits }, round);
  const five = { usedPercent: 100, minutes: 300, resetsAt: at('15:44:00') };
  const week = { usedPercent: 100, minutes: 10_080, resetsAt: '2026-12-05T09:00:00.000Z' };

  it('continues one minute after the reset, because Codex can still refuse right at that moment', () => {
    expect(plan({ windows: [five, { ...week, usedPercent: 41 }] })).toEqual({ resetsAt: at('15:44:00'), resumeAt: at('15:45:00'), ask: null });
  });

  it('asks first for the weekly limit, also when both are used up or it resets soon', () => {
    expect(plan({ windows: [five, week] })).toEqual({ resetsAt: week.resetsAt, resumeAt: null, ask: 'weekly' });
    expect(plan({ windows: [{ ...week, resetsAt: at('13:00:00') }] })).toEqual({ resetsAt: at('13:00:00'), resumeAt: null, ask: 'weekly' });
    // A window of unknown length counts as a long one when it takes longer than a day.
    expect(plan({ windows: [{ ...week, minutes: null }] }).ask).toBe('weekly');
    expect(plan({ windows: [{ ...five, minutes: null }] }).ask).toBeNull();
  });

  it('continues three times in a row and then asks', () => {
    for (const round of [1, 2, 3]) expect(plan({ windows: [five] }, round).ask).toBeNull();
    expect(plan({ windows: [five] }, 4)).toEqual({ resetsAt: at('15:44:00'), resumeAt: null, ask: 'rounds' });
  });

  it('never guesses a time', () => {
    expect(plan({})).toEqual({ resetsAt: null, resumeAt: null, ask: 'time' });
    expect(plan({ windows: [{ ...five, usedPercent: 80 }] }).ask).toBe('time');
    expect(plan({ windows: [{ ...five, resetsAt: null }] }).ask).toBe('time');
    expect(plan({ windows: [{ ...five, resetsAt: at('11:00:00') }] }).ask).toBe('time');
    expect(plan({ windows: [five, { ...week, resetsAt: null }] }).ask).toBe('time');
  });

  it('leaves an empty balance or a limit of the workspace to the person', () => {
    expect(plan({ windows: [five], reachedType: 'workspace_member_credits_depleted' })).toEqual({ resetsAt: null, resumeAt: null, ask: 'account' });
    expect(plan({ windows: [five], reachedType: 'rate_limit_reached' }).ask).toBeNull();
  });
});
