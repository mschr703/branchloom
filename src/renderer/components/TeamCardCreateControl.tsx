import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Plus } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { PendingTeamCardCreate } from '../../main/team-card-create-outbox';
import { CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE, emptyCardDetails } from '../../shared/new-card';
import { queueTakesFrom } from '../../shared/queue-route';
import { labelKey, PROJECT_LABEL_REFUSED } from '../../shared/project-labels';
import type { TeamLabel } from '../../shared/team-labels';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { failureText } from '../failure-text';
import { teamFailure } from '../team-failure';
import { emptyTask, TaskComposer } from './TaskComposer';
import { taskComposerText, taskFailure } from './task-composer-language';
import { isLabelProblem, labelProblem } from './project-label-language';
import { cardCreateLabels } from './team-card-create-language';

export type TeamCardCreateHandle = { openInColumn(columnId: string): void };

type TeamCardCreateProps = {
  workspaceId: string; projectId: string; expectedMemberId: string; board: CollaborativeTeamBoard; canCreate: boolean; canPropose: boolean;
  /** Whether this member may read descriptions here. Without it they cannot write one either. */
  canDescribe?: boolean; projectName?: string;
  /** A running queue starts the cards in To Do, so there this member needs the right to start agents. */
  canStart?: boolean;
  onOpenWhiteboard: () => void; onCreated: (cardId: string) => Promise<void>; onLabelsChanged?: () => Promise<unknown>; offline?: boolean;
  ref?: Ref<TeamCardCreateHandle>; onAvailabilityChange?: (ready: boolean) => void; language?: LanguagePreference;
};

/** Never carry a draft or an in-flight recovery into another project or permission scope. */
export function TeamCardCreateControl(props: TeamCardCreateProps) {
  return <CardCreation key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId, props.canCreate])} {...props} />;
}

