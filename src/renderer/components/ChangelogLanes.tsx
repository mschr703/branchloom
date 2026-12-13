import { AgentIdentity } from './AgentIdentity';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, CircleStop, GitBranch, TriangleAlert } from 'lucide-react';
import type { ChangelogAgentRun, ProjectChangelog } from '../../shared/changelog';
import { agentLanes, cardLabel, fullTime, groupGitPoints, placeRuns, shortDay, shortTime, timelineScale, type HistoryDetail } from '../changelog-layout';
import './changelog-lanes.css';

type Props = {
  result: ProjectChangelog; agentName: string; gitAuthor: string;
  onDetail: (value: HistoryDetail) => void;
};

function agentState(runs: ChangelogAgentRun[], active: ChangelogAgentRun[]) {
  if (active.length > 1) return active.length + ' Läufe aktiv';
  if (active.length) return 'Läuft seit ' + shortTime(active[0]!.startedAt);
  const last = runs[0]!;
  const label = last.state === 'stopped' ? 'Gestoppt' : last.state === 'failed' || (last.exitCode ?? 0) !== 0 ? 'Fehler' : 'Beendet';
  return last.endedAt ? label + ' um ' + shortTime(last.endedAt) : 'Endzeit fehlt';
}

function describe(run: ChangelogAgentRun) {
  const end = run.state === 'running' ? 'läuft' : run.endedAt ? fullTime(run.endedAt) : 'Endzeit fehlt';
  return `${run.agentName} · ${cardLabel(run.cardId)} ${run.cardTitle}\n${fullTime(run.startedAt)} – ${end}`;
}

export function ChangelogLanes({ result, agentName, gitAuthor, onDetail }: Props) {
  const axis = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useLayoutEffect(() => {
    const node = axis.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const measure = () => { if (node.clientWidth) setWidth(node.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  const lanes = agentLanes(result.agentRuns).map((lane, index) => ({ ...lane, tone: index % 5 }))
    .filter((lane) => !agentName || lane.name === agentName);
  const commits = result.commits.filter((commit) => !gitAuthor || commit.authorName === gitAuthor);
  const scale = timelineScale(result, lanes.flatMap((lane) => lane.runs), commits, width);
  const git = groupGitPoints(scale);
  const sameDay = new Date(scale.start).toDateString() === new Date(scale.end).toDateString();
  const live = lanes.some((lane) => lane.active.length);
  const position = (px: number) => (px / width * 100) + '%';
  const ticks = scale.ticks.map((at) => <span key={at} style={{ left: position(scale.x(at)) }} />);
  return <section className="changelog-lanes" aria-label="Agentenläufe und Git nach Uhrzeit">
    <div className="cl-axis">
      <span>{sameDay ? new Date(scale.start).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' }) : 'Zeitraum'}</span>
      <div className="cl-clock" ref={axis}>{scale.ticks.map((at, index) =>
        <time key={at} title={fullTime(at)} dateTime={new Date(at).toISOString()}
          className={index === 0 ? 'first' : at === scale.end ? (live ? 'last live' : 'last') : undefined}
          style={{ left: position(scale.x(at)) }}>{!sameDay && <span>{shortDay(at)} </span>}{shortTime(at)}</time>)}</div>
    </div>
    {lanes.length ? lanes.map(({ key, name, runs, active, tone }) => {
      const blocks = placeRuns(runs, scale);
      const rows = 1 + Math.max(...blocks.map(({ row }) => row));
      const open = expanded.has(key);
      const shown = open ? rows : Math.min(rows, 3);
      return <div key={key} className={`cl-lane cl-tone-${tone}`}>
        <div className="cl-person">
          <div><strong><AgentIdentity agentId={runs[0]?.agentId} sessionId={runs[0]?.id} name={name} /></strong>
            <small className={active.length ? 'active' : ''} title={describe(active[0] ?? runs[0]!)}>
              {agentState(runs, active)}</small></div>
        </div>
        <div className="cl-track" style={{ minHeight: 18 + shown * 33 }}>
          <div aria-hidden="true" className="cl-guides">{ticks}</div>
          {blocks.filter(({ row }) => row < shown).map(({ run, row, left, width: w, offset, span }) =>
            <button type="button" data-run={run.id} key={run.id} onClick={() => onDetail({ kind: 'run', run })}
              title={describe(run)} aria-label={describe(run)}
              className={`cl-run${run.state === 'running' ? ' active' : ''}${span < w ? ' brief' : ''}`}
              style={{ left: position(left), width: position(w), top: 9 + row * 33 }}>
              <span className="cl-interval" style={{ left: (offset / w * 100) + '%', width: (span / w * 100) + '%' }} />
              <span className="cl-number">{cardLabel(run.cardId)}</span>
              <span className="cl-task">{run.cardTitle}</span>
              {run.state === 'failed' || (run.exitCode ?? 0) !== 0 ? <TriangleAlert size={13} aria-label="Fehler" />
                : run.state === 'stopped' ? <CircleStop size={13} aria-label="Gestoppt" /> : null}
              {run.endedAt && w >= Math.min(290, 126 + run.cardTitle.length * 6.3) ? <time dateTime={run.endedAt}>{shortTime(run.endedAt)}</time> : null}
            </button>)}
        </div>
        {rows > 3 && <button className="cl-more" type="button" aria-expanded={open} onClick={() => {
          const next = new Set(expanded);
          if (open) next.delete(key);
          else next.add(key);
          setExpanded(next);
        }}>
          {open ? 'Weniger anzeigen' : 'Weitere Läufe einblenden'}</button>}
      </div>;
    }) : <p className="cl-empty">{agentName ? 'Keine geladenen Läufe für dieses Profil.' : 'Keine Agentenläufe im Zeitraum.'}</p>}
    <div className="cl-lane cl-git">
      <div className="cl-person"><GitBranch size={19} aria-hidden="true" /><strong>Git</strong></div>
      {git.length ? <div className="cl-track">
        <div aria-hidden="true" className="cl-guides">{ticks}</div>
        {git.map(({ center, points }, index) => {
          const first = points[0]!;
          const pushes = points.filter(({ push }) => push);
          const isGroup = points.length > 1;
          const space = (git[index + 1]?.center ?? width + 10) - center;
          const push = first.push;
          const summary = points.map(({ at, push, commit }) =>
            fullTime(at) + ' · ' + (push ? 'Push auf ' + push.targetRef : commit.subject)).join('\n');
          return <button key={center} type="button" style={{ left: position(center) }} className="cl-point"
            data-cluster={isGroup || undefined} data-point={isGroup ? undefined : first.commit?.hash}
            data-push={isGroup ? undefined : push?.hash} title={summary} aria-label={summary}
            onClick={() => onDetail(isGroup ? { kind: 'group', points } : push ? { kind: 'push', push } : { kind: 'commit', commit: first.commit! })}>
            {isGroup || push ? <span className="cl-point-label">
              {pushes.length > 0 && <ArrowUp size={13} />}
              {isGroup ? points.length : space > 65 ? 'Push' : null}
              {!isGroup && space > 105 && <time>{shortTime(first.at)}</time>}
            </span> : <span className="cl-node" />}
          </button>;
        })}
      </div> : <span className="cl-empty">{result.state === 'no-repository' ? 'Kein Git-Repository' : 'Keine Git-Einträge im Zeitraum'}</span>}
    </div>
    {result.state === 'ready' && !result.pushReceipts && <small>Lokales Push-Protokoll nicht verfügbar.</small>}
    {result.morePushesAvailable && <small>Es werden nur die jüngsten Pushes angezeigt.</small>}
  </section>;
}
