import { Check, Clock3, Hourglass, Link2, X } from 'lucide-react';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { awaitsWork, boardMemory, noticeFreeCards, ownWaitActions, pendingReleases, shownWaitStage, splitWaitChoices, waitCandidates, waitingFor, waitsOf, waitStage, WAIT_LIMIT,
  type ShownWait, type WaitActions, type WaitBoard, type WaitCandidate, type WaitCard } from '../card-waits';
import { languageLocale, type LanguagePreference } from '../language';
import { useHeldPress } from '../use-held-press';
import { useModalDialog } from '../use-modal-dialog';
import { cardWaitsText } from './card-waits-language';
import { TeamReleaseRenewal } from './TeamReleaseRenewal';
import type { Mutate } from './shared';
import './card-waits.css';

type Text = ReturnType<typeof cardWaitsText.speak>;
type Host = { language: LanguagePreference; snapshot: WaitBoard };
/** `actions` stays away in an own project. A team brings its own rights and its own way to save. */
type Saving = { mutate: Mutate; actions?: WaitActions };

/** Saves and reads the board again. What went wrong stays next to the button that was pressed. */
function useSaving(t: Text, mutate: Mutate) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(action: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true); setError('');
    let problem = '';
    const saved = await mutate(async () => {
      try { await action(); return true; } catch (reason) { problem = t.message(reason); return false; }
    });
    if (!saved) setError(problem || t('Das wurde nicht gespeichert.'));
    setBusy(false);
    return !!saved;
  }
  return { busy, error, setError, save };
}

const short = (title: string) => [...title].length > 48 ? [...title].slice(0, 47).join('').trimEnd() + '…' : title;

function listed(language: LanguagePreference, items: ReactNode[]): ReactNode {
  return new Intl.ListFormat(languageLocale(language)).formatToParts(items.map((_, index) => String(index)))
    .map((part, index) => <Fragment key={index}>{part.type === 'element' ? items[Number(part.value)] : part.value}</Fragment>);
}

const away = { archive: 'Im Archiv', trash: 'Im Papierkorb', partial: 'Nicht unter den geladenen Karten' } as const;
const held = { rights: 'Owner und Admins mit Planfreigabe legen fest, worauf eine Karte wartet.', busy: 'Änderbar, sobald kein Agent an der Karte arbeitet und das Projekt aktiv ist.',
  offline: 'Letzter bekannter Stand. Ohne Verbindung lässt sich nichts ändern.' } as const;

function waitState(t: Text, snapshot: WaitBoard, wait: ShownWait): string {
  const card = snapshot.cards.find(item => item.id === wait.cardId);
  const place = !card ? t(away[wait.away ?? 'trash']) : card.archivedAt ? t('Im Archiv') : snapshot.columns.find(column => column.id === card.columnId)?.name ?? '';
  const origin = { manual: '', split: t('als Teilkarte festgelegt'), whiteboard: t('im Whiteboard festgelegt'), plan: t('im Workflow-Plan festgelegt') }[wait.source];
  const released = wait.releasedAt && t.date(wait.releasedAt, { dateStyle: 'medium', timeStyle: 'short' });
  const state = wait.reviewInWorkflow ? [t('Änderungen im Workflow prüfen')]
    : wait.state === 'confirm' ? [t(wait.again ? 'Erledigt, seit der Freigabe geändert' : 'Erledigt, Freigabe fehlt noch')]
    : wait.state === 'done' ? [released ? wait.by ? t('Freigegeben am {0} von {1}', released, wait.by) : t('Freigegeben am {0}', released)
      : wait.approval ? t('QA-Freigabe: {0}', wait.approval) : t('Ergebnis belegt'), wait.runId ? t('Lauf #{0}', wait.runId.slice(0, 8)) : '']
    : released ? [t('Gesperrt · Freigabe vom {0} gespeichert', released)]
    : snapshot.references?.includes(wait.cardId) ? [t('Referenz, wird nicht erledigt')] : [t('Noch offen'), place];
  return [...state, origin].filter(Boolean).join(' · ');
}

