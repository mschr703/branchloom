import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { Plus } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { PendingTeamCardCreate } from '../../main/team-card-create-outbox';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export type TeamCardCreateHandle = { openInColumn(columnId: string): void };

const columnUnavailable = {
  de: 'Diese Spalte ist nicht mehr verfügbar. Wähle eine andere.',
  en: 'This column is no longer available. Choose another.',
  fr: 'Cette colonne n’est plus disponible. Choisissez-en une autre.',
  'zh-CN': '此列已不可用。请选择其他列。',
  ru: 'Этот столбец больше недоступен. Выберите другой.',
};

type TeamCardCreateProps = {
  workspaceId: string; projectId: string; expectedMemberId: string; board: CollaborativeTeamBoard; canCreate: boolean; canPropose: boolean;
  onOpenWhiteboard: () => void; onCreated: (cardId: string) => Promise<void>; offline?: boolean;
  ref?: Ref<TeamCardCreateHandle>; onAvailabilityChange?: (ready: boolean) => void; language?: LanguagePreference;
};

/** Never carry a draft or an in-flight recovery into another project or permission scope. */
export function TeamCardCreateControl(props: TeamCardCreateProps) {
  return <CardCreation key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId, props.canCreate])} {...props} />;
}

/** Direct acceptance is reserved for owner/admin; editors use the Whiteboard proposal route. */
function CardCreation({ workspaceId, projectId, expectedMemberId, board, canCreate, canPropose, onOpenWhiteboard, onCreated,
  ref, onAvailabilityChange, language, offline = false }: TeamCardCreateProps) {
  const uiLanguage = useUiLanguage();
  const t = boardLabels(language ?? uiLanguage);
  const titleField = useRef<HTMLInputElement>(null);
  const headerButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [columnId, setColumnId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<PendingTeamCardCreate | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [orderRejected, setOrderRejected] = useState(false);
  const safeColumns = board.columns.filter((column) => !column.startsAgent);
  const selectedColumnId = safeColumns.some((column) => column.id === columnId) ? columnId : '';
  const ready = canCreate && !offline && !loading && !busy && !pending && !error && safeColumns.length > 0 && board.queueState !== 'running';
  useLayoutEffect(() => { onAvailabilityChange?.(ready); }, [onAvailabilityChange, ready]);
  useLayoutEffect(() => () => { onAvailabilityChange?.(false); }, [onAvailabilityChange]);

  function focusTitle() {
    titleField.current?.focus({ preventScroll: true });
    titleField.current?.form?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function openForm(target?: string) {
    if (!ready || sending.current || (target !== undefined && !safeColumns.some(column => column.id === target))) return;
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : headerButton.current;
    // Pin even the default selection. A board refresh must never redirect an unfinished task.
    setColumnId(target ?? (columnId || safeColumns[0]!.id));
    setOrderRejected(false);
    setFormError('');
    setOpen(true);
    if (open) focusTitle();
  }
  useImperativeHandle(ref, () => ({ openInColumn: openForm }));

  useLayoutEffect(() => {
    if (open && !pending && !busy) focusTitle();
    else if (!open && opener.current) {
      (opener.current.isConnected ? opener.current : headerButton.current)?.focus();
      opener.current = null;
    }
  }, [open, pending, busy]);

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
      .catch((reason: unknown) => { if (active) { setError(messageOf(reason)); setLoading(false); } });
    return () => { active = false; };
  }, [readPending, canCreate, loading, offline]);

  const finish = async (command: PendingTeamCardCreate, cardId: string) => {
    await onCreated(cardId);
    if (!mounted.current) return;
    await window.studio.acknowledgeTeamCardCreate({ workspaceId, projectId, expectedMemberId,
      mutationId: command.mutationId, cardId });
    setPending(null); setOpen(false); setTitle(''); setColumnId('');
  };
  const resume = async (command: PendingTeamCardCreate) => {
    if (offline || busy || sending.current) return;
    sending.current = true;
    setBusy(true); setError('');
    try {
      const fields = { workspaceId, projectId, expectedMemberId, columnId: command.columnId, title: command.title, mutationId: command.mutationId };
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
          if (command.before) { setPending(null); setOrderRejected(true); setOpen(false); return; }
          setPending(null); setOpen(true); setTitle(command.title); setColumnId(command.columnId);
          setFormError(messageOf(reason)); return;
        }
        setPending(saved);
      } catch { /* Keep the uncertain command visible until storage and access can be checked. */ }
      setError(messageOf(reason));
    }
    finally { sending.current = false; setBusy(false); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!open || !ready || !trimmedTitle || !selectedColumnId || sending.current) return;
    opener.current = null;
    const command: PendingTeamCardCreate = { workspaceId, projectId, memberId: expectedMemberId,
      columnId: selectedColumnId, title: trimmedTitle, mutationId: crypto.randomUUID(), cardId: null };
    setPending(command);
    await resume(command);
  };

  if (offline && !open && !pending) return null;
  if (!canCreate) return canPropose ? <p className="team-card-create-proposal">Neue Aufgabe vorschlagen: <button type="button" className="text-button" onClick={onOpenWhiteboard}>Im Whiteboard entwerfen</button></p> : null;
  return <div className="team-card-create-area">
    {orderRejected && <p role="alert">Die Anlage mit Vorgänger wurde abgelehnt. Prüfe den aktuellen Ablauf vor einer neuen Freigabe.</p>}
    {loading ? <p className="team-card-create-hint" role="status">Offene Anlage wird geprüft…</p> :
      pending ? <div className="team-card-create-pending" role="status">
        <div><strong>{pending.cardId ? 'Aufgabe angelegt' : 'Anlage noch nicht bestätigt'}</strong>
          <p>{pending.title} · {board.columns.find((column) => column.id === pending.columnId)?.name ?? 'Spalte nicht mehr verfügbar'}</p>
          {pending.before && <p>Als Voraussetzung für „{board.cards.find(item => item.id === pending.before?.childCardId)?.title
            ?? '#' + pending.before.childCardId.slice(0, 8)}“ · Stand {pending.before.expectedChildRevision}</p>}
          <p>{pending.cardId ? 'Die Karte ist bestätigt. Prüfe, ob sie im gemeinsamen Board angezeigt wird.' :
            'Die Antwort kann verloren gegangen sein. Prüfe dieselbe Anlage mit ihrer gespeicherten Kennung.'}</p></div>
        <button type="button" className="secondary-button" disabled={busy || offline}
          onClick={() => void resume(pending)}>{busy ? 'Wird geprüft…' : 'Anlage prüfen'}</button>
      </div> : error ? <div className="team-card-create-pending" role="alert">
        <p>Offene Anlagen konnten nicht geprüft werden. Bis dahin ist keine neue Anlage möglich. {error}</p>
        <button type="button" className="secondary-button" onClick={() => {
          setLoading(true); setError('');
        }}>{t('recheck')}</button>
      </div> : open ? <form className="team-card-create-form" onSubmit={(event) => void submit(event)}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || sending.current) return;
          event.preventDefault(); event.stopPropagation(); setOpen(false);
        }}>
      <label>{t('task')}<input ref={titleField} required maxLength={160} autoComplete="off" value={title} disabled={busy || offline}
        onChange={(event) => { if (!offline && !busy) { setTitle(event.target.value); setFormError(''); } }} placeholder={t('taskName')} /></label>
      <label>{t('column')}<select required value={selectedColumnId} disabled={busy || offline} aria-invalid={!selectedColumnId}
        onChange={(event) => { if (!offline && !busy) { setColumnId(event.target.value); setFormError(''); } }}>
        {!selectedColumnId && <option value="" disabled>{t('choose')}</option>}
        {safeColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
      </select></label>
      <div className="team-card-create-actions"><button type="submit" className="primary-button" disabled={!ready || !title.trim() || !selectedColumnId}>{busy ? t('saving') : t('createTask')}</button>
        <button type="button" className="text-button" aria-keyshortcuts="Escape" disabled={busy} onClick={() => setOpen(false)}>{t('cancel')}</button></div>
      {!selectedColumnId && <p className="inline-error" role="alert">{columnUnavailable[language ?? uiLanguage]}</p>}
      {board.queueState === 'running' ? <p>Projektlauf zuerst anhalten.</p> : null}
      {formError ? <p className="inline-error" role="alert">{formError} Angaben prüfen und erneut anlegen.</p> : null}
    </form> : <><button type="button" ref={headerButton} className="primary-button team-card-create-trigger" disabled={!ready}
      onClick={() => openForm()}><Plus size={16} aria-hidden="true" />{t('newCard')}</button>
      {board.queueState === 'running' ? <p className="team-card-create-hint">Projektlauf zuerst anhalten.</p> : null}</>}
    {pending && error ? <p className="inline-error team-card-create-error" role="alert">{error}</p> : null}
  </div>;
}
