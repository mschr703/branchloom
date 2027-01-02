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
export function TeamCardColumnControl({ workspaceId, projectId, expectedMemberId, card, columns, canStartAgent, disabled = false, onReload, onSaved }: {
  workspaceId: string; projectId: string;
  /** A local host can still be waiting for its first verified owner snapshot. */
  expectedMemberId: string | (() => Promise<string | undefined>);
  card: Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'columnId' | 'revision' | 'agent' | 'phase' | 'workflowBound'>;
  columns: Array<Pick<CollaborativeTeamBoard['columns'][number], 'id' | 'name' | 'startsAgent' | 'agent' | 'rules'>>;
  canStartAgent: boolean; disabled?: boolean;
  onReload: () => Promise<void>;
  onSaved?: (agentState: 'pending' | 'dispatching' | 'started' | 'failed' | null) => void;
}) {
  const language = useUiLanguage();
  const t = cardFieldLabels(language);
  /** What was chosen, and the card it was chosen for. */
  const scope = JSON.stringify([workspaceId, projectId, card.id, typeof expectedMemberId === 'string' ? expectedMemberId : null]);
  const [choice, setChoice] = useState<{ scope: string; columnId: string; expectedAutoStart: boolean; mutationId: string; revision: number; from: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState<'moveAgain' | 'moveKept' | null>(null);
  const sending = useRef(false);
  const reference = useTeamReferences()?.ids.has(card.id);
  const options = columns.filter(column => column.id === card.columnId || !column.startsAgent || canStartAgent === true);
  const target = !disabled && choice && choice.scope === scope && options.find(column => column.id === choice.columnId &&
    column.id !== card.columnId && (column.startsAgent === true) === choice.expectedAutoStart);
  const approval = target ? teamApproval(columns, card, target.id) : undefined;
  const locked = busy || disabled || !options.some(column => column.id !== card.columnId);

  useLayoutEffect(() => { if (!choice) setError(''); }, [card.revision, card.columnId]);
  useLayoutEffect(() => {
    // A move on its way says itself how it ended.
    if (!choice || busy) return;
    const drop = (reason: typeof note) => { setChoice(null); setError(''); setNote(reason); };
    if (choice.columnId === card.columnId) return drop(null);
    if (!target) return drop(disabled ? null : 'moveAgain');
    if (choice.revision === card.revision) return;
    // An update must never turn an earlier choice into a request to start an agent or into an approval.
    if (target.startsAgent || approval || choice.from !== card.columnId) return drop('moveAgain');
    // A plain move still means the same. For the changed card it is a new request.
    setChoice({ ...choice, revision: card.revision, mutationId: crypto.randomUUID() });
    if (error) { setError(''); setNote('moveKept'); }
  }, [choice, target, busy, disabled, card.revision, card.columnId]);

  const apply = async () => {
    if (locked || sending.current || !choice || !target) return;
    sending.current = true;
    setBusy(true); setError(''); setNote(null);
    try {
      const { columnId, expectedAutoStart, mutationId } = choice;
      const actor = typeof expectedMemberId === 'string' ? expectedMemberId : await expectedMemberId();
      if (!actor) { setChoice(null); setNote('moveAgain'); return; }
      const moved = await window.studio.moveTeamCard({ workspaceId, projectId, expectedMemberId: actor, cardId: card.id,
        columnId, expectedAutoStart, mutationId, expectedRevision: card.revision, ...(approval && { approval }) });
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
        setChoice(next ? { scope, columnId: next.id, expectedAutoStart: next.startsAgent === true, mutationId: crypto.randomUUID(),
          revision: card.revision, from: card.columnId } : null);
        setError(''); setNote(null);
      }}>
      {options.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
    </select></label>
    {target && <TeamAgentMoveHint language={language} columns={columns} card={card} columnId={target.id} reference={reference} />}
    {target && <TeamPhaseMoveHint language={language} columns={columns} card={card} columnId={target.id} reference={reference} />}
    {target && target.startsAgent && !reference ?
      <p className="team-card-start-warning" role="status">{t('startsAgent')}</p> : null}
    {target && <button type="button" className="secondary-button" disabled={locked || hostBlocksMove(card, target, reference)}
      onClick={() => void apply()}>{approval ? phaseRulesCopy(language, true)('approveMove') : t('move')}</button>}
    {note ? <p className="inline-note" role="status">{t(note)}</p> : null}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)} <button type="button" className="text-button"
      onClick={() => void onReload().catch(() => setError(t('reloadFailed')))}>{t('reload')}</button></p> : null}
  </div>;
}
