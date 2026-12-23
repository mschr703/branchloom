import { describe, expect, it } from 'vitest';
import type { ChangelogAgentRun, ProjectChangelog } from '../../src/shared/changelog';
import { agentLanes, groupGitPoints, placeRuns, timelineScale } from '../../src/renderer/changelog-layout';

const report: ProjectChangelog = {
  projectId: 'p', state: 'ready', scope: 'head', period: 'day', since: '2026-03-20T08:00:00Z',
  until: '2026-03-21T08:00:00Z', checkedAt: '2026-03-21T08:00:00Z', head: 'a'.repeat(40),
  commits: [], checkedWorktrees: 0, agentRuns: [], agentRunTotal: 0, cardEvents: [], cardEventTotal: 0, issues: [],
  qaObservations: [], qaTotal: 0, integrationReceipts: [], integrationTotal: 0, reviewActivity: [], reviewTotal: 0, moreAvailable: false,
};
const run: ChangelogAgentRun = { id: 'one', agentId: 'p-1', agentName: 'Mira', cardId: 'abcdef-123', cardTitle: 'Ansicht',
  state: 'exited', origin: 'direct', startedAt: '2026-03-21T07:59:50Z', endedAt: '2026-03-21T07:59:53Z', exitCode: 0 };

describe('project history timeline', () => {
  it('distinguishes overlapping sessions, clips at the period boundary and keeps a short run short', () => {
    const active: ChangelogAgentRun = { ...run, id: 'two', startedAt: '2026-03-19T13:00:00Z', state: 'running', endedAt: null, exitCode: null };
    const scale = timelineScale(report, [run, active], [], 320);
    const [long, brief] = placeRuns([run, active], scale);
    expect(long).toMatchObject({ left: 0, span: 320 });
    expect(brief!.row).not.toBe(long!.row);
    expect(brief!.width + brief!.left).toBeLessThanOrEqual(320);
    expect(brief!.span).toBeCloseTo(320 * 3 / 86400, 5);
    expect(brief!.left + brief!.offset).toBeCloseTo(320 * (1 - 10 / 86400));
  });

  it('never prints the same minute twice at the end of the scale', () => {
    const minutes = (start: string, end: string) => timelineScale(report, [{ ...run, startedAt: start, endedAt: end }], [], 820)
      .ticks.map(at => new Date(at).toISOString().slice(11, 16));
    // The run ends 45 seconds after a full minute, so that mark and the end would both read 07:32.
    expect(minutes('2026-03-21T07:28:10Z', '2026-03-21T07:32:45Z')).toEqual(['07:27', '07:29', '07:30', '07:31', '07:32']);
    expect(minutes('2026-03-21T07:27:00Z', '2026-03-21T07:33:00Z')).toEqual(['07:27', '07:28', '07:29', '07:30', '07:31', '07:32', '07:33']);
  });

  it('keeps distinct profiles with identical labels and renamed runs separate', () => {
    const second = { ...run, id: 'two', agentId: 'p-2' };
    const old = { ...run, id: 'three', agentName: 'Früherer Name' };
    const lanes = agentLanes([run, second, old, { ...run, id: 'four' }]);
    expect(lanes).toHaveLength(3);
    expect(lanes.find((lane) => lane.runs.includes(run))?.runs.map((r) => r.id)).toEqual(['one', 'four']);
  });

  it('keeps a simultaneous push and commit separately inspectable in the same narrow hit target', () => {
    const hash = report.head!;
    const push = { hash, pushedAt: run.startedAt, targetRef: 'origin/main' };
    const commit = { hash, subject: 'Stadtplan', committedAt: run.startedAt };
    const scale = timelineScale({ ...report, pushReceipts: [push] }, [], [commit], 310);
    expect(groupGitPoints(scale)).toMatchObject([{ points: [{ commit }, { push }] }]);
  });
});
