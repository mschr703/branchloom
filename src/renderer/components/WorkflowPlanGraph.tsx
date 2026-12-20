import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link2, LockKeyhole } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { workflowPlanAgentReady, workflowPlanLevels, type WorkflowPlanTask } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { AgentIdentity, AgentRoleMark, agentOptionLabel, agentRoleName } from './AgentIdentity';
import { draftLabels } from './workflow-draft-language';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import './workflow-plan.css';

export interface WorkflowPlanGraphProps {
  language: LanguagePreference;
  tasks: WorkflowPlanTask[];
  columns: { id: string; name: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
  status?: (task: WorkflowPlanTask) => string;
  activeStep?: (task: WorkflowPlanTask) => number | undefined;
  card?: (task: WorkflowPlanTask) => { id: string; title: string } | undefined;
  connect?: {
    can: (from: string, to: string) => boolean; add: (from: string, to: string) => void;
    edit: (from: string, to: string, insert: boolean) => void;
    full: boolean; linked: boolean; reset: number;
  };
  agents?: AgentPreset[];
}

export function WorkflowPlanGraph({ language, tasks, columns, selectedId, onSelect, status, activeStep, agents, card, connect }: WorkflowPlanGraphProps) {
  const withProfiles = !!status && !!activeStep && tasks.some(task => task.steps.some(step => step.agentId));
  const height = withProfiles ? 130 : 108;
  const vertical = height + 48;
  const t = workflowPlanLabels(language);
  const w = workflowLabels(language);
  const d = draftLabels(language);
  const marker = useId();
  const [picked, pick] = useState('');
  const connections = connect ? tasks.flatMap(to => to.after.flatMap(from =>
    to.id === selectedId || from === selectedId ? [{ from: tasks.find(item => item.id === from)!, to, key: JSON.stringify([from, to.id]) }] : [])) : [];
  const edge = connections.find(item => item.key === picked) ?? connections[0];
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(196);
  const horizontal = width + 16;
  const [armed, arm] = useState('');
  const drag = useRef<{ id: number; left: number; top: number; from: string; moved: boolean } | null>(null);
  const [end, setEnd] = useState<{ x: number; y: number; from: string } | null>(null);
  const ignoreClick = useRef(false);

  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      // Two nodes need one 16px gap and a 20px channel on either side for long links.
      if (view.clientWidth) setWidth(Math.max(144, Math.min(196, Math.floor((view.clientWidth - 56) / 2))));
    });
    observer.observe(view);
    return () => observer.disconnect();
  }, []);
  const levels = workflowPlanLevels(tasks);
  const extent = Math.max(1, ...levels.map(level => level.length)) * horizontal + 24;
  const positions = new Map(levels.flatMap((level, depth) => level.map((task, i) => [task.id, {
    x: extent / 2 + (i - (level.length - 1) / 2) * horizontal,
    y: 12 + depth * vertical,
  }] as const)));
  const selected = positions.get(selectedId);
  const source = end ? positions.get(end.from) : undefined;
  const linking = source ? end!.from : positions.has(armed) ? armed : '';
  function cancel() {
    drag.current = null; arm(''); setEnd(null);
  }
  function finish(from: string, to: string) {
    cancel();
    if (connect?.can(from, to)) connect.add(from, to);
  }
  useLayoutEffect(() => {
    cancel();
  }, [connect?.reset]);
  const taskTitle = (item: WorkflowPlanTask) => card?.(item)?.title || item.title.trim()
    || t('title') + ' ' + (tasks.indexOf(item) + 1);
  const edgeTitle = (item: WorkflowPlanTask) => {
    const title = taskTitle(item);
    const bound = card?.(item);
    const repeated = tasks.some(other => other !== item && taskTitle(other) === title);
    return repeated ? (bound ? '#' + bound.id.slice(0, 6) : t('title') + ' ' + (tasks.indexOf(item) + 1)) + ' · ' + title : title;
  };
  const afterLabel = (task: WorkflowPlanTask, omit?: string) => {
    const ids = task.after.filter(id => id !== omit);
    return [edgeTitle(task), ...(ids.length ? [t('after'), ...ids.map(id => edgeTitle(tasks.find(item => item.id === id)!))] : [t('independent')])].join(' · ');
  };
  useLayoutEffect(() => {
    if (!armed && !end) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    };
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => { document.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); };
  }, [armed, !!end]);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || !selected) return;
    if (selected.x - width / 2 < view.scrollLeft || selected.x + width / 2 > view.scrollLeft + view.clientWidth)
      view.scrollLeft = selected.x - view.clientWidth / 2;
    if (selected.y < view.scrollTop || selected.y + height > view.scrollTop + view.clientHeight)
      view.scrollTop = selected.y + height / 2 - view.clientHeight / 2;
  }, [selected?.x, selected?.y, height, width]);

  return <><div ref={viewport} className="wf-plan-graph" role="group" aria-label={t('graph')}
    onClick={event => { if (!(event.target as Element).closest('button')) cancel(); }}>
    <div style={{ width: extent, height: levels.length * vertical - 24 }}>
      <svg width="100%" height="100%" aria-hidden="true">
        <defs><marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 L8 4 L0 8Z" fill="context-stroke" />
        </marker></defs>
        {tasks.flatMap(task => task.after.map(parent => {
          const start = positions.get(parent)!;
          const end = positions.get(task.id)!;
          const bottom = start.y + height;
          const side = start.x + end.x < extent ? 12 : extent - 12;
          // Route long links outside intermediate rows so they never cross a task.
          const path = end.y - start.y > vertical
            ? `M${start.x} ${bottom} v16 H${side} V${end.y - 16} H${end.x} V${end.y - 2}`
            : `M${start.x} ${bottom} C${start.x} ${bottom + 28} ${end.x} ${end.y - 28} ${end.x} ${end.y - 2}`;
          const key = JSON.stringify([parent, task.id]);
          return <Fragment key={key}>
            <path d={path} fill="none" strokeWidth={1.75} data-picked={edge?.key === key}
              data-selected={task.id === selectedId || parent === selectedId} markerEnd={`url(#${marker})`} />
            {connect && !linking && <path d={path} className="wf-draft-wire" fill="none" stroke="transparent" strokeWidth={12}
              onClick={event => {
                if (viewport.current?.closest('fieldset:disabled')) return;
                event.stopPropagation();
                pick(key);
                onSelect(task.id);
              }} />}
          </Fragment>;
        }))}
        {source && end && <path className="wf-plan-wire" d={'M' + source.x + ' ' + (source.y + height) +
          ' L' + end.x + ' ' + end.y} fill="none" strokeWidth="2" markerEnd={'url(#' + marker + ')'} />}
      </svg>
      {levels.flat().map(task => {
        const { x, y } = positions.get(task.id)!;
        const path = task.steps.map(step => columns.find(c => c.id === step.columnId)?.name ?? w('removedColumn')).join(' → ');
        const label = taskTitle(task);
        const binding = card?.(task);
        const position = activeStep ? activeStep(task) : 0;
        const step = position === undefined ? undefined : task.steps[position];
        const assigned = step?.agentId ? agents?.find(a => a.id === step.agentId && workflowPlanAgentReady(a)) : undefined;
        const owner = !step ? '' : step.unassigned ? t('unassigned') : step.agentId
          ? assigned ? agentOptionLabel(assigned, assigned.role, language) : t('missing')
          : step.role ? agentRoleName(step.role, language) : w('manualMode');
        const detail = status?.(task);
        const pending = activeStep ? step?.requireApproval : task.steps.some(s => s.requireApproval);
        const after = task.after.map(id => taskTitle(tasks.find(item => item.id === id)!)).join(', ');
        const target = !!linking && connect?.can(linking, task.id);
        return <Fragment key={task.id}><button type="button" className="wf-plan-node" data-plan-node={task.id}
          aria-pressed={selectedId === task.id} data-link={linking ? target ? 'target' : task.id === linking ? 'source' : 'off' : undefined}
          disabled={!!linking && !target && task.id !== linking}
          onClick={() => linking ? finish(linking, task.id) : onSelect(task.id)}
          style={{ left: x - width / 2, top: y, width, height }} title={[label, path, detail, owner, after && t('after') + ' ' + after].filter(Boolean).join('\n')}>
          <strong>{label}</strong>
          <span>{binding ? '#' + binding.id.slice(0, 6) + ' · ' : ''}{path}</span>
          {withProfiles && step && <small className="wf-plan-assignee">
            {assigned ? <AgentIdentity agent={assigned} /> : <span>{owner}</span>}
          </small>}
          <small>{pending && <LockKeyhole size={13} aria-label={w('beforeStart')} />}
            {!status && assigned ? <AgentIdentity agent={assigned} /> : <>
              {!status && step?.role && !step.agentId && <AgentRoleMark role={step.role} />}
              <span>{detail ?? owner}</span>
            </>}</small>
        </button>
        {connect && tasks.length > 1 && <button type="button" className="wf-plan-port"
          style={{ left: x - 14, top: y + height - 12 }} data-port={task.id}
          aria-pressed={linking === task.id} aria-label={t('link') + ' · ' + label} title={t('link')}
          onClick={event => {
            if (ignoreClick.current && event.detail) { ignoreClick.current = false; return; }
            arm(armed === task.id ? '' : task.id);
          }}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            ignoreClick.current = false;
            drag.current = { id: event.pointerId, left: event.clientX, top: event.clientY, from: task.id, moved: false };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId) return;
            if (!start.moved && Math.hypot(event.clientX - start.left, event.clientY - start.top) < 6) return;
            start.moved = true;
            const area = event.currentTarget.parentElement!.getBoundingClientRect();
            setEnd({ x: event.clientX - area.left, y: event.clientY - area.top, from: start.from });
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={() => { if (drag.current) cancel(); }}
          onPointerUp={event => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId) return;
            drag.current = null;
            if (!start.moved) return;
            ignoreClick.current = true;
            const match = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-plan-node]');
            finish(start.from, match && viewport.current?.contains(match) ? match.dataset.planNode ?? '' : '');
          }}><Link2 size={14} aria-hidden /></button>}
        </Fragment>;
      })}
    </div>
  </div>
  {linking && <div className="wf-plan-tools" role="status"><small>{t('linkTarget')}</small>
    <button className="text-button" type="button" onClick={cancel}>{w('cancel')}</button></div>}
  {connect && edge && !linking && <div className="wf-draft-links">
    <label>{d('connections')}
      <select value={edge.key} title={edgeTitle(edge.from) + ' → ' + edgeTitle(edge.to)} onChange={event => pick(event.target.value)}>
        {connections.map(item => <option key={item.key} value={item.key}>
          {edgeTitle(item.from)} → {edgeTitle(item.to)}
        </option>)}
      </select>
    </label>
    <p aria-live="polite"><bdi>{afterLabel(edge.to)}</bdi></p>
    <div className="wf-plan-tools">
      <button type="button" className="text-button" disabled={connect.full}
        onClick={() => connect.edit(edge.from.id, edge.to.id, true)}>{d('insert')}</button>
      <button type="button" className="text-button"
        onClick={() => connect.edit(edge.from.id, edge.to.id, false)}>{d('disconnect')}</button>
    </div>
    <small>{d('remaining')} · <bdi>{afterLabel(edge.to, edge.from.id)}</bdi>{connect.linked && ' · ' + d('unchanged')}</small>
  </div>}</>;
}
