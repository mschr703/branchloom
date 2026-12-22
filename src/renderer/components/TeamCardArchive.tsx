import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArchiveRestore, X } from 'lucide-react';
import { ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_LOCKED, ARCHIVE_REASON, type ArchivePreview, type ArchiveScope,
  type TeamArchiveCommand, type TeamArchivePage } from '../../shared/team-card-archive';
import { plannedDayLabel } from '../planned-day';
import { boardLabels } from '../board-language';
import { menuButton, useModalDialog } from '../use-modal-dialog';
import { languageLocale, type LanguagePreference } from '../language';
import { archiveLabels } from './team-archive-language';
import './team-card-archive.css';

interface Props {
  scope: ArchiveScope;
  language: LanguagePreference;
  disabled: boolean;
  onSaved: () => void;
}

interface Target extends ArchivePreview { id: string; revision: number; title: string; archivedAt?: string }
type Action = TeamArchiveCommand['action'];

function Details({ card, language }: { card: ArchivePreview; language: LanguagePreference }) {
  const t = boardLabels(language);
  return <small><bdi>{card.columnName}</bdi> · {t('plannedDay')} {card.plannedDueDate ?
      <time dateTime={card.plannedDueDate}>{plannedDayLabel(card.plannedDueDate, language)}</time> : t('notPlanned')}
    {card.completedAt && <> · {t('completed')} {new Date(card.completedAt).toLocaleDateString(languageLocale(language))}</>}</small>;
}

function useArchiveCommand(language: LanguagePreference, onSaved: (action: Action) => void, onDenied?: () => void) {
  const t = boardLabels(language), label = archiveLabels(language);
  const [retry, setRetry] = useState<TeamArchiveCommand>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const live = useRef(true);
  const saving = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const reset = () => { setProblem(''); setRetry(undefined); };
  async function submit(input: TeamArchiveCommand) {
    if (saving.current) return;
    const command = retry ?? input;
    saving.current = true;
    setBusy(true); setProblem('');
    try {
      if ('expectedArchivedAt' in command) await window.studio.changeTeamCardArchive(command);
      else await window.studio.reviewTeamCardArchive(command);
      if (live.current) { reset(); onSaved(command.action); }
    } catch (reason) {
      if (!live.current) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      if (message.includes(ARCHIVE_LOCKED)) setProblem(label('locked'));
      else if (message.includes(ARCHIVE_LIMIT)) setProblem(label('limit'));
      else if (message.includes(ARCHIVE_INVALID) && command.action === 'propose') setProblem(label('invalid'));
      else if (message.includes('changed')) setProblem(label('stale'));
      else if (/revoked|not permitted|HTTP 4\d\d/.test(message)) {
        setProblem(label('unavailable')); onDenied?.();
      } else {
        setRetry(command);
        setProblem(t('checkTableSave'));
      }
    } finally { saving.current = false; if (live.current) setBusy(false); }
  }
  return { busy, problem, retry, reset, submit };
}

