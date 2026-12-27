// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import type { AgentFeed } from '../../src/renderer/use-agent-feed';
import { ManagerPulse } from '../../src/renderer/components/ManagerPulse';
import { acceptsNotice, eventEvidence, groupUpdates, noticeKey } from '../../src/renderer/manager-pulse';

const target = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'alice' };
const local: AgentFeedItem = {
  source: 'local', projectId: 'p', cardId: 'card', sessionId: 's', id: 'local:s', cardTitle: 'CSV import',
  agentName: 'Ada', state: 'finished', label: 'Process exited', at: '2026-03-16T08:30:00Z',
  report: 'PRIVATE report', detail: 'PRIVATE detail',
};
const team: AgentFeedItem = {
  source: 'team', projectId: 'p', cardId: 'team-card', id: 'team:t', runId: 't', cardTitle: 'Shared work',
  agentName: 'Kim', state: 'finished', label: 'Success reported', at: local.at,
};
const start: AgentFeedItem = { ...local, state: 'running', label: 'Running', report: undefined };
const question = { ...start, questionId: 'q', label: 'Open question' };
const workspace = () => ({
  member: { workspaceId: 'ws', id: 'alice', role: 'viewer' },
  projects: [{ id: 'p', archived: false }],
});

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamWorkspace: vi.fn(async () => workspace()),
    listTeamTopicMutes: vi.fn(async (): Promise<string[]> => []),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'ws', initiative: 'attentive' })),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn();
  const work = vi.fn(), result = vi.fn();
  const card = vi.fn();
  const pulse: NonNullable<AgentFeed['pulse']> = {
    key: 'p', team: target, level: 'balanced', choose: vi.fn(), temporary: false,
  };
  onTestFinished(() => { act(() => root.unmount()); vi.unstubAllGlobals(); vi.useRealTimers(); });
  return {
    api, host, pulse, open, work, result, card,
    render: (items: AgentFeedItem[], extra: Partial<AgentFeed> = {}, hidden = false) => act(async () => {
      const feed: AgentFeed = { items, evidence: [], fresh: new Set(items.map(item => item.id)),
        unread: items.length, since: '', loading: false, unavailable: false, partial: false, pulse, ...extra };
      root.render(<ManagerPulse feed={feed} language="en" hidden={hidden} onOpen={open} onWork={work} onResult={result} onCard={card} />);
    }),
    tick: (ms = 1200) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }),
  };
}

it('uses evidence to separate questions, problems, results and activity, independent of text or heartbeats', () => {
  const events = [question, { ...local, checkFailed: true }, local, team, start, { ...local, superseded: true }];
  expect(events.filter(row => acceptsNotice(row, 'quiet'))).toEqual(events.slice(0, 2));
  expect(events.filter(row => acceptsNotice(row, 'balanced'))).toEqual(events.slice(0, 4));
  expect(events.filter(row => acceptsNotice(row, 'live'))).toEqual(events.slice(0, 5));
  expect(noticeKey({ ...start, at: 'later', label: 'Läuft' })).toBe(noticeKey(start));
  expect(noticeKey({ ...local, qaReportId: 'second' })).not.toBe(noticeKey(local));
  expect(noticeKey(question)).not.toBe(noticeKey(start));
  const same = { ...team, cardId: local.cardId };
  const duplicateTitle = { ...team, id: 'other', cardTitle: local.cardTitle };
  expect(groupUpdates([same, question, same, duplicateTitle, { ...local, superseded: true }]))
    .toEqual([[question, same], [duplicateTitle]]);
});

it('notifies once for newly linked QA even when the previous failure stays the action target', async () => {
  const f = setup();
  const failed = { ...local, qaReportId: 'failed', checkFailed: true, checks: 'PRIVATE check' };
  const other = { ...failed, qaReportIds: ['failed', 'passed'] };
  expect(eventEvidence({ ...failed, qaReportIds: ['failed'] })).toBe(failed.qaReportId);
  expect(noticeKey(other)).not.toBe(noticeKey(failed));
  expect(noticeKey(other)).not.toContain('PRIVATE');
  await f.render([failed]);
  await f.render([other]);
  await f.tick();
  expect(f.host.textContent).toContain(local.cardTitle);
  expect(f.host.textContent).not.toContain('PRIVATE');
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-close')!.click());
  await f.render([{ ...other, checks: 'Localized summary' }]);
  await f.tick();
  expect(f.host.textContent).toBe('');
});

