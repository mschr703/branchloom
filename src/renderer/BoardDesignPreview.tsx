import { useEffect, useRef, useState } from 'react';
import { Activity, Bell, Brain, CalendarDays, ChevronDown, GitBranch, LayoutGrid, Lightbulb, List, MessageCircle, Moon, MoreHorizontal, Plus, Search, Settings2, Sun, Users, Workflow, X } from 'lucide-react';
import { BranchloomMark } from './components/BranchloomMark';
import './brand.css';
import './board-design-preview.css';

type Stage = 'planned' | 'running' | 'review' | 'done';
type Area = 'product' | 'quality' | 'team';
type Priority = 'high' | 'medium' | 'low';
type Task = {
  id: string;
  title: string;
  description: string;
  area: Area;
  stage: Stage;
  owner: 'MK' | 'AL' | 'JS';
  next: string;
  due: string;
  priority: Priority;
  agent?: string;
  progress?: number;
};

// This study never reads or writes a project. All names, tasks and activity are fictional.
const tasks: Task[] = [
  { id: 'BL-841', title: 'Einstieg für neue Projekte', description: 'Ein klarer Startpunkt vom ersten Gedanken bis zur überprüften Aufgabe.', area: 'product', stage: 'planned', owner: 'MK', next: 'Ablauf festlegen', due: '09. Dez', priority: 'high' },
  { id: 'BL-842', title: 'Design-Tokens vereinheitlichen', description: 'Typografie, Flächen und Abstände in einer Sprache halten.', area: 'product', stage: 'done', owner: 'AL', next: 'Ergebnis ansehen', due: '06. Dez', priority: 'medium' },
  { id: 'BL-843', title: 'Wireframe gemeinsam prüfen', description: 'Entwürfe vor der Umsetzung mit dem Team besprechen.', area: 'product', stage: 'review', owner: 'JS', next: 'Richtung bestätigen', due: '10. Dez', priority: 'medium' },
  { id: 'BL-844', title: 'Workspace-Navigation', description: 'Projektwechsel und Arbeitsschritte direkt auffindbar machen.', area: 'product', stage: 'running', owner: 'MK', next: 'Layout abgleichen', due: '08. Dez', priority: 'high', agent: 'Atlas', progress: 68 },
  { id: 'BL-845', title: 'Agentenstatus in Echtzeit', description: 'Laufende Arbeit als verständliche Schritte anzeigen.', area: 'quality', stage: 'running', owner: 'AL', next: 'Session prüfen', due: '11. Dez', priority: 'high', agent: 'Nova', progress: 42 },
  { id: 'BL-846', title: 'Board-Filter überarbeiten', description: 'Priorität, Person und Bereich ohne überladene Karte filtern.', area: 'quality', stage: 'review', owner: 'JS', next: 'Review abnehmen', due: '12. Dez', priority: 'medium', agent: 'Orbit' },
  { id: 'BL-847', title: 'Gemeinsame Kartenplanung', description: 'Änderungen zusammen entwerfen und erst danach übernehmen.', area: 'team', stage: 'planned', owner: 'MK', next: 'Rechte klären', due: '14. Dez', priority: 'high' },
  { id: 'BL-848', title: 'Team-Anwesenheit', description: 'Sehen, wer eine Karte betrachtet und wer sie bearbeitet.', area: 'team', stage: 'planned', owner: 'AL', next: 'Signale skizzieren', due: '16. Dez', priority: 'low' },
];

const stages: Record<Stage, { label: string; nextLabel: string }> = {
  planned: { label: 'Geplant', nextLabel: 'Geplant' },
  running: { label: 'In Arbeit', nextLabel: 'Läuft' },
  review: { label: 'In Review', nextLabel: 'Prüfung' },
  done: { label: 'Erledigt', nextLabel: 'Fertig' },
};
const areas: Record<Area, string> = {
  product: 'Produkt & Oberfläche',
  quality: 'Agenten & Qualität',
  team: 'Team & Zusammenarbeit',
};
const people: Record<Task['owner'], { name: string; color: string }> = {
  MK: { name: 'Maxim K.', color: 'sand' },
  AL: { name: 'Alex L.', color: 'lavender' },
  JS: { name: 'Jana S.', color: 'blue' },
};
const priorities: Record<Priority, string> = { high: 'Hoch', medium: 'Mittel', low: 'Niedrig' };
const stageOrder: Stage[] = ['planned', 'running', 'review', 'done'];
const areaOrder: Area[] = ['product', 'quality', 'team'];