/** What a card waits for. Every change is saved at once and starts nothing. */
export function CardWaitsField({ language, snapshot, card, mutate, actions = ownWaitActions, onOpenCard }: Host & Saving & { card: WaitCard; onOpenCard?: (id: string) => void }) {
  const t = cardWaitsText.speak(language);
  const id = useId();
  const { busy, error, setError, save } = useSaving(t, mutate);
  const picker = useRef<HTMLInputElement>(null), refocus = useRef(false);
  const waits = waitsOf(snapshot, card.id), next = waitingFor(snapshot, card.id);
  const hold = actions.held?.(card), locked = !!card.archivedAt || !!hold, answer = card.archivedAt ? undefined : actions.release;
  const choices = locked ? [] : splitWaitChoices(snapshot, card.id);
  // The pressed button is gone after saving. The field takes the focus instead of the page.
  useEffect(() => { if (refocus.current && !busy && picker.current) { refocus.current = false; picker.current.focus(); } });

  const link = (prerequisiteCardId: string, waits: boolean) => save(() => actions.link(card.id, prerequisiteCardId, waits));
  const press = (action: () => Promise<unknown>) => { refocus.current = true; void action(); };
  const release = (wait: ShownWait, released: boolean) => press(() => save(() => answer!(wait, [card.id], released)));
  const title = (cardId: string, text: string) => onOpenCard && snapshot.cards.some(item => item.id === cardId)
    ? <button className="text-button" type="button" onClick={() => onOpenCard(cardId)}><bdi>{text}</bdi></button> : <strong><bdi>{text}</bdi></strong>;

  const reason = (wait: ShownWait) => {
    const source = wait.withdrawn && snapshot.cards.find(item => item.id === wait.cardId);
    if (source && actions.renewal && !locked && !busy && !actions.held?.(source) && !snapshot.references?.includes(source.id) && awaitsWork(snapshot, card))
      return <TeamReleaseRenewal key={JSON.stringify([snapshot.project.id, card.id, card.revision, wait.cardId, wait.revision])}
        language={language} scope={actions.renewal} wait={wait} child={card} mutate={mutate} />;
    return wait.reason && <small>{t.message(wait.reason)}</small>;
  };

  // Nothing to read and nothing to change, so there is nothing to show.
  if (locked && !waits.length && !next.length && !error) return null;
  return <section className="card-waits" aria-labelledby={id + 'title'}>
    <h3 id={id + 'title'}>{t('Wartet auf')}</h3>
    {waits.length ? <ul className="card-waits-list">{waits.map(wait => <li key={wait.cardId} data-state={wait.reviewInWorkflow ? 'open' : wait.state}>
      {wait.state === 'done' && !wait.reviewInWorkflow ? <Check size={15} aria-hidden /> :
        wait.state === 'confirm' ? <Hourglass size={15} aria-hidden /> : <Clock3 size={15} aria-hidden />}
      <div>{title(wait.cardId, wait.title)}<small>{waitState(t, snapshot, wait)}</small>{reason(wait)}</div>
      {answer && !wait.away && wait.state === 'confirm' && <button className="secondary-button small" type="button" disabled={busy} onClick={() => release(wait, true)}>{t('Freigeben')}</button>}
      {answer && !wait.away && wait.releasedAt && <button className="text-button" type="button" disabled={busy} onClick={() => release(wait, false)}>{t('Zurücknehmen')}</button>}
      {!locked && wait.source === 'manual' && <button className="icon-button" type="button" disabled={busy} aria-label={t('Nicht mehr auf „{0}“ warten', wait.title)}
        title={t('Nicht mehr auf „{0}“ warten', wait.title)} onClick={() => press(() => link(wait.cardId, false))}><X size={15} aria-hidden /></button>}
    </li>)}</ul> : locked && <p>{t('Diese Karte wartet auf keine andere.')}</p>}
    {choices.length > 0 && <ul className="card-waits-list" aria-label={t('Direkte Verbindungen')}>
      {choices.map(first => <li key={first.id}>
        <Link2 size={15} aria-hidden />
        <div>{title(first.id, first.title)}<small>{t(snapshot.splitParents?.includes(first.id)
          ? 'Direkt gewählt. Für den Start zählen die Teilkarten.'
          : 'Zusätzlich direkt gewählt. Beim Entfernen bleibt die Verbindung über die Aufteilung bestehen.')}</small></div>
        <button className="icon-button" type="button" disabled={busy} aria-label={t('Direkte Verbindung mit „{0}“ entfernen', first.title)}
          title={t('Direkte Verbindung mit „{0}“ entfernen', first.title)} onClick={() => press(() => link(first.id, false))}><X size={15} aria-hidden /></button>
      </li>)}
    </ul>}
    {!locked && (waits.filter(wait => !wait.holdOnly).length >= WAIT_LIMIT ? <p>{t('Eine Karte kann auf höchstens acht andere warten.')}</p>
      : <WaitPicker t={t} input={picker} candidates={waitCandidates(snapshot, card)} busy={busy} onType={() => setError('')} onPick={cardId => link(cardId, true)} />)}
    {!locked && snapshot.partial && <p>{t('Zur Auswahl stehen die geladenen Karten des Boards.')}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {waitStage(waits) === 'waiting' && !card.archivedAt && <p>{t(answer ? 'Bis dahin startet hier kein Agent. Freigeben allein startet nichts.' : 'Bis dahin startet hier kein Agent.')}</p>}
    {hold && waits.length > 0 && <p>{t(held[hold])}</p>}
    {next.length > 0 && <p className="card-waits-next">{t('Auf diese Karte {0|wartet|warten}:', next.length)} {listed(language, next.map(item => title(item.id, item.title)))}</p>}
  </section>;
}

function WaitPicker({ t, input, candidates, busy, onType, onPick }: {
  t: Text; input: React.RefObject<HTMLInputElement | null>; candidates: WaitCandidate[]; busy: boolean; onType: () => void; onPick: (cardId: string) => Promise<boolean>;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const field = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const typed = text.trim().toLocaleLowerCase(t.language);
  const found = open ? candidates.filter(item => item.card.title.toLocaleLowerCase(t.language).includes(typed)) : [];
  useLayoutEffect(() => { list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' }); }, [active]);
  useHeldPress(field, open);

  const reset = () => { setOpen(false); setText(''); setActive(-1); };
  async function pick(item: WaitCandidate | undefined) {
    if (item && !item.circle && !busy && await onPick(item.card.id)) reset();
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape' && (open || text)) { event.preventDefault(); event.stopPropagation(); reset(); onType(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      if (found.length) setActive(current => event.key === 'ArrowDown' ? (current + 1) % found.length : (current <= 0 ? found.length : current) - 1);
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      // One remaining match is what was meant.
      void pick(found[active] ?? (typed && found.length === 1 ? found[0] : undefined));
    }
  }
  return <div ref={field} className="card-waits-picker" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setActive(-1); } }}>
    <label>{t('Karte hinzufügen')}<input ref={input} role="combobox" aria-expanded={found.length > 0} aria-controls={id + 'list'} aria-autocomplete="list" autoComplete="off"
      aria-activedescendant={active >= 0 && active < found.length ? id + active : undefined} value={text} maxLength={160} placeholder={t('Titel suchen')}
      onClick={() => setOpen(true)} onKeyDown={keys} onChange={event => { setText(event.target.value); setOpen(true); setActive(-1); onType(); }} /></label>
    {found.length > 0 && <ul ref={list} id={id + 'list'} role="listbox" aria-label={t('Karte hinzufügen')}>
      {found.map((item, index) => <li key={item.card.id} id={id + index} role="option" aria-selected={index === active} aria-disabled={item.circle || undefined} data-active={index === active || undefined}
        // The search keeps the focus, so several can be picked in a row.
        onMouseDown={event => event.preventDefault()} onClick={() => void pick(item)}>
        <bdi>{item.card.title}</bdi><small>{item.circle ? t('wartet selbst auf diese Karte') : item.column}</small></li>)}
    </ul>}
    {open && !found.length && <p role="status">{t('Keine passende Karte gefunden.')}</p>}
  </div>;
}

