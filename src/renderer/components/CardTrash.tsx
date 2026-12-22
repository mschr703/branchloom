import { RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { TrashEffects } from '../../shared/card-trash';
import { ARCHIVE_REASON } from '../../shared/team-card-archive';
import { protectedLinks } from '../../shared/team-card-trash';
import { boardLabels } from '../board-language';
import { TrashProblem, type TrashChange, type TrashIntent, type TrashItem, type TrashPage, type TrashProblemKind, type TrashSource } from '../card-trash-source';
import { languageLocale, type LanguagePreference } from '../language';
import { cardPanelCopy } from './card-panel-language';
import { cardTrashText } from './card-trash-language';
import { localArchiveText } from './local-archive-language';
import { archiveLabels } from './team-archive-language';
import './card-trash.css';

const kindOf = (reason: unknown): TrashProblemKind => reason instanceof TrashProblem ? reason.kind : 'failed';
const kinds = ['discussions', 'drafts', 'dependencies', 'proofs'] as const;

function useModal(): RefObject<HTMLDialogElement | null> {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return dialog;
}

export function trashActionLabel(intent: TrashIntent, language: LanguagePreference): string {
  const t = cardTrashText[language];
  return intent === 'trash' ? cardPanelCopy[language].deleteCard : intent === 'restore' ? cardPanelCopy[language].restore :
    intent === 'reject' ? archiveLabels(language)('reject') : t[intent];
}

export function trashDone(intent: TrashIntent, language: LanguagePreference): string {
  const t = cardTrashText[language];
  return intent === 'restore' ? localArchiveText[language].restored : intent === 'purge' ? t.purged : intent === 'propose' ? t.sent :
    intent === 'reject' ? archiveLabels(language)('rejected') : t.moved;
}

function Effects({ value, intent, language }: { value: TrashEffects; intent: TrashIntent; language: LanguagePreference }) {
  const t = cardTrashText[language];
  const linked = protectedLinks(value);
  const purge = intent === 'purge';
  return <>
    {!linked ? <p>{t.free}</p> : <div className="card-trash-effects"><strong>{t.linked}</strong>
      <ul>{kinds.filter(kind => value[kind]).map(kind => <li key={kind}>{t[kind]}<span>{value[kind]}</span></li>)}
        {value.other && <li>{t.other}</li>}</ul>
      <p>{purge ? t.protected : t.kept}</p>
    </div>}
    {value.trello !== 'none' && !(purge && linked) && <p>{purge ? t[value.trello] : t.imported}</p>}
  </>;
}

/** Shows what a change affects before it is saved. Closing it saves nothing. */
export function TrashChangeDialog({ change, language, team, disabled, done, close }: {
  change: TrashChange; language: LanguagePreference; team?: boolean; disabled?: boolean;
  /** `stale` asks for a fresh view, because this one no longer matches the card. */
  done: () => void; close: (stale: boolean) => void;
}) {
  const { intent, title, place, archived } = change;
  const t = cardTrashText[language], label = boardLabels(language), archive = archiveLabels(language);
  const dialog = useModal();
  const [effects, setEffects] = useState<TrashEffects>();
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState<TrashProblemKind>();
  const [unread, setUnread] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const mutation = useRef(crypto.randomUUID());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!change.effects) return;
    let active = true;
    setProblem(undefined); setUnread(false);
    change.effects().then(value => { if (active) setEffects(value); }, reason => {
      if (active) { setProblem(kindOf(reason)); setUnread(true); }
    });
    return () => { active = false; };
  }, [change, attempt]);

  const locked = effects?.locked && intent !== 'propose';
  const protectedCard = intent === 'purge' && effects && protectedLinks(effects);
  const blocked = busy || disabled || locked || protectedCard || (change.effects && !effects) || problem === 'stale' || problem === 'denied' ||
    (intent === 'propose' && !reason.trim());
  async function save() {
    if (blocked) return;
    setBusy(true); setProblem(undefined);
    try {
      await change.save({ mutationId: mutation.current, reason: reason.trim() });
      if (live.current) done();
    } catch (failure) {
      const kind = kindOf(failure);
      // A lost answer may only be repeated as the same change. A refusal ends it.
      if (kind !== 'unconfirmed') mutation.current = crypto.randomUUID();
      if (live.current) setProblem(kind);
    } finally { if (live.current) setBusy(false); }
  }
  const dismiss = () => { if (!busy) close(problem === 'stale' || problem === 'unconfirmed'); };
  const text = !problem ? '' : problem === 'unconfirmed' ? label('checkTableSave') : problem === 'protected' ? t.protected :
    problem === 'denied' ? t.denied : problem === 'failed' ? unread ? t.effectsFailed : localArchiveText[language].failed : archive(problem);
  const hint = intent === 'trash' || intent === 'accept' ? team ? t.teamMoveHint : t.moveHint : intent === 'propose' ? t.proposeHint :
    intent === 'purge' ? !protectedCard && t.purgeHint : !archived && archive(intent === 'reject' ? 'rejectHint' : 'restoreHint');
  return createPortal(<dialog ref={dialog} className="card-trash card-trash-change" aria-labelledby="card-trash-change"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
    <h2 id="card-trash-change">{trashActionLabel(intent, language)}</h2>
    <p className="card-trash-title"><bdi>{title}</bdi>{place && <small>{place}</small>}</p>
    {hint && <p>{hint}</p>}
    {effects ? <Effects value={effects} intent={intent} language={language} /> : change.effects && !unread && <p role="status">{t.effects}</p>}
    {intent === 'propose' && <label>{archive('reason')}
      <input type="text" maxLength={ARCHIVE_REASON} value={reason} disabled={busy || problem === 'unconfirmed'}
        onChange={event => { setReason(event.target.value); setProblem(undefined); }} /></label>}
    {(text || locked) && <div role="alert" className="inline-error">{text || archive('locked')}
      {unread && problem === 'failed' && <button type="button" className="secondary-button small"
        onClick={() => setAttempt(value => value + 1)}>{label('reload')}</button>}</div>}
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={dismiss}>{label('cancel')}</button>
      {!protectedCard && <button type="button" className={intent === 'purge' ? 'danger-button' : 'secondary-button'} disabled={!!blocked}
        onClick={() => void save()}>{busy ? label('saving') : problem === 'unconfirmed' ? label('verifyTableEdit') :
          intent === 'propose' ? archive('send') : trashActionLabel(intent, language)}</button>}
    </footer>
  </dialog>, document.body);
}

