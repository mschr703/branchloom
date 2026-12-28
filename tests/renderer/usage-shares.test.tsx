// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { UsageSession, ModelCall } from '../../src/shared/usage';
import { UsageShares } from '../../src/renderer/components/UsageShares';
import { matchingCalls, shareEvents, usageShares } from '../../src/renderer/usage-shares';
import { barKey } from '../../src/renderer/usage-data';

const now = Date.parse('2026-11-24T12:00:00Z'), startedAt = new Date(now - 1000).toISOString();
const run: UsageSession = { id: 'one', cardId: 'c1', cardTitle: 'Entry', agentId: 'a', agentName: 'Alex', state: 'exited', startedAt,
  endedAt: null, exitCode: 0, origin: 'direct', workflowId: null, workflowName: null,
  launch: { provider: 'codex', model: 'gpt-a', effort: 'high' }, tokens: { inputTokens: 90, cachedInputTokens: 45, outputTokens: 10 } };
const call: ModelCall = { purpose: 'manager', agentId: 'm', agentName: 'Mila', provider: 'codex', startedAt, durationMs: 200,
  completed: true, model: 'gpt-a', projectId: 'p', tokens: run.tokens };
const calls: ModelCall[] = [call, { ...call, purpose: 'design', agentId: 'd', provider: 'claude', agentName: 'Ana', cardId: 'c1' },
  { purpose: 'planning', startedAt, durationMs: 50, completed: false }];
describe('personal token shares', () => {
  it('counts launches and separate requests once, keeping the card as a separate dimension', () => {
    const events = shareEvents([run], calls, now, 7, null);
    expect(usageShares(events, 'area', {})).toMatchObject({ total: 300, missing: 1 });
    expect(usageShares(events, 'provider', { area: 'design', card: 'c1' })).toMatchObject({ total: 100, rows: [{ key: 'claude' }] });
    expect(usageShares(events, 'area', { provider: 'codex' })).toMatchObject({ total: 200, rows: [{ key: 'cards' }, { key: 'manager' }] });
    expect(usageShares(events, 'area', { provider: '' })).toMatchObject({ total: 0, missing: 1 });
  });
  it('classifies by the actual launch, not the usual role of the selected profile', () => {
    const events = shareEvents([{ ...run, role: 'management' }, { ...run, role: 'coding', review: true }], [], now, 7, null);
    expect(events.map(event => event.area)).toEqual(['cards', 'review']);
  });
  it('uses the recorded filter fields, never filling missing properties from the current configuration', () => {
    expect(matchingCalls(calls, { provider: 'codex', agent: 'm', model: 'gpt-a', project: 'p' })).toEqual([call]);
    expect(matchingCalls(calls, { card: 'c1' })).toEqual([calls[1]]);
    expect(matchingCalls(calls, { provider: '' })).toEqual([calls[2]]);
    expect(matchingCalls(calls, { effort: 'high' })).toEqual([]);
  });
  it('uses the selected dates and retains real zeroes without making up a percentage', () => {
    const day = barKey(new Date(startedAt), now, 7);
    const events = shareEvents([], [{ ...call, startedAt: new Date(now + 2).toISOString() },
      { ...call, startedAt: new Date(now - 86400000).toISOString() },
      { ...call, tokens: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } }], now, 7, day);
    expect(usageShares(events, 'area', {})).toMatchObject({ total: 0, missing: 0, rows: [{ measured: 1 }] });
  });
  it('drills down to one provider and uses its measured tokens as the next denominator', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div'), root = createRoot(container);
    onTestFinished(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
    act(() => root.render(<UsageShares runs={[run]} calls={calls} now={now} period={7} day={null} />));
    const select = container.querySelector('select')!;
    act(() => { select.value = 'provider'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    const codex = Array.from(container.querySelectorAll<HTMLButtonElement>('.usage-share')).find(button => button.textContent?.includes('Codex'));
    act(() => codex!.click());
    expect(container.querySelectorAll('.usage-share')).toHaveLength(2);
    expect(Array.from(container.querySelectorAll('b'), b => b.textContent?.replace(/\s/g, ''))).toEqual(['50%', '50%']);
    act(() => container.querySelector<HTMLButtonElement>('.share-filters button')!.click());
    expect(container.querySelectorAll('.usage-share')).toHaveLength(3);
  });
});
