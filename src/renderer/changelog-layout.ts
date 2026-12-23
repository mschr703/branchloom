import { languageLocale, type LanguagePreference } from './language';
import type { ChangelogAgentRun, ChangelogCommit, ChangelogPushReceipt, ProjectChangelog } from '../shared/changelog';

export const cardLabel = (id: string) => '#' + id.slice(0, 6);
export const shortTime = (at: string | number, language: LanguagePreference = 'de') => new Date(at).toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' });
export const shortDay = (at: number, language: LanguagePreference = 'de') => new Date(at).toLocaleDateString(languageLocale(language), { day: '2-digit', month: '2-digit' });
export const fullTime = (at: string | number, language: LanguagePreference = 'de') => new Date(at).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'medium' });

type GitPoint = { at: number; commit: ChangelogCommit; push?: never } | { at: number; push: ChangelogPushReceipt; commit?: never };
export type HistoryDetail = { kind: 'run'; run: ChangelogAgentRun } | { kind: 'commit'; commit: ChangelogCommit }
  | { kind: 'push'; push: ChangelogPushReceipt } | { kind: 'group'; points: GitPoint[] };

const minute = 60_000;
const clamp = (x: number, max: number) => Math.max(0, Math.min(x, max));

export function agentLanes(runs: ChangelogAgentRun[]) {
  const lanes = new Map<string, ChangelogAgentRun[]>();
  for (const run of runs) {
    // A renamed profile may have two different recorded launch names.
    const key = JSON.stringify([run.agentId, run.agentName]);
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key)!.push(run);
  }
  return [...lanes].sort(([a], [b]) => a.localeCompare(b)).map(([key, entries]) => ({ key, name: entries[0]!.agentName, runs: entries,
    active: entries.filter((run) => run.state === 'running') }));
}

/** Fit all visible observations. A running interval ends at the sampled time, never at the wall clock. */
export function timelineScale(result: ProjectChangelog, runs: ChangelogAgentRun[], commits: ChangelogCommit[], width: number) {
  const since = Date.parse(result.since);
  const until = Math.min(Date.parse(result.until), Date.parse(result.checkedAt));
  const points: GitPoint[] = [
    ...commits.map((commit) => ({ at: Date.parse(commit.committedAt), commit })),
    ...(result.pushReceipts ?? []).map((push) => ({ at: Date.parse(push.pushedAt), push })),
  ].filter(({ at }) => at >= since && at <= until).sort((a, b) => a.at - b.at);
  const times = [...points.map((point) => point.at), ...runs.flatMap((run) =>
    [Date.parse(run.startedAt), run.state === 'running' ? until : Date.parse(run.endedAt ?? run.startedAt)])].filter(Number.isFinite);
  const first = times.length ? Math.max(since, Math.min(...times)) : since;
  const last = times.length ? Math.min(until, Math.max(...times)) : until;
  const count = Math.max(2, Math.min(7, Math.floor(width / 106)));
  const span = Math.max(last - first, 5 * minute);
  const step = ([1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320].find((n) => n * minute * count >= span) ?? 10080) * minute;
  const rounded = Math.floor(first / step) * step;
  const start = Math.max(since, Math.min(rounded, last - 5 * minute));
  const end = Math.max(start + minute, last);
  const x = (at: number) => clamp((at - start) / (end - start), 1) * width;
  const ticks = [start];
  // The end has its own mark. One more within its last minute would show the same time twice.
  for (let t = rounded + step; t <= end - minute; t += step) {
    const minGap = new Date(start).toDateString() === new Date(end).toDateString() ? 70 : 124;
    if (x(t) - x(ticks.at(-1)!) > minGap && width - x(t) > minGap) ticks.push(t);
  }
  ticks.push(end);
  return { start, end, ticks, width, x, points };
}

type Scale = ReturnType<typeof timelineScale>;

/** Reserve readable space for each identifier, even when the recorded interval is just seconds.
 * The coloured segment always uses the true coordinates. Only labels take extra space. */
export function placeRuns(runs: ChangelogAgentRun[], scale: Scale) {
  const ends: number[] = [];
  return [...runs].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).map((run) => {
    const start = scale.x(Date.parse(run.startedAt));
    const end = run.state === 'running' ? scale.width : scale.x(Date.parse(run.endedAt ?? run.startedAt));
    const span = Math.max(0, end - start);
    const width = Math.min(scale.width, Math.max(span, scale.width < 650 ? 112 : 157));
    const left = Math.min(start, scale.width - width);
    let row = ends.findIndex((right) => right + 5 <= left);
    if (row === -1) row = ends.length;
    ends[row] = left + width;
    return { run, row, left, width, offset: start - left, span };
  });
}

export function groupGitPoints(scale: Scale) {
  const groups: { center: number; points: GitPoint[] }[] = [];
  for (const point of scale.points) {
    const center = 17 + clamp(scale.x(point.at) - 17, scale.width - 34);
    const last = groups.at(-1);
    if (last && center - last.center < 37) last.points.push(point);
    else groups.push({ center, points: [point] });
  }
  return groups;
}