/** The front of a card says what is missing, before anyone opens it. */
export function CardWaitsLine({ language, snapshot, card }: Host & { card: WaitCard }) {
  const text = waitsSummary(language, snapshot, card);
  if (!text) return null;
  const { stage, label, more } = text;
  return <span className="card-waits-line" id={'board-card-waits-' + card.id} data-stage={stage} title={label}>
    {stage === 'free' ? <Check size={13} aria-hidden /> : stage === 'confirm' ? <Hourglass size={13} aria-hidden /> : <Clock3 size={13} aria-hidden />}
    <span>{label}</span>{more > 0 && <span>{' +' + more}</span>}
  </span>;
}

function waitsSummary(language: LanguagePreference, snapshot: WaitBoard, card: WaitCard) {
  const stage = shownWaitStage(snapshot, card);
  if (!stage) return null;
  const t = cardWaitsText.speak(language);
  if (stage === 'free') return { stage, label: t('Frei, Vorgänger erledigt'), more: 0 };
  const missing = waitsOf(snapshot, card.id).filter(wait => wait.state !== 'done' || wait.reviewInWorkflow);
  const open = missing.find(wait => wait.state === 'open'), review = missing.find(wait => wait.reviewInWorkflow);
  if (!open && review) return { stage, label: t('Änderungen von „{0}“ prüfen', review.title), more: missing.length - 1 };
  return { stage: open ? 'waiting' : 'confirm', label: open ? t('Wartet auf „{0}“', open.title) : t('Freigabe offen: „{0}“ ist erledigt', missing[0]!.title), more: missing.length - 1 };
}

