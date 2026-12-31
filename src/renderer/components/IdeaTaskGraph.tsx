import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, List, Plus, Trash2, Undo2 } from 'lucide-react';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { deferTasks, missingTasks, taskLayers, taskTitleKey, taskRoles, TASK_BATCH_LIMIT, TASK_RESULT_LIMIT, TASK_TEST_LIMIT, type TaskNode } from '../../shared/idea-task-plan';
import { STARTER_TITLE } from '../../shared/starter-pack';
import { boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { taskGraphText } from './idea-task-graph-language';
import { taskText } from './idea-task-language';
import { planningText } from './project-planning-language';
import './idea-task-graph.css';

type TaskField = 'title' | 'result' | 'test';
export type TaskFieldIssue = { key: string; number: number; field: TaskField; duplicate?: true };

/** Match the list numbers and the same title comparison used at the IPC boundary. */
export function taskFieldIssue(nodes: TaskNode[], focus?: string): TaskFieldIssue | undefined {
  const tasks = taskLayers(nodes).flat();
  const names = tasks.map(task => taskTitleKey(task.title));
  for (const [index, task] of tasks.entries()) {
    for (const field of ['title', 'result', 'test'] as const) {
      if (!task[field].trim()) return { key: task.key, number: index + 1, field };
    }
    const name = names[index]!;
    if (names.indexOf(name) !== index) {
      const current = tasks.findIndex(item => item.key === focus && taskTitleKey(item.title) === name);
      const at = current < 0 ? index : current;
      return { key: tasks[at]!.key, number: at + 1, field: 'title', duplicate: true };
    }
  }
}

const fieldText = (value: string) => value.replace(/ *[\t\r\n]+[ \t\r\n]*/g, ' ');

type Props = {
  nodes: TaskNode[];
  external?: ReadonlySet<string>;
  earlierNames?: ReadonlyMap<string, string[]>;
  issue?: TaskFieldIssue;
  issueId?: string;
  focus: string;
  showList?: () => void;
  disabled?: boolean;
  select: (key: string) => void;
  change: (nodes: TaskNode[], editedTitle?: string) => void;
};

/** Use the numbers visible in this list, even after reordering or splitting the plan. */
export function TaskWaitNames({ cards, after, existing = [] }: {
  cards: readonly Pick<TaskNode, 'key' | 'title'>[]; after: readonly string[]; existing?: readonly string[];
}) {
  const names = after.map(key => {
    const index = cards.findIndex(item => item.key === key);
    const card = cards[index];
    if (!card) return '#' + key.slice(0, 6);
    return card.title.trim() ? `${card.title} (#${index + 1})` : '#' + (index + 1);
  });
  return [...names, ...existing].map((name, i) => <Fragment key={i}>{i > 0 && ', '}<bdi>{name}</bdi></Fragment>);
}

export function IdeaTaskGraph({ nodes, external, earlierNames, focus, select, change, issue, issueId, showList, disabled = false }: Props) {
  const language = useUiLanguage(), t = taskText(language), p = planningText(language, true), b = boardLabels(language);
  const layers = taskLayers(nodes), tasks = layers.flat(), selected = tasks.find(task => task.key === focus) ?? tasks[0];
  const index = (key: string) => tasks.findIndex(task => task.key === key);
  const title = (node: TaskNode) => node.title || t('title');
  const label = (key: string) => (index(key) + 1) + '. ' + title(tasks[index(key)]!);
  const number = selected ? index(selected.key) + 1 : 0;
  const missing = missingTasks(tasks);
  const related = (node: TaskNode) => node.key === selected?.key ? 'current' : selected?.after.includes(node.key) ? 'before' :
    selected && node.after.includes(selected.key) ? 'next' : undefined;
  const copy = taskGraphText(language);
  const list = useRef<HTMLDivElement>(null), heading = useRef<HTMLElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const move = useRef<'editor' | 'row' | 'undo' | { check: string } | null>(null);
  const [undo, setUndo] = useState<{ ids: Set<string>; key: string; expected: string } | null>(null);
  // Only selection and dependencies belong to this undo. Never put old titles, tests or roles back.
  const signature = (items: TaskNode[]) => JSON.stringify(items.map(item => [item.key, item.later, item.after]));
  const valid = undo && undo.expected === signature(tasks);
  useLayoutEffect(() => {
    if (undo && !valid) setUndo(null);
    const request = move.current;
    move.current = null;
    if (!request || disabled) return;
    const target = request === 'editor' ? heading.current : request === 'row' ? row.current :
      request === 'undo' ? list.current?.querySelector<HTMLButtonElement>('.itp-undo button') :
        [...(list.current?.querySelectorAll<HTMLInputElement>('.itp-node input') ?? [])].find(item => item.dataset.task === request.check);
    if (!target?.isConnected || target.closest('[inert], [hidden]')) return;
    if (request === 'editor') row.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });
  const open = (key: string, inEditor = false) => {
    if (inEditor || window.matchMedia?.('(max-width: 880px)').matches) move.current = 'editor';
    select(key);
  };
  const showRow = () => {
    if (showList && (list.current?.checkVisibility?.() === false || window.matchMedia?.('(max-width: 880px)').matches)) {
      move.current = 'row';
      showList();
    } else {
      row.current?.focus({ preventScroll: true });
      row.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    }
  };
  const notice = undo && valid ? <div className="itp-undo">
    <span role="status">{copy('deferred')} · {undo.ids.size}</span>
    <button type="button" className="text-button" onClick={event => {
      if (list.current?.contains(event.currentTarget)) move.current = { check: undo.key };
      else move.current = 'editor';
      setUndo(null);
      change(tasks.map(item => undo.ids.has(item.key) ? { ...item, later: false } : item));
    }}><Undo2 size={16} aria-hidden />{copy('undo')}</button>
  </div> : null;
  const patch = (node: TaskNode, edit: Partial<TaskNode>, fromList = false) => {
    const next = tasks.map(task => task.key === node.key ? { ...task, ...edit } : task);
    if (edit.later === true) {
      const shifted = deferTasks(next);
      const parked = new Set(tasks.filter(task => task.later).map(task => task.key));
      const ids = new Set(shifted.filter(task => task.later && !parked.has(task.key)).map(task => task.key));
      setUndo({ key: node.key, ids, expected: signature(shifted) });
      if (fromList) move.current = 'undo';
      change(shifted);
    } else {
      if (fromList) move.current = { check: node.key };
      change(next, edit.title !== undefined ? node.key : undefined);
    }
  };
  const add = () => {
    const key = crypto.randomUUID();
    change([...tasks, { key, title: '', result: '', test: '', role: 'manual', priority: 'medium', later: false, after: [] }]);
    select(key);
  };

  function editor(task: TaskNode) {
    const invalid = issue?.key === task.key ? issue.field : undefined;
    const following = tasks.filter(node => node.after.includes(task.key));
    const peers = layers.find(layer => layer.includes(task))!, at = peers.indexOf(task);
    const swap = (other: TaskNode) => change(tasks.map(node => node === task ? other : node === other ? task : node));
    // Disallow only descendants. A task in another branch may legitimately come first.
    const descendants = new Set([task.key]);
    for (const node of tasks) if (node.after.some(key => descendants.has(key))) descendants.add(node.key);
    const candidates = tasks.filter(node => !descendants.has(node.key));
    return <aside className="itp-editor" key={task.key}>
      <div className="itp-row">
        <strong ref={heading} tabIndex={-1}>{p('task')} {index(task.key) + 1}</strong>
        <button type="button" className="icon-button" disabled={!at} title={t('earlier')} aria-label={t('earlier')}
          onClick={() => swap(peers[at - 1]!)}><ArrowUp size={16} aria-hidden /></button>
        <button type="button" className="icon-button" disabled={at === peers.length - 1} title={t('after')} aria-label={t('after')}
          onClick={() => swap(peers[at + 1]!)}><ArrowDown size={16} aria-hidden /></button>
        <button type="button" className="icon-button" disabled={!!following.length} title={t('remove')} aria-label={t('remove')}
          onClick={() => { if (window.confirm(t('remove'))) change(tasks.filter(node => node !== task)); }}><Trash2 size={16} aria-hidden /></button>
      </div>
      <button type="button" className="itp-show-row" data-mobile={!!showList || undefined} onClick={showRow}>
        <List size={16} aria-hidden />{copy('locate')}
      </button>
      <label>{t('title')}<textarea className="itp-title" data-field="title" aria-invalid={invalid === 'title' || undefined}
        aria-describedby={invalid === 'title' ? issueId : undefined} rows={2} value={task.title} maxLength={STARTER_TITLE} autoFocus={!task.title}
        onChange={event => patch(task, { title: fieldText(event.target.value) })} /></label>
      <label>{t('result')}<textarea data-field="result" aria-invalid={invalid === 'result' || undefined}
        aria-describedby={invalid === 'result' ? issueId : undefined} value={task.result} rows={3} maxLength={TASK_RESULT_LIMIT}
        onChange={event => patch(task, { result: fieldText(event.target.value) })} /></label>
      <label>{t('test')}<textarea data-field="test" aria-invalid={invalid === 'test' || undefined}
        aria-describedby={invalid === 'test' ? issueId : undefined} value={task.test} rows={3} maxLength={TASK_TEST_LIMIT}
        onChange={event => patch(task, { test: fieldText(event.target.value) })} /></label>
      <label>{b('priority')}<select value={task.priority} onChange={event => patch(task, { priority: event.target.value as TaskNode['priority'] })}>
        {CARD_PRIORITIES.map(({ value }) => <option key={value} value={value}>{b(value)}</option>)}
      </select></label>
      <label className="itp-check"><input type="checkbox" checked={task.later} onChange={event => patch(task, { later: event.target.checked })} />{t('later')}</label>
      {notice}
      {candidates.length > 0 && <Prerequisites task={task} candidates={candidates} label={label}
        open={key => open(key, true)} change={after => patch(task, { after })} />}
      {following.length > 0 && <div>{t('next')}{following.map(node => <button key={node.key} type="button" className="text-button"
        onClick={() => open(node.key, true)}>{label(node.key)}</button>)}</div>}
      <label>{t('role')}<select value={task.role} onChange={event => patch(task, { role: event.target.value as TaskNode['role'] })}>
        {taskRoles.map(role => <option key={role} value={role}>{role === 'manual' ? t('myself') : p(role)}</option>)}
      </select></label>
      <small>{t('roleHint')}</small>
    </aside>;
  }

  // Match the map columns even when a branch is deferred or a prerequisite is missing.
  const byLevel = !!external?.size || tasks.length - (layers[0]?.length ?? 0) > 8;
  const active = layers.map(layer => layer.filter(node => !node.later));

  function group(heading: string, rows: TaskNode[], level?: number) {
    return rows.length > 0 && <section key={level} className={level ? 'itp-level' : undefined}>
      <h3>{level ? heading.replace('{n}', String(level)) : heading + ' · ' + rows.length}</h3>
      {rows.map(node => <div key={node.key} className="itp-node" data-link={related(node)} data-later={node.later || undefined}>
        <label><input type="checkbox" data-task={node.key} aria-label={b('select') + ' · ' + label(node.key)} checked={!node.later}
          onChange={event => patch(node, { later: !event.target.checked }, true)} /></label>
        <button ref={node === selected ? row : undefined} type="button" aria-pressed={node === selected} onClick={() => open(node.key)}>
          <strong>{label(node.key)}</strong>
          {related(node) === 'before' && <small>{copy('before').replace('{0}', '#' + number)}</small>}
          {(node.after.length > 0 || earlierNames?.has(node.key)) && <span>{t('waits')}{' '}
            <TaskWaitNames cards={tasks} after={node.after} existing={earlierNames?.get(node.key)} /></span>}
          <small>{b(node.priority)} · {node.role === 'manual' ? t('myself') : p(node.role)}</small>
        </button>
      </div>)}
    </section>;
  }
  return <>
    <div ref={list} className="itp-list">
      {notice}
      {tasks.length > 1 && <TaskMap layers={layers} selected={selected!} label={label} select={open} disabled={disabled} />}
      {missing.length > 0 && <div className="itp-missing" role="alert">{t('missing')}
        {missing.map(node => <button key={node.key} type="button" className="text-button"
          onClick={() => patch(node, { later: false }, true)}>{label(node.key)}</button>)}
      </div>}
      {byLevel && !external?.size && !missing.length && active.some(rows => rows.length > 1) &&
        <small className="itp-parallel">{copy('parallel')}</small>}
      {byLevel ? active.map((rows, i) => group(copy('level'), rows, i + 1)) : <>
        {group(t('first'), active[0] ?? [])}
        {group(t('next'), active.slice(1).flat())}
      </>}
      {group(p('later'), tasks.filter(task => task.later))}
      <button type="button" className="text-button" disabled={tasks.length >= TASK_BATCH_LIMIT} onClick={add}>
        <Plus size={16} aria-hidden />{t('add')}</button>
    </div>
    {selected && editor(selected)}
  </>;
}

function Prerequisites({ task, candidates, label, open, change }: {
  task: TaskNode; candidates: TaskNode[]; label: (key: string) => string;
  open: (key: string) => void; change: (after: string[]) => void;
}) {
  const language = useUiLanguage(), t = taskText(language), p = planningText(language, true), copy = taskGraphText(language);
  const [search, setSearch] = useState('');
  const box = useRef<HTMLFieldSetElement>(null), toggled = useRef('');
  // A checked option moves above the search field. Restore its focus without changing the query.
  useLayoutEffect(() => {
    const key = toggled.current;
    toggled.current = '';
    if (!key || !box.current || document.activeElement !== document.body) return;
    const target = [...box.current.querySelectorAll('input')].find(item => item.dataset.task === key) ??
      box.current.querySelector<HTMLInputElement>('input[type=search]');
    target?.focus();
  });
  const chosen = candidates.filter(node => task.after.includes(node.key));
  const others = candidates.filter(node => !task.after.includes(node.key));
  const norm = (value: string) => value.normalize('NFKC').toLocaleLowerCase(language);
  const filter = candidates.length > 8 ? norm(search.trim()) : '';
  const shown = others.filter(node => !filter || norm(label(node.key)).includes(filter));
  const option = (node: TaskNode) => {
    const checked = task.after.includes(node.key);
    return <div key={node.key} className="itp-prior">
      <label className="itp-check">
        <input type="checkbox" data-task={node.key} checked={checked} disabled={!checked && chosen.length >= 8}
          onChange={event => {
            if (document.activeElement === event.currentTarget) toggled.current = node.key;
            change(event.target.checked ? [...task.after, node.key] : task.after.filter(key => key !== node.key));
          }} />
        <bdi>{label(node.key)}{node.later && ' · ' + p('later')}</bdi>
      </label>
      {checked && <button type="button" className="icon-button" aria-label={t('edit') + ' · ' + label(node.key)}
        title={t('edit')} onClick={() => open(node.key)}><ArrowUpRight size={16} aria-hidden /></button>}
    </div>;
  };
  return <fieldset ref={box} className="itp-prerequisites">
    <legend>{t('waits')}</legend>
    {chosen.map(option)}
    {others.length > 0 && chosen.length >= 8 && <small role="status">{copy('full')}</small>}
    {candidates.length > 8 && <label className="itp-find">{copy('find')}
      <input type="search" autoComplete="off" value={search} onChange={event => setSearch(event.currentTarget.value)} />
    </label>}
    {filter && !shown.length && <small role="status">{copy('empty')}</small>}
    <div className="itp-options">{shown.map(option)}</div>
  </fieldset>;
}

/** Fixed-size targets with an independent viewport. Arrow keys inspect without changing the open task. */
function TaskMap({ layers, selected, label, select, disabled }: {
  layers: TaskNode[][]; selected: TaskNode; disabled: boolean; label: (key: string) => string; select: (key: string) => void;
}) {
  const language = useUiLanguage(), p = planningText(language, true), copy = taskGraphText(language);
  const viewport = useRef<HTMLDivElement>(null), help = useId();
  const [preview, setPreview] = useState('');
  const columns = new Map(layers.flatMap((layer, col) => layer.map(node => [node.key, col] as const)));
  const skips = layers.some((layer, col) => layer.some(node => node.after.some(key => col - columns.get(key)! > 1)));
  const pad = skips ? 18 : 4;
  // Use the gaps before adding a scrollbar. Scaling the SVG would also shrink
  // the labels and their 44 px hit targets. Wider plans still pan to the selection.
  const [available, setAvailable] = useState(0);
  const preferred = Math.max(180, layers.length * 80);
  const gaps = layers.length - 1;
  const width = Math.max(48 + gaps * 46, Math.min(available || preferred, preferred));
  const margin = gaps ? Math.max(24, Math.min(40, (width - gaps * 80) / 2)) : width / 2;
  const spacing = gaps ? (width - margin * 2) / gaps : 80;
  const bend = Math.min(30, spacing / 2);
  const corner = Math.min(10, bend - 15);
  const rows = Math.max(...layers.map(layer => layer.length)) * 52;
  const height = rows + pad * 2;
  const points = layers.flatMap((layer, col) => layer.map((node, row) => ({
    node, col, x: margin + col * spacing, y: (row + .5) * rows / layer.length + pad,
  })));
  const byKey = new Map(points.map(item => [item.node.key, item]));
  const { x, y } = byKey.get(selected.key)!;
  // The list can be hidden behind the small-screen editor when the selection changes.
  useLayoutEffect(() => {
    const port = viewport.current!;
    const center = () => {
      if (!port.clientWidth) return;
      setAvailable(port.clientWidth);
      port.scrollLeft = x - port.clientWidth / 2;
      port.scrollTop = y - port.clientHeight / 2;
    };
    center();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(center);
    observer.observe(port);
    return () => observer.disconnect();
  }, [x, y, width, height, selected.key]);

  const pointed = !disabled && byKey.has(preview) ? preview : selected.key;
  const caption = label(pointed);
  return <div className="itp-map-block" inert={disabled || undefined}>
    <span id={help} className="sr-only">{copy('keys')}</span>
    <div className="itp-map-area" ref={viewport}>
      <svg className="itp-map" role="group" aria-label={copy('map')} aria-disabled={disabled || undefined}
        aria-describedby={help} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {points.flatMap(({ node, col, x, y }) => node.after.map(id => {
          const start = byKey.get(id)!, mid = (start.x + x) / 2;
          // A direct link that skips a column must not look like a connection to a task in between.
          const bypass = col - start.col > 1;
          const side = start.y + y <= height ? -1 : 1;
          const edge = side === -1 ? 8 : height - 8, end = y + side * 9;
          const route = bypass
            ? `M${start.x + 15} ${start.y + side * 9} Q${start.x + bend} ${start.y + side * 13} ${start.x + bend} ${edge - side * corner} ` +
              `Q${start.x + bend} ${edge} ${start.x + bend + corner} ${edge} H${x - bend - corner} ` +
              `Q${x - bend} ${edge} ${x - bend} ${edge - side * corner} ` +
              `Q${x - bend} ${end + side * 4} ${x - 18} ${end} m-4 ${side * 6} l4 ${-side * 6} -6 ${-side * 3}`
            : `M${start.x + 17} ${start.y} C${mid} ${start.y} ${mid} ${y} ${x - 20} ${y} m-6 -4 l6 4 -6 4`;
          return <path key={node.key + '/' + id} data-linked={node === selected || id === selected.key || undefined}
            data-bypass={bypass || undefined} d={route} />;
        }))}
        {points.map(({ node, x, y }, i) => <g key={node.key} transform={`translate(${x} ${y})`}
          role="button" aria-pressed={node === selected} aria-disabled={disabled || undefined}
          aria-describedby={node.key === pointed ? help : undefined} tabIndex={disabled ? undefined : node.key === pointed ? 0 : -1}
          aria-label={label(node.key) + (node.later ? ' · ' + p('later') : '')}
          data-current={node === selected || undefined} data-later={node.later || undefined}
          onClick={event => { if (!disabled && !event.currentTarget.closest('fieldset:disabled')) select(node.key); }}
          onFocus={() => setPreview(node.key)} onBlur={() => setPreview('')}
          onKeyDown={event => {
            if (disabled || event.altKey || event.ctrlKey || event.metaKey || event.currentTarget.closest('fieldset:disabled')) return;
            let to: number;
            switch (event.key) {
              case 'Enter': case ' ': event.preventDefault(); select(node.key); return;
              case 'ArrowLeft': to = points.findIndex(point => node.after.includes(point.node.key)); break;
              case 'ArrowRight': to = points.findIndex(point => point.node.after.includes(node.key)); break;
              case 'ArrowUp': to = i - 1; break;
              case 'ArrowDown': to = i + 1; break;
              case 'Home': to = 0; break;
              case 'End': to = points.length - 1; break;
              default: return;
            }
            event.preventDefault();
            const next = viewport.current?.querySelectorAll<SVGGElement>('g')[to];
            next?.focus({ preventScroll: true });
            next?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          }}>
          <title>{label(node.key)}</title><rect x="-22" y="-22" width="44" height="44" fill="transparent" />
          <circle r="17" /><text dy=".35em" textAnchor="middle">{i + 1}</text>
        </g>)}
      </svg>
    </div>
    <div className="itp-map-caption" title={caption}><bdi>{caption}</bdi></div>
  </div>;
}