/** Freeze the card revision before confirmation. Without the right to decide, the same step sends a suggestion. */
export function QuickTeamArchive({ scope, card, language, disabled, propose, close, onSaved }: Props & {
  card: Target; propose?: boolean; close: () => void;
}) {
  const t = boardLabels(language), label = archiveLabels(language);
  const dialog = useModalDialog();
  const [reason, setReason] = useState('');
  const [preview] = useState(() => ({
    command: { ...scope, action: 'archive', cardId: card.id, expectedRevision: card.revision,
      expectedArchiveStamp: card.archiveStamp, expectedArchivedAt: null, confirmed: true, mutationId: crypto.randomUUID() } as const,
    card,
  }));
  const { busy, problem, retry, reset, submit } = useArchiveCommand(language, onSaved, close);
  const changed = card.id !== preview.card.id || card.revision !== preview.card.revision ||
    card.archiveStamp !== preview.card.archiveStamp || scope.expectedMemberId !== preview.command.expectedMemberId;
  const action = label(propose ? 'propose' : 'archive');
  const save = () => {
    const { expectedArchivedAt: _, ...command } = preview.command;
    void submit(propose ? { ...command, action: 'propose', reason: reason.trim(), mutationId: crypto.randomUUID() } : preview.command);
  };
  return <dialog ref={dialog} className="team-card-archive team-quick-archive" aria-label={action}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2>{action}</h2>
    <p><bdi>{preview.card.title}</bdi></p>
    <Details card={preview.card} language={language} />
    <p>{label(propose ? 'rejectHint' : 'archiveHint')}{propose && ' ' + label('decides')}</p>
    {propose && <label>{label('reason')}<input type="text" maxLength={ARCHIVE_REASON} disabled={busy || !!retry}
      value={reason} onChange={event => { reset(); setReason(event.target.value); }} /></label>}
    {(changed || problem || disabled) && <p role="alert" className="inline-error">
      {problem || label(changed ? 'stale' : 'locked')}</p>}
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={close}>{t('cancel')}</button>
      <button type="button" className="secondary-button" disabled={busy || disabled || (changed && !retry) || (propose && !reason.trim())}
        onClick={save}>{busy ? t('saving') : retry ? t('verifyTableEdit') : propose ? label('send') : action}</button>
    </footer>
  </dialog>;
}

