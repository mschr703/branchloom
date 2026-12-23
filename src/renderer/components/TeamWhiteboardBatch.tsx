import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isWhiteboardQuestion, isWhiteboardSelectionTask } from '../../shared/whiteboard-selection-task';
import type { TeamPlanRequest, TeamWhiteboardPromotionPreview, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { useWorkspaceText } from '../workspace-language';
import { WhiteboardBatchPreview, type BatchRow } from './WhiteboardBatchPreview';

type Scope = { workspaceId: string; projectId: string; expectedMemberId: string };

async function pendingNodes(scope: Scope) {
  const [requests, bundles] = await Promise.all([
    window.studio.listTeamPlanRequests(scope), window.studio.listTeamPlanBundles(scope),
  ]);
  const ids = new Set(requests.filter(item => item.projectId === scope.projectId && item.status === 'pending')
    .map(item => item.nodeId));
  for (const { status, projectId, preview } of bundles) {
    if (status === 'pending' && projectId === scope.projectId) {
      ids.add(preview.sourceNodeId); ids.add(preview.targetNodeId);
    }
  }
  return ids;
}

type Props = {
  workspaceId: string; projectId: string; memberId: string; snapshot: TeamWhiteboardSnapshot;
  ids: string[]; accept: boolean; disabled: boolean; onClose: () => void;
  onBusyChange: (busy: boolean) => void; refresh: () => Promise<void>;
};

/** The shared snapshot and the authenticated host are authoritative. Private AI replies never become tasks here. */
export function TeamWhiteboardBatch({ workspaceId, projectId, memberId, snapshot, ids, accept, disabled,
  onClose, onBusyChange, refresh }: Props) {
  const tx = useWorkspaceText();
  const scope = useMemo(() => ({ workspaceId, projectId, expectedMemberId: memberId }), [workspaceId, projectId, memberId]);
  const [review, setReview] = useState<{ board: CollaborativeTeamBoard; pending: Set<string> } | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const turn = ++request.current;
    try {
      const [board, pending] = await Promise.all([window.studio.teamBoard(scope), pendingNodes(scope)]);
      if (turn === request.current) { setReview({ board, pending }); setFailed(false); }
    } catch {
      if (turn === request.current) setFailed(true);
    }
  }, [scope]);
  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  const selected = new Set(ids);
  const sources = snapshot.nodes.filter(node => selected.has(node.id) && node.projectId === projectId);
  const rows = sources.map((node): BatchRow => {
    const row = { id: node.id, title: node.title, version: node.revision };
    if (node.reference?.kind === 'card') {
      const id = node.reference.cardId;
      const linked = review?.board.cards.find(item => item.id === id);
      return { ...row, kind: 'linked', title: linked?.title ?? node.title,
        detail: '#' + id.slice(0, 8) + (node.linkedTask?.columnName ? ' · ' + node.linkedTask.columnName : '') };
    }
    if (review?.pending.has(node.id)) return { ...row, kind: 'pending' };
    if (isWhiteboardQuestion(node)) return { ...row, kind: 'question' };
    return { ...row, kind: node.planState === 'draft' && !node.localAttachment && isWhiteboardSelectionTask(node) ? 'task' : 'other' };
  });

  async function prepare(id: string, targetColumnId: string) {
    const input = { ...scope, nodeId: id, targetColumnId, existingCardId: null };
    const source = sources.find(item => item.id === id);
    const data = accept ? await window.studio.previewTeamWhiteboardPromotion(input)
      : await window.studio.previewTeamPlanRequest(input);
    if (!source || data.projectId !== projectId || data.nodeId !== id || data.targetColumnId !== targetColumnId ||
      data.mode !== 'create' || data.cardId !== null || data.sourceRevision !== source.revision ||
      data.title !== source.title || data.cardTitle !== source.title || data.description !== source.description)
      throw new Error(tx('Die Auswahl hat sich geändert. Bitte erneut prüfen.'));
    return { data, title: data.cardTitle, description: data.description, columnName: data.columnName,
      detail: tx('Box-Revision') + ' ' + data.sourceRevision };
  }

  async function commit(data: TeamWhiteboardPromotionPreview, mutationId: string) {
    const input = { ...scope, nodeId: data.nodeId, targetColumnId: data.targetColumnId,
      existingCardId: null, previewToken: data.previewToken, mutationId };
    if (accept) {
      const turn = request.current;
      const pending = await pendingNodes(scope);
      if (turn !== request.current || pending.has(input.nodeId)) throw new Error(tx('Die Auswahl hat sich geändert. Bitte erneut prüfen.'));
      const result = await window.studio.acceptTeamWhiteboardPromotion(input).catch(async reason => {
        // Only look up the exact receipt when the original preview has already been consumed.
        // On an unlinked source a write might still be possible, so leave a retry to the user.
        const saved = await window.studio.teamWhiteboard({ ...scope, levels: true }).catch(() => null);
        const box = saved?.nodes.find(item => item.id === input.nodeId);
        if (turn !== request.current || saved?.projectId !== projectId || box?.planState !== 'accepted' ||
          box.revision <= data.sourceRevision || box.reference?.kind !== 'card') throw reason;
        const receipt = await window.studio.acceptTeamWhiteboardPromotion(input);
        if (!receipt.repeated || receipt.cardId !== box.reference.cardId) throw reason;
        return receipt;
      });
      if (result.projectId !== projectId || result.nodeId !== input.nodeId || !result.cardId)
        throw new Error(tx('Die Bestätigung passt nicht zur Auswahl.'));
    } else {
      const matches = (item: TeamPlanRequest) => item.projectId === projectId && item.nodeId === input.nodeId &&
        item.requesterId === memberId && item.requestMutationId === mutationId && item.targetColumnId === data.targetColumnId &&
        item.existingCardId == null && item.sourceRevision === data.sourceRevision &&
        (item.previewToken === undefined || item.previewToken === data.previewToken);
      let receipt: TeamPlanRequest;
      try {
        receipt = (await window.studio.submitTeamPlanRequest({ ...input, sourceRevision: data.sourceRevision })).request;
      } catch (reason) {
        // The host may have saved the proposal before the response was lost. Never infer success from the node alone.
        const receipts = await window.studio.listTeamPlanRequests(scope).catch(() => []);
        if (receipts.some(matches)) return;
        throw reason;
      }
      if (!matches(receipt)) throw new Error(tx('Die Bestätigung passt nicht zur Auswahl.'));
    }
  }

  return <WhiteboardBatchPreview rows={rows} columns={review?.board.columns.filter(item => !item.startsAgent) ?? []}
    mode={accept ? 'admin' : 'request'} disabled={disabled || failed || !review || review.board.queueState === 'running' || snapshot.projectId !== projectId}
    status={failed ? tx('Bitte das Whiteboard neu öffnen.') : !review ? tx('Prüft…')
      : review.board.queueState === 'running' ? tx('Pausiere zuerst die Projektwarteschlange.') : undefined}
    onClose={onClose} onBusyChange={onBusyChange} prepare={prepare} commit={commit}
    onSettled={async () => { await Promise.all([refresh(), load()]); }} />;
}