function Person({ initials, showName = false }: { initials: Task['owner']; showName?: boolean }) {
  return <span className="study-person"><span className={`study-avatar study-avatar-${people[initials].color}`}>{initials}</span>{showName ? <span>{people[initials].name}</span> : null}</span>;
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  return <button className="study-task-row" type="button" onClick={onOpen} aria-label={`${task.title}, ${people[task.owner].name}, ${stages[task.stage].label}, Details öffnen`}>
    <span className="study-task-name"><span className="study-task-id">{task.id}</span><strong>{task.title}</strong><span className="study-task-summary">{task.description}</span></span>
    <Person initials={task.owner} showName />
    <span className="study-task-next"><span className={`study-state study-state-${task.stage}`}>{stages[task.stage].nextLabel}</span><span>{task.next}</span></span>
    <span className="study-task-date"><CalendarDays size={14} aria-hidden="true" />{task.due}</span>
    <span className={`study-priority study-priority-${task.priority}`}>{priorities[task.priority]}</span>
  </button>;
}

function TaskTable({ groupBy, visibleTasks, onOpen }: { groupBy: 'area' | 'stage'; visibleTasks: Task[]; onOpen: (task: Task) => void }) {
  const groups = groupBy === 'area' ? areaOrder.map((key) => ({ key, label: areas[key], items: visibleTasks.filter((task) => task.area === key) })) : stageOrder.map((key) => ({ key, label: stages[key].label, items: visibleTasks.filter((task) => task.stage === key) }));
  return <section className="study-table" aria-label="Aufgaben als Tabelle">
    <div className="study-table-head" aria-hidden="true"><span>Aufgabe</span><span>Verantwortung</span><span>Nächster Schritt</span><span>Termin</span><span>Priorität</span></div>
    {groups.filter((group) => group.items.length).map((group) => <div className="study-table-group" key={group.key}>
      <h3 className={`study-group-heading study-group-${group.key}`}><span>{group.label}</span><small>{group.items.length} {group.items.length === 1 ? 'Aufgabe' : 'Aufgaben'}</small></h3>
      {group.items.map((task) => <TaskRow key={task.id} task={task} onOpen={() => onOpen(task)} />)}
    </div>)}
    {!visibleTasks.length ? <p className="study-no-results">Keine Beispielaufgabe passt zur Suche.</p> : null}
  </section>;
}

function Kanban({ visibleTasks, onOpen }: { visibleTasks: Task[]; onOpen: (task: Task) => void }) {
  return <div className="study-kanban" aria-label="Kanban-Vorschau">{stageOrder.map((stage) => {
    const items = visibleTasks.filter((task) => task.stage === stage);
    return <section className={`study-column study-column-${stage}`} key={stage}>
      <header><div><span className="study-column-symbol" aria-hidden="true">{stage === 'done' ? '✓' : stage === 'review' ? '◌' : stage === 'running' ? '⌘' : '▤'}</span><h3>{stages[stage].label}</h3><span className="study-column-count">{items.length}</span></div><button type="button" title="In dieser Vorschau nicht verfügbar" aria-label={`Neue Aufgabe in ${stages[stage].label} (Vorschau)`} disabled><Plus size={17} /></button></header>
      <div className="study-column-body">{items.map((task) => <button className="study-kanban-card" key={task.id} type="button" onClick={() => onOpen(task)}>
        <span className="study-card-top"><span>{task.id}</span><span className={`study-card-priority study-card-priority-${task.priority}`}>{priorities[task.priority]}</span></span>
        <strong>{task.title}</strong><span className="study-card-copy">{task.description}</span>
        {task.progress !== undefined ? <span className="study-card-progress"><span style={{ width: `${task.progress}%` }} /></span> : null}
        <span className="study-card-footer"><Person initials={task.owner} showName /><span>{task.agent ? `${task.agent} · ${stages[task.stage].nextLabel}` : task.next}</span></span>
      </button>)}</div>
      <footer>{items.length} {items.length === 1 ? 'Aufgabe' : 'Aufgaben'}</footer>
    </section>;
  })}</div>;
}