it('distinguishes a later team review from the same success without replaying on relabeling', async () => {
  const f = setup();
  const reviewMovedAt = '2026-03-16T08:40:00.000Z';
  const moved = { ...team, at: reviewMovedAt, reviewMovedAt, detail: 'Moved to review' };
  expect(eventEvidence(moved)).toBe(reviewMovedAt);
  expect(noticeKey(moved)).not.toBe(noticeKey(team));
  expect(noticeKey(moved)).not.toContain(moved.detail);
  await f.render([team]);
  await f.render([moved]);
  await f.tick();
  expect(f.host.textContent).toContain(team.cardTitle);
  expect(f.api.listTeamTopicMutes).toHaveBeenCalledExactlyOnceWith(target);
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-close')!.click());
  await f.render([{ ...moved, detail: 'In Review verschoben' }]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  expect(f.api.listTeamTopicMutes).toHaveBeenCalledTimes(1);
});

it('seeds silently, groups a burst, opens without marking read and does not replay dismissed notices', async () => {
  const f = setup();
  const another = { ...local, id: 'other', cardId: 'another', cardTitle: 'Export' };
  await f.render([start]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.render([question]);
  await f.tick(300);
  await f.render([local, another]);
  await f.tick(1000);
  expect(f.host.textContent).toBe('');
  await f.tick();
  expect(f.host.querySelectorAll('aside')).toHaveLength(1);
  expect(f.host.textContent).toMatch(/CSV import.*Export/);
  expect(f.host.textContent).not.toMatch(/PRIVATE|has a question|Request a change/);
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-open')!.click());
  expect(f.open).toHaveBeenCalledOnce();
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-close')!.click());
  await f.render([{ ...local, label: 'Prozess beendet' }, another]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  expect(f.api.teamWorkspace).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('respects quiet mode, hides while chatting and expires without replaying on an identical poll', async () => {
  const f = setup();
  f.pulse.level = 'quiet';
  await f.render([]);
  await f.render([local]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.render([question], {}, true);
  await f.render([question]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  const second = { ...question, questionId: 'again' };
  await f.render([second]);
  await f.tick();
  expect(f.host.textContent).toContain('Ada has a question.');
  expect(f.host.querySelector('.manager-pulse-revise')).toBeNull();
  await f.tick(10_000);
  await f.render([second]);
  await f.tick();
  expect(f.host.textContent).toBe('');
});

it('links only one verified finished run to its result and keeps private details out of the notice', async () => {
  const f = setup();
  await f.render([start]);
  await f.render([local]);
  await f.tick();
  expect(f.host.textContent).not.toContain('PRIVATE');
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-result')!.click());
  expect(f.result).toHaveBeenCalledExactlyOnceWith(local);
  expect(f.host.querySelector('.manager-pulse')).toBeNull();
  await f.render([{ ...local, id: 'hidden', canOpenCard: false }]);
  await f.tick();
  expect(f.host.querySelector('.manager-pulse-result')).toBeNull();
});

it('offers a precise follow-up for a single verified target without projecting local text into the notice', async () => {
  const f = setup();
  await f.render([]);
  await f.render([local]);
  await f.tick();
  expect(f.host.textContent).toContain('Ada submitted a report.');
  expect(f.host.textContent).not.toContain('PRIVATE');
  act(() => f.host.querySelector<HTMLButtonElement>('.manager-pulse-revise')!.click());
  expect(f.work).toHaveBeenCalledExactlyOnceWith(local, 'revise');
  expect(f.open).not.toHaveBeenCalled();
  await f.render([{ ...local, id: 'old', canOpenCard: false }]);
  await f.tick();
  expect(f.host.querySelector('.manager-pulse-revise')).toBeNull();
  await f.render([team, { ...local, cardId: team.cardId, id: 'same-card' }]);
  await f.tick();
  expect(f.host.querySelectorAll('.manager-pulse-line')).toHaveLength(1);
  expect(f.host.querySelector('.manager-pulse-revise')).toBeNull();
});

it('says when a run at its usage limit goes on, and leads to its card instead of asking for a change', async () => {
  const f = setup();
  const held: AgentFeedItem = { ...local, state: 'stopped', label: 'Usage limit reached', limit: 'Continues at 14:22', report: undefined };
  await f.render([]);
  await f.render([held]);
  await f.tick();
  const line = f.host.querySelector('.manager-pulse-line')!;
  expect([...line.children].map(part => part.textContent)).toEqual(['Ada · Usage limit reached', 'Continues at 14:22', 'CSV import']);
  expect(f.host.textContent).not.toMatch(/Request a change|PRIVATE/);
  act(() => [...f.host.querySelectorAll('button')].find(button => button.textContent === 'Open card')!.click());
  expect(f.card).toHaveBeenCalledExactlyOnceWith('card');
  expect(f.work).not.toHaveBeenCalled();
  // The card opens below the notice.
  expect(f.host.querySelector('.manager-pulse')).toBeNull();
  await f.render([{ ...held, id: 'archived', canOpenCard: false }]);
  await f.tick();
  expect(f.host.textContent).toContain('Continues at 14:22');
  expect(f.host.textContent).not.toContain('Open card');
});

it('uses only fresh progress on the exact live run, even after its start was read, at most once per minute', async () => {
  const f = setup();
  f.pulse.level = 'live';
  const progress = (kind: 'file-change' | 'turn-completed' | 'command-finished', cardId = local.cardId) => ({
    fresh: new Set<string>(), unread: 0, evidence: [{
      projectId: local.projectId, sessionId: local.sessionId!, cardId, launch: null, linkedQa: [],
      finalMessage: 'PRIVATE', recentEvents: [{ at: new Date().toISOString(), kind,
        result: kind === 'turn-completed' ? null : 'completed' as const, fileCount: 1 }],
    }],
  });
  await f.render([start], progress('file-change'));
  await f.tick();
  await f.render([start], progress('file-change', 'other-card'));
  await f.tick();
  await f.render([start], progress('command-finished'));
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.render([start], progress('file-change'));
  await f.tick();
  expect(f.host.textContent).toContain('Ada reported file changes.');
  expect(f.host.textContent).not.toContain('PRIVATE');
  await f.tick(10_000);
  await f.render([start], progress('file-change'));
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.tick(60_000);
  const next = progress('turn-completed');
  await f.render([start], next);
  await f.tick();
  expect(f.host.textContent).toContain('Ada finished a turn.');
  await f.tick(70_000);
  await f.render([start], next);
  await f.tick();
  expect(f.host.textContent).toBe('');
  expect(f.api.teamWorkspace).not.toHaveBeenCalled();
});

it('drops read events, superseded results and pending work across a project switch', async () => {
  const f = setup();
  await f.render([]);
  await f.render([question], { fresh: new Set() });
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.render([local]);
  await f.render([{ ...local, superseded: true }]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  await f.render([question]);
  await f.render([local], { pulse: { ...f.pulse, key: 'other' } });
  await f.tick();
  expect(f.host.textContent).toBe('');
});

it('waits for the initial authorized team page, checks topic mutes and clears live notices on access loss', async () => {
  const f = setup();
  const denied = { pulse: { ...f.pulse, team: undefined } };
  await f.render([], { ...denied, loading: true });
  await f.render([team]);
  await f.tick();
  expect(f.api.listTeamTopicMutes).not.toHaveBeenCalled();
  const muted = { ...team, id: 'muted', cardId: 'silent', cardTitle: 'Hidden' };
  const newRun = { ...team, id: 'new', cardTitle: 'New result' };
  f.api.listTeamTopicMutes.mockResolvedValue(['silent']);
  await f.render([team, muted, newRun]);
  await f.tick();
  expect(f.api.listTeamTopicMutes).toHaveBeenCalledExactlyOnceWith(target);
  expect(f.host.textContent).toContain('New result');
  expect(f.host.textContent).not.toMatch(/Hidden|Shared work/);
  f.api.listTeamTopicMutes.mockResolvedValue([]);
  await f.render([team, muted, newRun, local]);
  await f.tick();
  expect(f.host.textContent).toContain('CSV import');
  expect(f.host.textContent).not.toContain('Hidden');
  await f.render([], { ...denied, unavailable: true });
  expect(f.host.textContent).toBe('');
  await f.render([newRun]);
  await f.tick();
  expect(f.host.textContent).toBe('');
});

it('does not show team notices on reader changes, failed preferences, reduced initiative or late responses', async () => {
  const f = setup();
  await f.render([]);
  f.api.teamWorkspace.mockResolvedValueOnce(workspace()).mockResolvedValueOnce({
    ...workspace(), member: { ...workspace().member, id: 'bob' },
  });
  await f.render([team]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  f.api.listTeamTopicMutes.mockRejectedValueOnce(Error('failed'));
  await f.render([{ ...team, id: 'next' }]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  f.api.teamManagerSettings.mockResolvedValueOnce({ workspaceId: 'ws', initiative: 'quiet' });
  await f.render([{ ...team, id: 'restricted' }]);
  await f.tick();
  expect(f.host.textContent).toBe('');
  let release!: (v: string[]) => void;
  f.api.listTeamTopicMutes.mockReturnValueOnce(new Promise(done => { release = done; }));
  await f.render([{ ...team, id: 'late' }]);
  await f.tick();
  await f.render([], { unavailable: true });
  await act(async () => { release([]); });
  expect(f.host.textContent).toBe('');
});

it('tells about an agent that does not get on like about a question, once for every time', async () => {
  const stuck = { ...start, label: 'Has gone quiet', stuck: { since: local.at, text: 'Nothing new has come from it since 08:30.' } };
  expect(acceptsNotice(stuck, 'quiet')).toBe(true);
  expect(noticeKey(stuck)).not.toBe(noticeKey(start));
  expect(noticeKey({ ...stuck, at: 'later' })).toBe(noticeKey(stuck));
  expect(noticeKey({ ...stuck, stuck: { ...stuck.stuck, since: 'later' } })).not.toBe(noticeKey(stuck));
  const f = setup();
  await f.render([start]);
  await f.render([stuck]);
  await f.tick();
  expect(f.host.textContent).toContain('Has gone quiet');
  expect(f.host.textContent).toContain('Nothing new has come from it since 08:30.');
  // There is no result to talk about, only the card.
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.manager-pulse-revise')!.click(); });
  expect(f.card).toHaveBeenCalledWith('card');
  expect(f.work).not.toHaveBeenCalled();
});