/** Reports what became free and asks for the short confirmation behind a card a person finished. */
export function CardReleaseStrip({ language, snapshot, mutate, actions = ownWaitActions, onOpenCard }: Host & Saving & { onOpenCard: (id: string) => void }) {
  const t = cardWaitsText.speak(language);
  const { busy, error, setError, save } = useSaving(t, mutate);
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const strip = useRef<HTMLDivElement>(null), refocus = useRef(false);
  const memory = boardMemory(snapshot.project.id);
  // Offer releases for the parts that can run. Keep the original waits on
  // parent cards for direct starts and for when all their parts are archived.
  const board = useMemo(() => {
    if (!snapshot.splitParents?.length) return snapshot;
    const parents = new Set(snapshot.splitParents);
    return { ...snapshot, cards: snapshot.cards.filter(card => !parents.has(card.id)) };
  }, [snapshot]);
  useLayoutEffect(() => { noticeFreeCards(board); refresh(); }, [board]);
  useEffect(() => { if (refocus.current && !busy) { refocus.current = false; strip.current?.querySelector('button')?.focus(); } });

  const free = board.cards.filter(card => memory.free.has(card.id));
  const key = (item: { cardId: string; revision: number }) => item.cardId + ':' + item.revision;
  const { release } = actions;
  const pending = release ? pendingReleases(board).filter(item => !memory.later.has(key(item))) : [], first = pending[0];
  // The marks stay inside the button, so no line break can part them from the title.
  const title = (card: { id: string; title: string }) => <button className="text-button" type="button" title={card.title} onClick={() => onOpenCard(card.id)}>{t('„{0}“', short(card.title))}</button>;
  const titles = (cards: WaitCard[]) => listed(language, [...cards.slice(0, 3).map(title), ...(cards.length > 3 ? [t('{0} weitere', cards.length - 3)] : [])]);
  const act = (change: () => void) => { change(); setError(''); refocus.current = true; refresh(); };

  return <div ref={strip} role="status">
    {free.length > 0 && <div className="card-waits-strip"><Check size={15} aria-hidden />
      <span>{t.rich('{0} {1|ist|sind} jetzt frei.', titles(free), free.length)}</span>
      <button className="icon-button" type="button" aria-label={t('Schließen')} onClick={() => act(() => memory.free.clear())}><X size={15} aria-hidden /></button></div>}
    {first && <div className="card-waits-strip"><Hourglass size={15} aria-hidden />
      <span>{t.rich('{0} ist erledigt. Darauf {1|wartet|warten} {2}.', title({ id: first.cardId, title: first.title }), first.cards.length, titles(first.cards))}
        {pending.length > 1 && <small> {t('Noch {0} weitere', pending.length - 1)}</small>}
        {error && <span role="alert" className="card-waits-problem">{error}</span>}</span>
      <button className="secondary-button small" type="button" disabled={busy} onClick={() => { refocus.current = true; void save(() => release!(first, first.cards.map(card => card.id), true)); }}>
        {first.cards.length > 1 ? t('Alle {0} freigeben', first.cards.length) : t('Freigeben')}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => act(() => memory.later.add(key(first)))}>{t('Später')}</button></div>}
  </div>;
}

/** The same field for the menu of a card on the board and in the table. */
export function CardWaitsDialog({ language, snapshot, card, mutate, actions, onClose, returnTo }: Host & Saving & {
  card: WaitCard; onClose: () => void; returnTo?: () => HTMLElement | null;
}) {
  const t = cardWaitsText.speak(language);
  const dialog = useModalDialog(returnTo);
  const id = useId();
  return createPortal(<dialog ref={dialog} className="card-waits-dialog" aria-labelledby={id} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id={id}><bdi>{card.title}</bdi></h2>
      <button className="icon-button" type="button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={19} aria-hidden /></button></header>
    <CardWaitsField language={language} snapshot={snapshot} card={card} mutate={mutate} actions={actions} />
  </dialog>, document.body);
}