/** Freeze the reviewed revision until the user cancels or the server confirms the exact command. */
export function TeamCardArchiveAction({ scope, language, disabled, card, onSaved, requestId, onDenied }:
  Omit<Props, 'onSaved'> & { card: Target; requestId?: string; onSaved: (action: Action) => void; onDenied?: () => void }) {
  const t = boardLabels(language), label = archiveLabels(language);
  const [pending, setPending] = useState<Exclude<TeamArchiveCommand, { action: 'propose' }>>();
  const { busy, problem, retry, reset, submit } = useArchiveCommand(language,
    action => { setPending(undefined); onSaved(action); }, () => { setPending(undefined); onDenied?.(); });
  const action = card.archivedAt ? 'restore' : 'archive';
  const stale = pending && (pending.expectedRevision !== card.revision || pending.expectedArchiveStamp !== card.archiveStamp ||
    ('expectedArchivedAt' in pending && pending.expectedArchivedAt !== (card.archivedAt ?? null)));
  function preview(decision?: 'accept' | 'reject') {
    if (disabled && decision !== 'reject') return;
    reset();
    const base = { ...scope, cardId: card.id, expectedRevision: card.revision, expectedArchiveStamp: card.archiveStamp,
      confirmed: true, mutationId: crypto.randomUUID() } as const;
    setPending(decision && requestId ? { ...base, requestId, action: decision } :
      { ...base, expectedArchivedAt: card.archivedAt ?? null, action });
  }
  return <div className="team-card-archive-action">
    {pending ? <>
      {!requestId && !card.archivedAt && <Details card={card} language={language} />}
      <p><bdi>{card.title}</bdi> · {label(pending.action === 'reject' ? 'rejectHint' :
        action === 'restore' ? 'restoreHint' : 'archiveHint')}</p>
      <button type="button" className="secondary-button small" disabled={busy || (disabled && pending.action !== 'reject') || (stale && !retry)}
        onClick={() => void submit(pending)}>{busy ? t('saving') : retry ? t('verifyTableEdit') : label(pending.action)}</button>
      <button type="button" className="text-button" disabled={busy}
        onClick={() => { reset(); setPending(undefined); }}>{t('cancel')}</button>
    </> : requestId ? <>
      <button type="button" className="text-button" disabled={disabled} onClick={() => preview('accept')}>{label('accept')}</button>
      <button type="button" className="text-button" onClick={() => preview('reject')}>{label('reject')}</button>
    </> : <button type="button" className="text-button" disabled={disabled} onClick={() => preview()}>
      {action === 'restore' ? <ArchiveRestore size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
      {label(action)}
    </button>}
    {(problem || stale) && <p role="alert" className="inline-error">{problem || label('stale')}</p>}
  </div>;
}

/** `reviewOnly` is for a board that opens its archive itself. Then only waiting suggestions need this entry. */
export function TeamCardArchive({ reviewOnly, ...props }: Props & { pending?: boolean; reviewOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    {(!reviewOnly || props.pending) && <button ref={trigger} className="text-button team-archive-open" type="button" aria-haspopup="dialog"
      onClick={event => {
        const menu = event.currentTarget.closest('details');
        if (menu) menu.open = false;
        setOpen(true);
      }}>
      <Archive size={15} aria-hidden /> {boardLabels(props.language)('archive')}
      {props.pending && <> · {boardLabels(props.language)('reviewNeeded')}</>}
    </button>}
    {open && createPortal(<ArchiveDialog {...props} trigger={trigger} close={() => setOpen(false)} />, document.body)}
  </>;
}

function ArchiveDialog({ scope, language, disabled, onSaved, trigger, close }: Props & {
  trigger: RefObject<HTMLButtonElement | null>; close: () => void;
}) {
  const t = boardLabels(language), label = archiveLabels(language);
  const dialog = useModalDialog(() => menuButton(trigger.current));
  const [page, setPage] = useState<TeamArchivePage>();
  const [query, setQuery] = useState<{ before?: string }>({});
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState('');
  const { workspaceId, projectId, expectedMemberId } = scope;
  useLayoutEffect(() => {
    let active = true;
    setPage(undefined); setError(false);
    window.studio.teamCardArchive({ workspaceId, projectId, expectedMemberId, ...query })
      .then(value => { if (active) setPage(value); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [workspaceId, projectId, expectedMemberId, query]);
  function saved(action: Action) {
    setNotice(label(action === 'restore' ? 'restored' : action === 'reject' ? 'rejected' : 'done'));
    setQuery({}); onSaved();
  }
  function denied() { setPage(undefined); setNotice(''); setError(true); }
  return <dialog ref={dialog} className="team-card-archive" aria-label={t('archive')}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{t('archive')}</h2>
      <button className="icon-button" type="button" aria-label={label('close')} onClick={close}><X size={17} aria-hidden /></button>
    </header>
    {notice && <p role="status">{notice}</p>}
    {error ? <p role="alert">{label('unavailable')} <button type="button" className="text-button" onClick={() => setQuery({})}>
      {t('reload')}</button></p> : !page ? <p role="status">{t('loadingBoard')}</p> : <>
      {page.requests.length > 0 && <>
        <h3>{label('requests')}</h3>
        <ul className="team-archive-requests">{page.requests.map(request => <li key={request.id}>
          <div><strong><bdi>{request.title}</bdi></strong>
            <Details card={request} language={language} />
            <small>#{request.cardId.slice(0, 6)} · <bdi>{request.authorName}</bdi> · <time dateTime={request.createdAt}>
              {new Date(request.createdAt).toLocaleDateString(languageLocale(language))}</time></small>
            <p><bdi>{request.reason}</bdi></p></div>
          <TeamCardArchiveAction scope={scope} language={language} disabled={disabled} requestId={request.id}
            card={{ ...request, id: request.cardId }} onSaved={saved} onDenied={denied} />
        </li>)}</ul>
        <h3>{t('archived')}</h3>
      </>}
      {page.cards.length === 0 && <p>{label('empty')}</p>}
      <ul>{page.cards.map(card => <li key={card.id}>
        <div><strong><bdi>{card.title}</bdi></strong>
          <Details card={card} language={language} />
          <small>#{card.id.slice(0, 6)} · {t('archived')} <time dateTime={card.archivedAt}>
            {new Date(card.archivedAt).toLocaleDateString(languageLocale(language))}</time></small></div>
        <TeamCardArchiveAction scope={scope} language={language} disabled={disabled} card={card} onSaved={saved} onDenied={denied} />
      </li>)}</ul>
      <footer>
        <button type="button" className="text-button" onClick={() => { setNotice(''); setQuery({}); }}>
          {query.before ? label('recent') : t('reload')}</button>
        {page.next && <button type="button" className="text-button" onClick={() => {
          setNotice(''); setQuery({ before: page.next! });
        }}>{label('more')}</button>}
      </footer>
    </>}
  </dialog>;
}
