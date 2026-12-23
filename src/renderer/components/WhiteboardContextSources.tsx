import { useEffect, useState } from 'react';
import type { WhiteboardNode } from '../../shared/types';
import { WHITEBOARD_CONTEXT_DRAG_TYPE } from '../whiteboard-context-drag';
import { useCardText } from './card-phrases-language';
const contextNode = (node: WhiteboardNode): boolean => node.reference?.kind === 'file' || node.reference?.kind === 'folder';
const displayPath = (node: WhiteboardNode): string => node.reference?.kind === 'file' || node.reference?.kind === 'folder' ? node.reference.path.replaceAll('\\', '/') : '';

export function WhiteboardContextSourceList({ nodes, disabled, onPrepare }: { nodes: WhiteboardNode[]; disabled: boolean; onPrepare: (id: string) => void }) {
  const t = useCardText();
  const [query, setQuery] = useState('');
  const matching = nodes.filter((node) => contextNode(node) && `${node.title} ${displayPath(node)}`.toLocaleLowerCase('de-DE').includes(query.toLocaleLowerCase('de-DE')));
  return <>
    {nodes.length > 20 ? <label className="card-context-whiteboard-filter">{t('Whiteboard-Quellen suchen')}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Box oder Projektpfad')} /></label> : null}
    {matching.length ? <ul className="card-context-whiteboard-list">{matching.slice(0, 30).map((node) => <li key={node.id}>
      <div className="card-context-whiteboard-source" draggable={!disabled} onDragStart={(event) => {
        if (disabled) { event.preventDefault(); return; }
        event.dataTransfer.setData(WHITEBOARD_CONTEXT_DRAG_TYPE, node.id);
        event.dataTransfer.effectAllowed = 'copy';
      }}><strong>{node.title}</strong><small>{node.reference?.kind === 'folder' ? t('Ordner') : t('Datei')} · {displayPath(node)}</small></div>
      <button className="secondary-button small" type="button" disabled={disabled} onClick={() => onPrepare(node.id)}>{t('Vorbereiten')}</button>
    </li>)}</ul> : <p className="section-copy">{query ? t('Keine passende Datei- oder Ordnerbox.') : t('Keine Whiteboard-Box mit Datei- oder Ordnerverknüpfung vorhanden.')}</p>}
    {matching.length > 30 ? <p className="section-copy">{t('30 von {0} Treffern. Suche nach Box oder Projektpfad.', matching.length)}</p> : null}
  </>;
}

export function WhiteboardContextSources({ projectId, disabled, onPrepare }: { projectId: string; disabled: boolean; onPrepare: (id: string) => void }) {
  const t = useCardText();
  const [nodes, setNodes] = useState<WhiteboardNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try { setNodes((await window.studio.whiteboard(projectId)).nodes.filter(contextNode)); }
    catch (reason) { setError(t.message(reason)); }
    finally { setLoading(false); }
  }
  useEffect(() => { let live = true; setLoading(true); setNodes([]); setError('');
    void window.studio.whiteboard(projectId).then((board) => { if (live) setNodes(board.nodes.filter(contextNode)); })
      .catch((reason: unknown) => { if (live) setError(t.message(reason)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [projectId]);
  return <div className="card-context-whiteboard-content">
    <p className="section-copy">{t('Eine gespeicherte Datei- oder Ordnerbox ziehen oder per Tastatur vorbereiten. Erst „Bezug hinzufügen“ speichert den Projektpfad an der Karte. Ordnerinhalte werden nicht gelesen.')}</p>
    <button className="secondary-button small" type="button" disabled={loading} onClick={() => void load()}>{t('Whiteboard neu laden')}</button>
    {loading ? <p className="section-copy" role="status">{t('Whiteboard-Quellen werden geladen…')}</p> : <WhiteboardContextSourceList nodes={nodes} disabled={disabled} onPrepare={onPrepare} />}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </div>;
}