export function BoardDesignPreview() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [mode, setMode] = useState<'table' | 'kanban'>('table');
  const [groupBy, setGroupBy] = useState<'area' | 'stage'>('area');
  const [section, setSection] = useState<'board' | 'ideas' | 'workflows'>('board');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Task | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.documentElement.lang = 'de';
    return () => { delete document.documentElement.dataset.theme; document.documentElement.style.colorScheme = ''; };
  }, [theme]);
  useEffect(() => {
    if (!selected) return;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelected(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);
  const visibleTasks = tasks.filter((task) => `${task.id} ${task.title} ${task.description} ${people[task.owner].name}`.toLocaleLowerCase('de-DE').includes(query.toLocaleLowerCase('de-DE').trim()));
  return <div className="board-study" data-preview-view={mode} data-preview-group={groupBy} data-preview-theme={theme}>
    <header className="study-appbar"><div className="study-brand"><BranchloomMark /><strong>branchloom</strong></div><button className="study-global-search" type="button" onClick={() => searchInput.current?.focus()}><Search size={16} aria-hidden="true" /><span>Projekt durchsuchen</span><kbd>Ctrl K</kbd></button><div className="study-app-actions"><span className="study-preview-chip">Designvorschau · Beispieldaten</span><button type="button" aria-label="Benachrichtigungen (Vorschau)" title="Benachrichtigungen" disabled><Bell size={17} /></button><button type="button" data-preview-action="theme" aria-label={theme === 'light' ? 'Dunkle Darstellung' : 'Helle Darstellung'} title={theme === 'light' ? 'Dunkle Darstellung' : 'Helle Darstellung'} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</button><span className="study-avatar study-avatar-sand study-own-avatar" aria-label="Beispielprofil MK">MK</span></div></header>
    <div className="study-shell"><aside className="study-sidebar" aria-label="Projekt-Navigation"><div className="study-project-picker"><span className="study-project-monogram">B</span><span><small>Projekt</small><strong>Branchloom</strong></span><ChevronDown size={15} aria-hidden="true" /></div><nav className="study-primary-nav" aria-label="Planung"><button type="button" className={section === 'board' ? 'active' : ''} aria-current={section === 'board' ? 'page' : undefined} onClick={() => setSection('board')}><LayoutGrid size={17} /><span>Board</span></button><button type="button" className={section === 'ideas' ? 'active' : ''} aria-current={section === 'ideas' ? 'page' : undefined} onClick={() => setSection('ideas')}><Lightbulb size={17} /><span>Ideenraum</span></button><button type="button" className={section === 'workflows' ? 'active' : ''} aria-current={section === 'workflows' ? 'page' : undefined} onClick={() => setSection('workflows')}><Workflow size={17} /><span>Workflows</span></button></nav><div className="study-nav-divider" /><nav className="study-secondary-nav" aria-label="Weitere Bereiche"><span>Projekt</span><button type="button" disabled><MessageCircle size={17} /><span>Projektgespräch</span></button><button type="button" disabled><Users size={17} /><span>Team</span></button><button type="button" disabled><GitBranch size={17} /><span>Whiteboard</span></button><button type="button" disabled><Brain size={17} /><span>Memory</span></button><button type="button" disabled><Activity size={17} /><span>Aktivität</span></button></nav><div className="study-sidebar-foot"><span className="study-agent-mark" /> <span><strong>2 Agenten aktiv</strong><small>Beispielsitzungen</small></span><Settings2 size={16} aria-hidden="true" /></div></aside>
      <main className="study-main"><div className="study-project-header"><div className="study-project-heading"><div><span className="study-repo-line">mschr703 / branchloom <span>/</span> main</span><h1>Branchloom</h1><p>Aufgaben planen, Agenten steuern, Ergebnisse gemeinsam prüfen.</p></div><div className="study-project-people"><span className="study-avatar-stack"><span className="study-avatar study-avatar-sand">MK</span><span className="study-avatar study-avatar-lavender">AL</span><span className="study-avatar study-avatar-blue">JS</span></span><span>3 im Team</span></div></div><div className="study-activity-line"><span className="study-agent-mark" /><strong>2 Agenten aktiv</strong><span className="study-activity-separator" />Atlas arbeitet an Workspace-Navigation <span className="study-activity-arrow">→</span><span>1 Review wartet</span></div></div>
        {section === 'board' ? <><div className="study-board-bar"><div className="study-board-heading"><h2>Board</h2><span>{tasks.length} Aufgaben</span></div><div className="study-view-switch" role="group" aria-label="Boardansicht"><button type="button" data-preview-action="kanban" aria-pressed={mode === 'kanban'} className={mode === 'kanban' ? 'selected' : ''} onClick={() => setMode('kanban')}><LayoutGrid size={15} />Kanban</button><button type="button" data-preview-action="table" aria-pressed={mode === 'table'} className={mode === 'table' ? 'selected' : ''} onClick={() => setMode('table')}><List size={16} />Tabelle</button></div></div><div className="study-toolbar"><label className="study-local-search"><Search size={16} aria-hidden="true" /><input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Aufgaben suchen" aria-label="Beispielaufgaben suchen" /></label>{mode === 'table' ? <div className="study-group-switch" role="group" aria-label="Gruppierung in der Vorschau"><span>Gruppieren nach</span><button type="button" data-preview-action="group-area" aria-pressed={groupBy === 'area'} className={groupBy === 'area' ? 'selected' : ''} onClick={() => setGroupBy('area')}>Planungsbereich</button><button type="button" data-preview-action="group-stage" aria-pressed={groupBy === 'stage'} className={groupBy === 'stage' ? 'selected' : ''} onClick={() => setGroupBy('stage')}>Bearbeitungsstufe</button></div> : <span className="study-kanban-hint">Bearbeitungsstufe</span>}<button className="study-add-task" type="button" title="In dieser Designvorschau nicht verfügbar" disabled><Plus size={16} /> Neue Aufgabe</button></div><div className="study-work-area">{mode === 'table' ? <TaskTable groupBy={groupBy} visibleTasks={visibleTasks} onOpen={setSelected} /> : <Kanban visibleTasks={visibleTasks} onOpen={setSelected} />}</div></> : <div className="study-other-view"><span>{section === 'ideas' ? 'Ideenraum' : 'Workflows'}</span><h2>Diese Ansicht bleibt in Branchloom erreichbar.</h2><p>Die Designvorschau zeigt nur den neuen Projektkopf und das Board. Hier werden keine Projektinhalte geladen oder geändert.</p><button type="button" onClick={() => setSection('board')}>Zum Board zurück</button></div>}
        <footer className="study-agent-dock"><div className="study-agent-dock-title"><span><Activity size={16} /> Agentensitzungen</span><button type="button" aria-label="Agentenleiste in dieser Vorschau nicht einstellbar" title="Vorschau" disabled><MoreHorizontal size={17} /></button></div><div className="study-agent-dock-body"><div className="study-agent-list"><span className="active"><span className="study-agent-mark" /><strong>Atlas</strong><small>BL-844</small></span><span><span className="study-agent-mark" /><strong>Nova</strong><small>BL-845</small></span></div><div className="study-agent-log"><strong>Workspace-Navigation</strong><span>Atlas · Entwurf wird geprüft</span><p><span>01</span> Projektstruktur analysiert <span>→</span> <span>02</span> Navigation angeglichen <span>→</span> <span>03</span> Vorschau vorbereitet</p></div></div></footer>
      </main></div>
    {selected ? <div className="study-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><aside className="study-detail" role="dialog" aria-modal="true" aria-label={`Aufgabe ${selected.id}`}><header><span>{selected.id} · Beispieldaten</span><button ref={closeButton} type="button" aria-label="Details schließen" onClick={() => setSelected(null)}><X size={18} /></button></header><div className="study-detail-body"><h2>{selected.title}</h2><p>{selected.description}</p><dl><div><dt>Verantwortung</dt><dd><Person initials={selected.owner} showName /></dd></div><div><dt>Nächster Schritt</dt><dd>{selected.next}</dd></div><div><dt>Termin</dt><dd>{selected.due}</dd></div><div><dt>Priorität</dt><dd>{priorities[selected.priority]}</dd></div><div><dt>Bereich</dt><dd>{areas[selected.area]}</dd></div><div><dt>Stufe</dt><dd>{stages[selected.stage].label}</dd></div></dl><section><h3>Technischer Kontext</h3><p>In der echten Karte stehen hier Session, Worktree, Diff und Tests. Diese Vorschau führt keinen Agenten aus.</p></section></div></aside></div> : null}
    <span className="study-sr-only">Designvorschau mit synthetischen Aufgaben. Änderungen werden nicht gespeichert.</span>
  </div>;
}
