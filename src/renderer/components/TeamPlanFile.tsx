import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FolderOpen, Search, X } from 'lucide-react';
import type { TeamPlanOmission, TeamPlanSnapshot } from '../../shared/team-plan-snapshot';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import type { AccountTeam } from './AccountDirectory';
import { teamAccessText } from './team-access-language';
import { teamProjectText } from './team-project-language';
import { choiceLabels, currentOwnerProject } from '../project-choice';
import { copyText } from './team-plan-file-language';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import './team-plan-file.css';

function Omissions({ values }: { values: TeamPlanOmission[] }) {
  const t = copyText(useUiLanguage());
  return values.length ? <small>{[t('subset'), ...values.map(value => t(value))].join(' · ')}</small> : null;
}

type Receipt = { cards: number; nodes: number; omissions: TeamPlanOmission[] };

interface SaveProps {
  team: AccountTeam;
  busy: (value: boolean) => void;
  projectId?: string;
  onSelect?: (id: string) => void;
}

export function SavePlanCopy(props: SaveProps) {
  const { team } = props;
  if (!team.projects.length || team.role !== 'owner') return null;
  return <ExportForm key={JSON.stringify([team.source, team.workspaceId, team.memberId])} {...props} />;
}

function ExportForm({ team, busy, projectId, onSelect }: SaveProps) {
  const language = useUiLanguage();
  const t = copyText(language);
  const p = teamProjectText[language];
  const [localId, setLocalId] = useState(team.projects.length === 1 ? team.projects[0]!.id : '');
  const selected = onSelect ? projectId : localId;
  const labels = choiceLabels(team.projects);
  const project = team.projects.find(item => item.id === selected);
  const [saved, setSaved] = useState<Receipt>();
  const [error, setError] = useState('');
  const pending = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    setSaved(undefined); setError('');
    return () => {
      generation.current++;
      if (pending.current) { pending.current = false; busy(false); }
    };
  }, [project?.id]);

  async function save() {
    if (!project || pending.current) return;
    const request = generation.current;
    pending.current = true; busy(true); setError(''); setSaved(undefined);
    try {
      const state = await window.studio.teamWorkspace(team.workspaceId);
      if (request !== generation.current) return;
      const expectedMemberId = team.source === 'local' && !team.memberId ? state.member.id : team.memberId;
      if (!currentOwnerProject(state, team.workspaceId, project.id, expectedMemberId)) throw Error('PLAN_COPY_ACCESS');
      const result = await window.studio.saveTeamPlanCopy({
        workspaceId: team.workspaceId, projectId: project.id, expectedMemberId,
      });
      if (request === generation.current && result) setSaved(result);
    } catch (reason) {
      if (request === generation.current) setError(t(String(reason).includes('PLAN_COPY_EXISTS') ? 'exists' :
        String(reason).includes('PLAN_COPY_FILE') ? 'file' : String(reason).includes('PLAN_COPY_LIMIT') ? 'limit' : 'access'));
    } finally { if (request === generation.current) { pending.current = false; busy(false); } }
  }
  return <details className="team-copy-export">
    <summary>{t('preparing')}</summary>
    <div>
      <label>{p.project}<select value={project?.id ?? ''} onChange={event => {
        (onSelect ?? setLocalId)(event.target.value);
      }}>
        {!project && <option value="">{p.chooseProject}</option>}
        {team.projects.map(item => <option value={item.id} key={item.id}>{labels.get(item.id)}</option>)}
      </select></label>
      <p>{t('notice')}</p>
      <small>{t('scope')}</small>
      <button type="button" className="secondary-button" disabled={!project} onClick={() => void save()}>
        <Download size={15} />{t('save')}</button>
      {saved && <div role="status">{t('saved')} · {t('board')} {saved.cards} · {t('sketch')} {saved.nodes}
        <Omissions values={saved.omissions} /></div>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}

const includes = (query: string, ...parts: (string | null | undefined)[]) =>
  parts.some(part => part?.toLowerCase().includes(query));

type Board = TeamPlanSnapshot['whiteboard'];

/** The main board first, then every sub-board right after the one that holds it. */
function levelsOf(nodes: Board['nodes']) {
  const levels: { id: string | null; path: string[] }[] = [];
  const visit = (id: string | null, path: string[]) => {
    levels.push({ id, path });
    for (const node of nodes) if (node.subBoard && (node.boardId ?? null) === id) visit(node.id, [...path, node.title]);
  };
  visit(null, []);
  return levels;
}

