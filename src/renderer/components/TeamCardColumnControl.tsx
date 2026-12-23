import { useLayoutEffect, useRef, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { cardFieldLabels, lostConnection } from './team-card-fields-language';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { teamApproval } from '../team-phase-view';
import { phaseRulesCopy } from './phase-rules-language';
import { hostBlocksMove, TeamAgentMoveHint } from './TeamAgentMoveHint';
import { useTeamReferences } from './TeamCardReferences';
import { TeamPhaseMoveHint } from './TeamPhaseRules';

/** A move into an auto-start column may launch its configured agent on the host. */
export function TeamCardColumnControl({ workspaceId, projectId, card, columns, canStartAgent, disabled = false, onReload, onSaved }: {
  workspaceId: string; projectId: string;
  card: Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'columnId' | 'revision' | 'agent' | 'phase'>;
  columns: Array<Pick<CollaborativeTeamBoard['columns'][number], 'id' | 'name' | 'startsAgent' | 'agent' | 'rules'>>;
  canStartAgent: boolean; disabled?: boolean;
  onReload: () => Promise<void>;
  onSaved?: (agentState: 'pending' | 'dispatching' | 'started' | 'failed' | null) => void;
}) {
  const language = useUiLanguage();
  const t = cardFieldLabels(language);
  const [choice, setChoice] = useState<{ columnId: string; expectedAutoStart: boolean; mutationId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const reference = useTeamReferences()?.ids.has(card.id);
  const options = columns.filter(column => column.id === card.columnId || !column.startsAgent || canStartAgent === true);
  const target = !disabled && choice && options.find(column => column.id === choice.columnId &&
    column.id !== card.columnId && (column.startsAgent === true) === choice.expectedAutoStart);
  const approval = target ? teamApproval(columns, card, target.id) : undefined;
  const locked = busy || disabled || !options.some(column => column.id !== card.columnId);

  // A polling update must never turn a previous manual choice into a request to start an agent.
  useLayoutEffect(() => {
    setChoice(null);
    setError('');
  }, [workspaceId, projectId, card.id, card.revision, card.columnId]);
  useLayoutEffect(() => {
    if (choice && !target) { setChoice(null); setError(''); }
  }, [choice, target]);

  const apply = async () => {
    if (locked || sending.current || !choice || !target) return;
    sending.current = true;
    setBusy(true); setError('');
    try {
      const moved = await window.studio.moveTeamCard({ workspaceId, projectId, cardId: card.id,
        ...choice, expectedRevision: card.revision, ...(approval && { approval }) });
      setChoice(null);
      onSaved?.(moved.agentLaunch?.state ?? null);
      try { await onReload(); }
      catch { setError(t('moveNotLoaded')); }
    } catch (reason) {
      const message = failureText(reason);
      setError(message.includes('changed') ? t('moveChanged') : message.includes('Pause the project queue') ? t('moveQueue')
        : lostConnection(message) ? t('moveUncertain') : message);
    } finally { sending.current = false; setBusy(false); }
  };

  return <div className="team-card-priority">
    <label>{t('column')} <select aria-label={t('columnField')} value={target ? target.id : card.columnId} disabled={locked}
      onChange={(event) => {
        if (locked) return;
        const next = options.find(column => column.id === event.currentTarget.value && column.id !== card.columnId);
        setChoice(next ? { columnId: next.id, expectedAutoStart: next.startsAgent === true, mutationId: crypto.randomUUID() } : null);
        setError('');
      }}>
      {options.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
    </select></label>
    {target && <TeamAgentMoveHint language={language} columns={columns} card={card} columnId={target.id} reference={reference} />}
    {target && <TeamPhaseMoveHint language={language} columns={columns} card={card} columnId={target.id} reference={reference} />}
    {target && target.startsAgent && !reference ?
      <p className="team-card-start-warning" role="status">{t('startsAgent')}</p> : null}
    <button type="button" className="secondary-button" disabled={locked || !target || hostBlocksMove(card, target, reference)}
      onClick={() => void apply()}>{approval ? phaseRulesCopy(language, true)('approveMove') : t('move')}</button>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)} <button type="button" className="text-button"
      onClick={() => void onReload().catch(() => setError(t('reloadFailed')))}>{t('reload')}</button></p> : null}
  </div>;
}