/** Direct acceptance is reserved for owner/admin; editors use the Whiteboard proposal route. */
function CardCreation({ workspaceId, projectId, expectedMemberId, board, canCreate, canPropose, canDescribe = false, canStart = false, projectName = '', onOpenWhiteboard, onCreated,
  onLabelsChanged, ref, onAvailabilityChange, language, offline = false }: TeamCardCreateProps) {
  const uiLanguage = useUiLanguage();
  const t = boardLabels(language ?? uiLanguage), c = cardCreateLabels(language ?? uiLanguage), text = taskComposerText(language ?? uiLanguage);
  const headerButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => emptyTask(''));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<PendingTeamCardCreate | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [orderRejected, setOrderRejected] = useState(false);
  const safeColumns = board.columns.filter((column) => !column.startsAgent && (canStart || !queueTakesFrom(board.queueState, column)));
  const ready = canCreate && !offline && !loading && !busy && !pending && !error && safeColumns.length > 0;
  const chosen = safeColumns.find(column => column.id === draft.columnId);
  useLayoutEffect(() => { onAvailabilityChange?.(ready); }, [onAvailabilityChange, ready]);
  useLayoutEffect(() => () => { onAvailabilityChange?.(false); }, [onAvailabilityChange]);

  function openForm(target?: string) {
    if (!ready || sending.current || (target !== undefined && !safeColumns.some(column => column.id === target))) return;
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : headerButton.current;
    // Pin even the default selection. A board refresh must never redirect an unfinished task.
    setDraft(current => ({ ...current, columnId: target ?? (current.columnId || safeColumns[0]!.id) }));
    setOrderRejected(false);
    setFormError('');
    setOpen(true);
  }
  useImperativeHandle(ref, () => ({ openInColumn: openForm }));

  // A label made here is usable before the board has loaded again.
  const [added, setAdded] = useState<TeamLabel[]>([]);
  const listed = (label: TeamLabel) => board.labels?.some(item => item.id === label.id);
  if (added.some(listed)) setAdded(added.filter(label => !listed(label)));
  const known = [...board.labels ?? [], ...added.filter(label => !listed(label))];
  const named = (name: string) => known.find(label => labelKey(label.name) === labelKey(name));
  // The draft holds names. Their ids tell a renamed label from a deleted one.
  const ids = useRef(new Map<string, string>());
  useEffect(() => {
    if (open && board.supportsLabels && !draft.labels.every(named)) {
      setDraft(current => ({ ...current, labels: [...new Set(current.labels.flatMap(name =>
        (named(name) ?? known.find(label => label.id === ids.current.get(labelKey(name))))?.name ?? []))] }));
      setFormError(labelProblem(Error(PROJECT_LABEL_REFUSED.changed), language ?? uiLanguage));
    }
    for (const label of known) ids.current.set(labelKey(label.name), label.id);
  });
  const denied = t('denied');
  const readPending = useCallback(async () => {
    const item = await window.studio.pendingTeamCardCreate({ workspaceId, projectId, expectedMemberId });
    if (item && (item.workspaceId !== workspaceId || item.projectId !== projectId || item.memberId !== expectedMemberId))
      throw new Error(denied);
    return item;
  }, [workspaceId, projectId, expectedMemberId, denied]);

  useEffect(() => {
    let active = true;
    if (!canCreate || !loading || offline) return;
    void readPending()
      .then((item) => { if (active) { setPending(item); setLoading(false); } })
      .catch((reason: unknown) => { if (active) { setError(teamFailure(reason, language ?? uiLanguage)); setLoading(false); } });
    return () => { active = false; };
  }, [readPending, canCreate, loading, offline]);

  const finish = async (command: PendingTeamCardCreate, cardId: string) => {
    await onCreated(cardId);
    if (!mounted.current) return;
    await window.studio.acknowledgeTeamCardCreate({ workspaceId, projectId, expectedMemberId,
      mutationId: command.mutationId, cardId });
    setPending(null); setOpen(false); setDraft(emptyTask(''));
  };
  const resume = async (command: PendingTeamCardCreate) => {
    if (offline || busy || sending.current) return;
    sending.current = true;
    setBusy(true); setError('');
    try {
      const fields = { workspaceId, projectId, expectedMemberId, columnId: command.columnId, title: command.title, mutationId: command.mutationId,
        ...(command.details && { details: command.details }) };
      const cardId = command.cardId ?? (command.before
        ? (await window.studio.insertTeamCardBefore({ ...fields, ...command.before, confirmed: true })).prerequisiteCardId
        : (await window.studio.createTeamCard(fields)).cardId);
      if (!mounted.current) return;
      const confirmed = { ...command, cardId };
      setPending(confirmed);
      await finish(confirmed, cardId);
    } catch (reason) {
      if (!mounted.current) return;
      try {
        const saved = await readPending();
        if (!saved) {
          if (isLabelProblem(reason)) {
            await onLabelsChanged?.().catch(() => undefined);
            if (!mounted.current) return;
            setAdded([]);
          }
          if (command.before) { setPending(null); setOrderRejected(true); setOpen(false); return; }
          setPending(null); setOpen(true);
          const { labelIds, ...details } = command.details ?? {};
          setDraft({ ...emptyTask(command.columnId, command.title), ...details,
            labels: labelIds?.flatMap(id => known.find(label => label.id === id)?.name ?? []) ?? [] });
          setFormError(isLabelProblem(reason) ? labelProblem(reason, language ?? uiLanguage) : [CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE].includes(failureText(reason)) ? taskFailure(reason, language ?? uiLanguage)
            : c('retryForm', teamFailure(reason, language ?? uiLanguage))); return;
        }
        setPending(saved);
      } catch { /* Keep the uncertain command visible until storage and access can be checked. */ }
      setError(teamFailure(reason, language ?? uiLanguage));
    }
    finally { sending.current = false; setBusy(false); }
  };
  const submit = async () => {
    const title = draft.title.trim();
    if (!open || !ready || !title || !safeColumns.some(column => column.id === draft.columnId) || sending.current) return;
    opener.current = null;
    const labelIds = (board.supportsLabels ? draft.labels : []).flatMap(name => named(name)?.id ?? []);
    const details = { description: draft.description.trimEnd(), priority: draft.priority, ...(labelIds.length ? { labelIds } : {}) };
    const command: PendingTeamCardCreate = { workspaceId, projectId, memberId: expectedMemberId, columnId: draft.columnId, title,
      mutationId: crypto.randomUUID(), cardId: null, ...(board.supportsCardDetails && !emptyCardDetails(details) && { details }) };
    setPending(command);
    await resume(command);
  };

  if (offline && !open && !pending) return null;
  if (!canCreate) return canPropose ? <p className="team-card-create-proposal">{c('propose')} <button type="button" className="text-button" onClick={onOpenWhiteboard}>{c('proposeAction')}</button></p> : null;
  return <div className="team-card-create-area">
    {orderRejected && <p role="alert">{c('orderRejected')}</p>}
    {loading ? <p className="team-card-create-hint" role="status">{c('checkingOpen')}</p> :
      pending ? <div className="team-card-create-pending" role="status">
        <div><strong>{c(pending.cardId ? 'created' : 'unconfirmed')}</strong>
          <p>{pending.title} · {board.columns.find((column) => column.id === pending.columnId)?.name ?? c('columnMissing')}</p>
          {pending.before && <p>{c('before', board.cards.find(item => item.id === pending.before?.childCardId)?.title
            ?? '#' + pending.before.childCardId.slice(0, 8), pending.before.expectedChildRevision)}</p>}
          <p>{c(pending.cardId ? 'createdHint' : 'unconfirmedHint')}</p></div>
        <button type="button" className="secondary-button" disabled={busy || offline}
          onClick={() => void resume(pending)}>{c(busy ? 'checking' : 'check')}</button>
      </div> : error ? <div className="team-card-create-pending" role="alert">
        <p>{c('openFailed', error)}</p>
        <button type="button" className="secondary-button" onClick={() => {
          setLoading(true); setError('');
        }}>{t('recheck')}</button>
      </div> : <><button type="button" ref={headerButton} className="primary-button team-card-create-trigger" disabled={!ready}
      onClick={() => openForm()}><Plus size={16} aria-hidden="true" />{t('newCard')}</button>
      {open && <TaskComposer project={projectName} columns={safeColumns} draft={draft} language={language ?? uiLanguage} locked={offline} busy={busy}
        change={update => { setDraft(update); setFormError(''); }} details={!!board.supportsCardDetails} describe={canDescribe}
        readers={text(!canDescribe ? 'notReader' : board.supportsLabels ? 'readersLabels' : 'readers')} files={{ refused: text('filesTeam') }} execution={<p>{text('executionTeam')}</p>}
        labels={board.supportsLabels && board.supportsCardDetails ? { catalog: known, create: async (name, color) => {
          const { label } = await window.studio.changeTeamLabels({ workspaceId, projectId, expectedMemberId, action: 'save', id: null, name, color, revision: null });
          if (label) setAdded(list => [...list, label]);
          return !!label;
        } } : undefined}
        warning={chosen && queueTakesFrom(board.queueState, chosen) ? text('queueRuns', chosen.name) : undefined} error={formError}
        submit={() => void submit()} discard={() => { setOpen(false); setDraft(emptyTask('')); }} onClose={() => setOpen(false)}
        returnTo={() => opener.current?.isConnected ? opener.current : headerButton.current} />}</>}
    {pending && error ? <p className="inline-error team-card-create-error" role="alert">{error}</p> : null}
  </div>;
}