/** Everything on the copied Whiteboard as a list, one level after the other. */
function Sketch({ board, query, cardNames }: { board: Board; query: string; cardNames: ReadonlyMap<string, string> }) {
  const t = copyText(useUiLanguage());
  const levelText = useWhiteboardLevelText();
  const names = new Map(board.nodes.map(item => [item.id, item.title || '#' + item.id.slice(0, 6)]));
  return levelsOf(board.nodes).flatMap(({ id, path }) => {
    const here = (item: { boardId?: string | null }) => (item.boardId ?? null) === id;
    const own = board.nodes.filter(here), ids = new Set(own.map(node => node.id));
    const found = (nodes: Board['nodes'], title: string) => nodes.filter(node => includes(query, title, node.title, node.description,
      node.cardId && cardNames.get(node.cardId), ...node.checklistItems.map(item => item.text)));
    const parts = [
      ...board.sections.filter(here).map(section => {
        const title = [...path, section.title].join(' › ');
        return { key: section.id, title, nodes: found(own.filter(node => node.sectionId === section.id), title), edges: [], lines: [] };
      }),
      { key: id ?? 'main', title: path.join(' › '), nodes: found(own.filter(node => !node.sectionId), path.join(' › ')),
        edges: board.edges.filter(edge => ids.has(edge.sourceId) && includes(query, edge.label, names.get(edge.sourceId), names.get(edge.targetId), ...path)),
        lines: board.lines.filter(line => here(line) && line.label && includes(query, line.label, ...path)) },
    ];
    return parts.map(({ key, title, nodes, edges, lines }) => !!(nodes.length || edges.length || lines.length) && <section key={key}>
      {title && <h3><bdi>{title}</bdi></h3>}
      {nodes.map(node => <article key={node.id}>
        <strong>{names.get(node.id)}</strong>
        <small>{[node.subBoard ? levelText.board : node.planState === 'draft' ? t('draft') : null, node.cardId && cardNames.get(node.cardId),
          node.localAttachment && t('local-attachments')].filter(Boolean).join(' · ')}</small>
        {node.description && <p>{node.description}</p>}
        {node.checklistItems.map((item, i) => <p key={i}>{item.done ? '☑' : '☐'} {item.text}</p>)}
      </article>)}
      {edges.map(edge => <article key={edge.id}><strong>{names.get(edge.sourceId)} {edge.endMarker === 'arrow' ? '→' : '—'} {names.get(edge.targetId)}</strong>
        {edge.label && <p>{edge.label}</p>}</article>)}
      {lines.map(line => <article key={line.id}>{line.label}</article>)}
    </section>);
  });
}

function CopyReader({ copy, onClose }: { copy: TeamPlanSnapshot; onClose: () => void }) {
  const language = useUiLanguage();
  const t = copyText(language);
  const modal = useRef<HTMLDialogElement>(null);
  const [page, show] = useState<'board' | 'sketch' | 'agreement'>('board');
  const [text, search] = useState('');
  const query = text.trim().toLowerCase();
  useLayoutEffect(() => {
    const current = modal.current!;
    current.showModal();
    return () => current.close();
  }, []);
  const { columns, cards, agreements, whiteboard: board } = copy;
  const cardNames = new Map(cards.map(item => [item.id, item.title + ' · #' + item.id.slice(0, 6)]));
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
  const when = (value: string) => <time dateTime={value}>{date.format(new Date(value))}</time>;
  return <dialog className="team-copy-reader" aria-labelledby="team-copy-title" ref={modal}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <div>
        <small>{t('copy')} · {when(copy.exportedAt)}</small>
        <h2 id="team-copy-title"><bdi>{copy.projectName}</bdi></h2>
      </div>
      <button type="button" className="icon-button" aria-label={teamAccessText[language].close} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="team-copy-toolbar">
      <nav aria-label={t('copy')}>
        {(['board', 'sketch', 'agreement'] as const).map((key, index) =>
          <button type="button" key={key} aria-pressed={page === key} className="text-button"
            onClick={() => { show(key); search(''); }}>{t(key)} <span>{[cards.length, board.nodes.length, agreements.length][index]}</span></button>)}
      </nav>
      <label><Search size={15} /><input type="search" value={text} placeholder={t('search')} aria-label={t('search')}
        onChange={event => search(event.target.value)} /></label>
    </div>
    <div key={page} className="team-copy-body">
      {page === 'board' && columns.map(column => {
        const matches = cards.filter(item => item.columnId === column.id && includes(query, cardNames.get(item.id), column.name,
          item.nextStep, item.planningArea, ...item.labels));
        return !!matches.length && <section key={column.id}>
          <h3>{column.name} · {matches.length}</h3>
          {matches.map(item => <article key={item.id}>
            <strong><bdi>{cardNames.get(item.id)}</bdi></strong>
            <small>{[item.plannedDueDate, item.priority === 'none' ? null : item.priority, ...item.labels].filter(Boolean).join(' · ')}</small>
            {item.planningArea && <p>{item.planningArea}</p>}
            {item.nextStep && <p>{item.nextStep}</p>}
            {item.completedAt && <small>{t('done')} · {when(item.completedAt)}</small>}
          </article>)}
        </section>;
      })}
      {page === 'agreement' && agreements.map((item, index) => {
        const cards = item.cardIds.map(id => cardNames.get(id)).join(' · ');
        return includes(query, item.agreement, cards) && <article key={index}>
          <strong>{cards}</strong><small>{when(item.updatedAt)} {item.stale ? ' · ' + t('outdated') : ''}</small>
          <p>{item.agreement}</p>
        </article>;
      })}
      {page === 'sketch' && <Sketch board={board} query={query} cardNames={cardNames} />}
      <p className="team-copy-empty">{t('none')}</p>
    </div>
    <footer><small>{t('scope')}</small><Omissions values={copy.omissions} /></footer>
  </dialog>;
}

export function OpenPlanCopy() {
  const t = copyText(useUiLanguage());
  const [copy, setCopy] = useState<TeamPlanSnapshot>();
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  async function open() {
    if (opening || copy) return;
    setOpening(true); setFailed(false);
    try { setCopy((await window.studio.openTeamPlanCopy()) ?? undefined); }
    catch { setFailed(true); }
    finally { setOpening(false); }
  }
  return <div>
    <button className="text-button" type="button" disabled={opening} onClick={() => void open()}>
      <FolderOpen size={16} aria-hidden />{t('open')}</button>
    {failed && <p role="alert">{t('problem')}</p>}
    {copy && createPortal(<CopyReader copy={copy} onClose={() => setCopy(undefined)} />, document.body)}
  </div>;
}
