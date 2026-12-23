import { Fragment, useEffect, useState } from 'react';
import type { Idea } from '../../shared/ideas';
import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from '../../shared/types';
import { whiteboardLevel, whiteboardPath } from '../../shared/whiteboard-levels';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { backupText } from './local-backup-language';
import { teamAccessText } from './team-access-language';
import { BackupWhiteboardMap } from './BackupWhiteboardMap';

export type BackupArea = 'ideas' | 'whiteboard';
type Board = WhiteboardSnapshot & { lines: WhiteboardFreeLine[] };

async function readBackup(projectId: string, area: BackupArea): Promise<Idea[] | Board> {
  const belongs = (item: { projectId: string }) => item.projectId === projectId;
  if (area === 'ideas') {
    const ideas = await window.studio.ideas(projectId);
    if (!ideas.every(belongs)) throw Error('Mismatched backup');
    return ideas;
  }
  const [board, lines] = await Promise.all([
    window.studio.whiteboard(projectId), window.studio.whiteboardFreeLines(projectId),
  ]);
  if (![board.nodes, board.edges, board.sections ?? [], lines].every(rows => rows.every(belongs)))
    throw Error('Mismatched backup');
  return { ...board, lines };
}

export function LocalBackupReader({ projectId, area }: { projectId: string; area: BackupArea }) {
  const language = useUiLanguage();
  const t = accountText(language), b = backupText(language);
  const [attempt, setAttempt] = useState(0);
  const [entries, setEntries] = useState<Idea[] | Board | null>();
  useEffect(() => {
    let live = true;
    setEntries(undefined);
    void readBackup(projectId, area).then(result => { if (live) setEntries(result); })
      .catch(() => { if (live) setEntries(null); });
    return () => { live = false; };
  }, [projectId, area, attempt]);

  if (entries === undefined) return <p role="status">{t('checking')}</p>;
  if (entries === null) return <div className="account-line">
    <p role="alert">{b('failed')}</p>
    <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>{teamAccessText[language].retry}</button>
  </div>;
  const empty = Array.isArray(entries) ? !entries.length :
    !entries.nodes.length && !entries.edges.length && !entries.sections?.length && !entries.lines.length;
  if (empty) return <p role="status">{b('empty')}</p>;
  return <section className="backup-reader" aria-label={b('read')} tabIndex={0}>
    <small>{b('read')}</small>
    {Array.isArray(entries) ? entries.map(idea => <article key={idea.id}>
      <strong dir="auto">{idea.title}</strong>
      {idea.body && <p dir="auto">{idea.body}</p>}
      {!!idea.turns.length && <details>
        <summary>{b('chat')} · {idea.turns.length}</summary>
        {idea.turns.map((turn, index) => <p key={index}><strong>{turn.role === 'user' ? b('me') : b('agent')}</strong>
          <br /><bdi>{turn.text}</bdi></p>)}
      </details>}
    </article>) : <BackupLevels whole={entries} />}
  </section>;
}

/** The main board first, then every sub-board under the names that lead to it. */
function BackupLevels({ whole }: { whole: Board }) {
  const boards = whole.nodes.filter(node => node.subBoard)
    .map(node => ({ id: node.id, way: whiteboardPath(whole.nodes, node.id).map(step => step.title).join(' / ') }))
    .sort((a, b) => a.way.localeCompare(b.way));
  return [{ id: null, way: '' }, ...boards].map(({ id, way }) => {
    const board = { ...whiteboardLevel(whole, id), lines: whole.lines.filter(line => (line.boardId ?? null) === id) };
    return <Fragment key={id ?? ''}>
      {way && <h4 dir="auto">{way}</h4>}
      <BackupBoard board={board} />
    </Fragment>;
  });
}

function BackupBoard({ board }: { board: Board }) {
  const language = useUiLanguage();
  const t = accountText(language), b = backupText(language);
  const numbers = new Map(board.nodes.map((node, i) => [node.id, i + 1]));
  const sections = new Map(board.sections?.map(section => [section.id, section.title]));
  return <>
    <BackupWhiteboardMap board={board} />
    {!!sections.size && <small>{b('sections')} · {[...sections.values()].join(' / ')}</small>}
    {board.nodes.map((node, i) => <article key={node.id}>
      <strong>{i + 1}. <bdi>{node.title}</bdi></strong>
      {node.sectionId && <small> · {sections.get(node.sectionId)}</small>}
      {node.description && <p dir="auto">{node.description}</p>}
      {node.checklistError ? <small>{b('invalidList')}</small> : node.checklistItems?.map(item =>
        <label key={item.id}><input type="checkbox" checked={item.done} disabled /><bdi>{item.text}</bdi></label>)}
      {node.contentKind === 'image' && <BackupImage node={node} />}
      {node.materialUrl && <p><bdi>{node.materialUrl}</bdi></p>}
      {node.reference && <p><bdi>{node.reference.kind === 'card' ? b('card') + ' · ' + node.reference.cardId
        : node.reference.kind === 'idea' ? t('ideas') + ' · ' + node.reference.ideaId : node.reference.path}</bdi></p>}
    </article>)}
    {!!board.edges.length && <article><strong>{t('graph')}</strong>
      {board.edges.map(edge => <p key={edge.id}>{numbers.get(edge.sourceId)} {edge.endMarker === 'arrow' ? '→' : '—'} {numbers.get(edge.targetId)}
        {edge.label && <> · <bdi>{edge.label}</bdi></>}</p>)}
    </article>}
    {!!board.lines.length && <article><strong>{b('lines')}</strong>
      {board.lines.map(line => <p key={line.id}>
        ({line.x1}, {line.y1}) {line.endMarker === 'arrow' ? '→' : '—'} ({line.x2}, {line.y2})
        {line.label && <> · <bdi>{line.label}</bdi></>}</p>)}
    </article>}
  </>;
}

// Only stored PNG data is rendered. URL and path references above remain selectable text.
function BackupImage({ node }: { node: WhiteboardNode }) {
  const language = useUiLanguage();
  const t = accountText(language), b = backupText(language);
  const [expanded, setExpanded] = useState(false);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void window.studio.whiteboardImage({ projectId: node.projectId, nodeId: node.id }).then(value => {
      if (live) setSrc(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null);
    }).catch(() => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [expanded, node.projectId, node.id]);
  return <div>
    <button type="button" className="text-button" aria-expanded={expanded} onClick={() => {
      setExpanded(!expanded); setSrc(undefined);
    }}>{expanded ? b('hide') : b('image')}</button>
    {expanded && (src ? <img src={src} alt={node.title} onError={() => setSrc(null)} /> :
      src === null ? <p role="alert">{b('failed')}</p> : <p role="status">{t('checking')}</p>)}
  </div>;
}
