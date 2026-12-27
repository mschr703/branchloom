import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { deferTasks, missingTasks, taskLayers, taskRoles, TASK_RESULT_LIMIT, TASK_TEST_LIMIT, type TaskNode } from '../../shared/idea-task-plan';
import { MAX_STARTER_CARDS, STARTER_TITLE } from '../../shared/starter-pack';
import { boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { taskText } from './idea-task-language';
import { planningText } from './project-planning-language';

type Props = {
  nodes: TaskNode[];
  focus: string;
  select: (key: string) => void;
  change: (nodes: TaskNode[]) => void;
};

export function IdeaTaskGraph({ nodes, focus, select, change }: Props) {
  const language = useUiLanguage(), t = taskText(language), p = planningText(language, true), b = boardLabels(language);
  const layers = taskLayers(nodes), tasks = layers.flat(), selected = tasks.find(task => task.key === focus) ?? tasks[0];
  const index = (key: string) => tasks.findIndex(task => task.key === key);
  const title = (node: TaskNode) => node.title || t('title');
  const label = (key: string) => (index(key) + 1) + '. ' + title(tasks[index(key)]!);
  const missing = missingTasks(tasks);
  const related = (node: TaskNode) => node.key === selected?.key ? 'current' : selected?.after.includes(node.key) ? 'before' :
    selected && node.after.includes(selected.key) ? 'next' : undefined;
  const patch = (node: TaskNode, edit: Partial<TaskNode>) => {
    const next = tasks.map(task => task.key === node.key ? { ...task, ...edit } : task);
    change(edit.later ? deferTasks(next) : next);
  };
  const add = () => {
    const key = crypto.randomUUID();
    change([...tasks, { key, title: '', result: '', test: '', role: 'manual', priority: 'medium', later: false, after: [] }]);
    select(key);
  };

  function editor(task: TaskNode) {
    const following = tasks.filter(node => node.after.includes(task.key));
    const peers = layers.find(layer => layer.includes(task))!, at = peers.indexOf(task);
    const swap = (other: TaskNode) => change(tasks.map(node => node === task ? other : node === other ? task : node));
    // Disallow only descendants. A task in another branch may legitimately come first.
    const descendants = new Set([task.key]);
    for (const node of tasks) if (node.after.some(key => descendants.has(key))) descendants.add(node.key);
    const candidates = tasks.filter(node => !descendants.has(node.key));
    return <aside className="itp-editor" key={task.key}>
      <div className="itp-row">
        <strong>{p('task')} {index(task.key) + 1}</strong>
        <button type="button" className="icon-button" disabled={!at} title={t('earlier')} aria-label={t('earlier')}
          onClick={() => swap(peers[at - 1]!)}><ArrowUp size={16} aria-hidden /></button>
        <button type="button" className="icon-button" disabled={at === peers.length - 1} title={t('after')} aria-label={t('after')}
          onClick={() => swap(peers[at + 1]!)}><ArrowDown size={16} aria-hidden /></button>
        <button type="button" className="icon-button" disabled={!!following.length} title={t('remove')} aria-label={t('remove')}
          onClick={() => { if (window.confirm(t('remove'))) change(tasks.filter(node => node !== task)); }}><Trash2 size={16} aria-hidden /></button>
      </div>
      <label>{t('title')}<textarea className="itp-title" rows={2} value={task.title} maxLength={STARTER_TITLE} autoFocus={!task.title}
        onChange={event => patch(task, { title: event.target.value.replace(/[\r\n]+/g, ' ') })} /></label>
      <label>{t('result')}<textarea value={task.result} rows={3} maxLength={TASK_RESULT_LIMIT}
        onChange={event => patch(task, { result: event.target.value })} /></label>
      <label>{t('test')}<textarea value={task.test} rows={3} maxLength={TASK_TEST_LIMIT}
        onChange={event => patch(task, { test: event.target.value })} /></label>
      <label>{b('priority')}<select value={task.priority} onChange={event => patch(task, { priority: event.target.value as TaskNode['priority'] })}>
        {CARD_PRIORITIES.map(({ value }) => <option key={value} value={value}>{b(value)}</option>)}
      </select></label>
      <label className="itp-check"><input type="checkbox" checked={task.later} onChange={event => patch(task, { later: event.target.checked })} />{t('later')}</label>
      {candidates.length > 0 && <fieldset><legend>{t('waits')}</legend>
        {candidates.map(node => <label key={node.key} className="itp-check">
          <input type="checkbox" checked={task.after.includes(node.key)} disabled={task.after.length >= 8 && !task.after.includes(node.key)}
            onChange={event => patch(task, { after: event.target.checked ? [...task.after, node.key] : task.after.filter(key => key !== node.key) })} />
          <bdi>{label(node.key)}{node.later && ' · ' + p('later')}</bdi></label>)}
      </fieldset>}
      {following.length > 0 && <div>{t('next')}{following.map(node => <button key={node.key} type="button" className="text-button"
        onClick={() => select(node.key)}>{label(node.key)}</button>)}</div>}
      <label>{t('role')}<select value={task.role} onChange={event => patch(task, { role: event.target.value as TaskNode['role'] })}>
        {taskRoles.map(role => <option key={role} value={role}>{role === 'manual' ? t('myself') : p(role)}</option>)}
      </select></label>
      <small>{t('roleHint')}</small>
    </aside>;
  }

  function group(heading: string, rows: TaskNode[]) {
    return rows.length > 0 && <section>
      <h3>{heading} · {rows.length}</h3>
      {rows.map(node => <div key={node.key} className="itp-node" data-link={related(node)} data-later={node.later || undefined}>
        <label><input type="checkbox" aria-label={b('select') + ' · ' + label(node.key)} checked={!node.later}
          onChange={event => patch(node, { later: !event.target.checked })} /></label>
        <button type="button" aria-pressed={node === selected} onClick={() => select(node.key)}>
          <strong>{label(node.key)}</strong>
          {node.after.length > 0 && <span>{t('waits')} {node.after.map(key => '#' + (index(key) + 1)).join(', ')}</span>}
          <small>{b(node.priority)} · {node.role === 'manual' ? t('myself') : p(node.role)}</small>
        </button>
      </div>)}
    </section>;
  }
  return <>
    <div className="itp-list">
      {tasks.length > 1 && <TaskMap layers={layers} selected={selected!} label={label} select={select} />}
      {missing.length > 0 && <div className="itp-missing" role="alert">{t('missing')}
        {missing.map(node => <button key={node.key} type="button" className="text-button"
          onClick={() => patch(node, { later: false })}>{label(node.key)}</button>)}
      </div>}
      {group(t('first'), tasks.filter(task => !task.later && !task.after.length))}
      {group(t('next'), tasks.filter(task => !task.later && task.after.length > 0))}
      {group(p('later'), tasks.filter(task => task.later))}
      <button type="button" className="text-button" disabled={tasks.length >= MAX_STARTER_CARDS} onClick={add}>
        <Plus size={16} aria-hidden />{t('add')}</button>
    </div>
    {selected && editor(selected)}
  </>;
}

/** All nodes fit the overview. The numbered list below is also the keyboard path to every node. */
function TaskMap({ layers, selected, label, select }: {
  layers: TaskNode[][]; selected: TaskNode; label: (key: string) => string; select: (key: string) => void;
}) {
  const width = Math.max(180, layers.length * 60), height = Math.max(...layers.map(layer => layer.length)) * 40 + 8;
  const points = layers.flatMap((layer, col) => layer.map((node, row) => ({
    node, x: (col + .5) * width / layers.length, y: (row + .5) * (height - 8) / layer.length + 4,
  })));
  return <svg className="itp-map" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    {points.flatMap(({ node, x, y }) => node.after.map(id => {
      const start = points.find(point => point.node.key === id)!, mid = (start.x + x) / 2;
      return <path key={node.key + '/' + id} data-linked={node === selected || id === selected.key || undefined}
        d={`M${start.x + 14} ${start.y} C${mid} ${start.y} ${mid} ${y} ${x - 16} ${y} m-5 -4 l5 4 -5 4`} />;
    }))}
    {points.map(({ node, x, y }, i) => <g key={node.key} transform={`translate(${x} ${y})`}
      data-current={node === selected || undefined} data-later={node.later || undefined} onClick={() => select(node.key)}>
      <title>{label(node.key)}</title><circle r="14" /><text dy=".35em" textAnchor="middle">{i + 1}</text>
    </g>)}
  </svg>;
}