interface TrashProps {
  language: LanguagePreference;
  source: TrashSource;
  team?: boolean;
  /** Changes wait, for example for a running queue. Reading stays possible. */
  waiting?: string;
  onChanged?: () => void;
}

export function CardTrashButton({ count, pending, disabled, ...props }: TrashProps & { count?: number; pending?: boolean; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} className="secondary-button" type="button" disabled={disabled} aria-haspopup="dialog"
      onClick={event => {
        const menu = event.currentTarget.closest('details');
        if (menu) menu.open = false;
        setOpen(true);
      }}><Trash2 size={16} aria-hidden />{cardTrashText[props.language].label}{count !== undefined && ' (' + count + ')'}
      {pending && ' · ' + boardLabels(props.language)('reviewNeeded')}</button>
    {open && createPortal(<TrashDialog {...props} dismiss={() => {
      setOpen(false);
      trigger.current?.closest('details')?.querySelector('summary')?.focus();
    }} />, document.body)}
  </>;
}

function TrashDialog({ language, source, team, waiting, onChanged, dismiss }: TrashProps & { dismiss: () => void }) {
  const dialog = useModal();
  const [read] = useState(() => source);
  const [query, setQuery] = useState<{ before?: string }>({});
  const [page, setPage] = useState<TrashPage>();
  const [problem, setProblem] = useState<TrashProblemKind>();
  const [change, setChange] = useState<TrashChange>();
  const [notice, setNotice] = useState('');
  const t = cardTrashText[language], label = boardLabels(language), archive = archiveLabels(language);
  const day = (value: string) => <time dateTime={value}>{new Date(value).toLocaleDateString(languageLocale(language))}</time>;
  useEffect(() => {
    let active = true;
    setProblem(undefined); setPage(undefined);
    read(query.before).then(value => { if (active) setPage(value); }, reason => { if (active) setProblem(kindOf(reason)); });
    return () => { active = false; };
  }, [read, query]);
  const action = (item: TrashChange, className = 'text-button') => <button type="button" className={className} aria-haspopup="dialog"
    disabled={!!waiting} aria-label={trashActionLabel(item.intent, language) + ': ' + item.title}
    onClick={() => { setNotice(''); setChange(item); }}>
    {item.intent === 'restore' && <RotateCcw size={15} aria-hidden />}{trashActionLabel(item.intent, language)}</button>;
  const row = (item: TrashItem) => <li key={item.id}>
    <div><bdi>{item.title}</bdi><small>{item.restore.place} · {day(item.deletedAt)}</small></div>
    <span>{action(item.restore, 'secondary-button small')}{action(item.purge, 'text-button card-trash-purge')}</span>
  </li>;

  return <dialog ref={dialog} className="card-trash" aria-labelledby="card-trash-title"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header>
      <h2 id="card-trash-title">{t.label}{page && !page.next && !query.before && ' (' + page.items.length + ')'}</h2>
      <button className="icon-button" type="button" aria-label={t.close} onClick={dismiss}><X size={18} aria-hidden /></button>
    </header>
    <p>{team ? t.teamHint : t.hint}</p>
    {problem ? <div role="alert">{problem === 'denied' ? t.denied : t.failed}
      <button type="button" className="secondary-button small" onClick={() => setQuery({})}>{label('reload')}</button>
    </div> : !page && <p role="status">{t.checking}</p>}
    {notice && <p role="status">{notice}</p>}
    {waiting && page && page.items.length + page.requests.length > 0 && <p role="status">{waiting}</p>}
    {page && <div className="card-trash-scroll">
      {page.requests.length > 0 && <section><h3>{t.requests}</h3><ul>{page.requests.map(({ request, accept, reject }) => <li key={request.id}>
        <div><bdi>{request.title}</bdi><small><bdi>{request.columnName}</bdi> · <bdi>{request.authorName}</bdi> · {day(request.createdAt)}</small>
          <p><bdi>{request.reason}</bdi></p></div>
        <span>{action(accept, 'secondary-button small')}{action(reject)}</span>
      </li>)}</ul></section>}
      {page.requests.length > 0 && page.items.length > 0 && <h3>{t.contents}</h3>}
      {page.items.length === 0 ? <p>{t.empty}</p> : <ul>{page.items.map(row)}</ul>}
    </div>}
    {page && (page.next || query.before) && <footer>
      {query.before && <button type="button" className="text-button" onClick={() => setQuery({})}>{archive('recent')}</button>}
      {page.next && <button type="button" className="text-button" onClick={() => setQuery({ before: page.next! })}>{archive('more')}</button>}
    </footer>}
    {change && <TrashChangeDialog change={change} language={language} team={team} disabled={!!waiting}
      done={() => { setNotice(change.title + ' · ' + trashDone(change.intent, language)); setChange(undefined); setQuery({}); onChanged?.(); }}
      close={stale => { setChange(undefined); if (stale) { setQuery({}); onChanged?.(); } }} />}
  </dialog>;
}
