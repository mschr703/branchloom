import type { ProjectSnapshot, WhiteboardNode, WhiteboardTaskPromotionPreview } from '../../shared/types';
import { isWhiteboardQuestion, isWhiteboardSelectionTask } from '../../shared/whiteboard-selection-task';
import { useWorkspaceText } from '../workspace-language';
import { WhiteboardBatchPreview, type BatchRow } from './WhiteboardBatchPreview';

interface Props {
  snapshot: ProjectSnapshot;
  nodes: WhiteboardNode[];
  ids: string[];
  disabled: boolean;
  onClose: () => void;
  onSettled: () => Promise<void>;
}

export function WhiteboardLocalBatch({ snapshot, nodes, ids, disabled, onClose, onSettled }: Props) {
  const tx = useWorkspaceText();
  const projectId = snapshot.project.id;
  const queue = snapshot.queue?.state ?? 'idle';
  const columns = snapshot.columns.filter(column => !column.autoStart &&
    !(queue === 'running' && column.name.trim().toLocaleLowerCase('de-DE') === 'to do'));
  const cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const included = new Set(ids);
  const selected = nodes.filter(node => node.projectId === projectId && included.has(node.id));
  const rows = selected.map((node): BatchRow => {
    const row = { id: node.id, title: node.title, version: node.updatedAt + '/' + queue };
    if (node.reference?.kind === 'card') {
      const { cardId } = node.reference;
      const card = cards.get(cardId);
      const column = snapshot.columns.find(item => item.id === card?.columnId);
      return { ...row, kind: 'linked', title: card?.title ?? node.title,
        detail: ['#' + cardId.slice(0, 8), column?.name ?? node.linkedTask?.columnName,
          (card ? card.archivedAt : node.linkedTask?.archived) && tx('Archiviert')].filter(Boolean).join(' · ') };
    }
    if (isWhiteboardQuestion(node)) return { ...row, kind: 'question' };
    if (isWhiteboardSelectionTask(node)) return { ...row, kind: 'task',
      detail: node.planState === 'draft' ? tx('Als Aufgabe in den Plan übernehmen') : tx('Plan') };
    return { ...row, kind: 'other', detail: node.sourceIdeaId || node.reference?.kind === 'idea'
      ? tx('Idee einzeln prüfen') : undefined };
  });

  async function prepare(id: string, columnId: string) {
    const node = selected.find(item => item.id === id);
    const changed = tx('Die Auswahl hat sich geändert. Bitte erneut prüfen.');
    if (!node || !isWhiteboardSelectionTask(node) || !columns.some(column => column.id === columnId))
      throw new Error(changed);
    const data = await window.studio.previewWhiteboardTaskPromotion({ projectId, nodeId: id, columnId, acceptDraft: true });
    if (data.projectId !== projectId || data.nodeId !== id || data.columnId !== columnId || data.mode !== 'create'
      || data.cardId !== null || data.sourceIdeaId !== null || data.synthesisSources?.length
      || data.nodeUpdatedAt !== node.updatedAt || data.title !== node.title || data.description !== node.description)
      throw new Error(changed);
    return { data, title: data.title, description: data.description, columnName: data.columnName };
  }

  async function commit(data: WhiteboardTaskPromotionPreview) {
    const card = await window.studio.promoteWhiteboardNodeToCard({ projectId, nodeId: data.nodeId, columnId: data.columnId,
      expectedUpdatedAt: data.nodeUpdatedAt, previewToken: data.previewToken, acceptDraft: true });
    if (!card.id || card.projectId !== projectId || card.columnId !== data.columnId || card.title !== data.title)
      throw new Error(tx('Die Bestätigung passt nicht zur Auswahl.'));
  }

  return <WhiteboardBatchPreview rows={rows} columns={columns} mode="local"
    disabled={disabled || !!snapshot.team || rows.length !== included.size}
    prepare={prepare} commit={commit} onSettled={onSettled} onClose={onClose} />;
}
