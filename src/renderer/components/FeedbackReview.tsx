import { useId, useState, type ReactNode } from 'react';
import { feedbackClock, FEEDBACK_TITLE, shortTitle, withWords, type FeedbackCardsResult, type FeedbackDraft, type FeedbackPlan, type FeedbackRound, type FeedbackView } from '../../shared/feedback-round';
import type { FeedbackText } from '../feedback-round-language';
import { FeedbackPicture } from './FeedbackPicture';

export interface FeedbackColumn { id: string; name: string; /** A card in it starts an agent. */ starts: boolean }
export interface EditedDraft extends FeedbackDraft { on: boolean }
/** What the person changed. It belongs to these drafts of the agent and to no later ones. */
export interface FeedbackEdits { of: string; drafts: EditedDraft[]; changed: boolean }

export const planKey = (round: FeedbackRound): string => JSON.stringify([round.id, round.plan?.by, round.plan?.drafts]);
export const freshEdits = (round: FeedbackRound): FeedbackEdits => ({ of: planKey(round), changed: false, drafts: (round.plan?.drafts ?? []).map(draft => ({ ...draft, on: true })) });

export function StudioImport({ view: { studio, notice, round }, t, disabled, collecting, onErrors }: {
  view: FeedbackView; t: FeedbackText; disabled: boolean; collecting: boolean; onErrors: () => void;
}) {
  if (!studio) return null;
  return <section>
    {!round?.studio?.only && <h3>Roblox Studio</h3>}
    <p>{t('Auf Klick prüft Branchloom die Konsole von „{0}“. Läuft das Testspiel, wird auch ein Bild aufgenommen.', studio)}</p>
    <button type="button" className={round ? 'text-button' : 'secondary-button small'} disabled={disabled} onClick={onErrors}>
      {collecting ? t('Fehler werden geholt …') : t('Fehler und Bild aus Testspiel holen')}
    </button>
    {!collecting && notice && <p role="status">{notice === 'no-errors' ? t.message('In Roblox Studio steht gerade kein Fehler.') : t.message('Seit dem letzten Mal ist kein Fehler dazugekommen.')}</p>}
  </section>;
}

export function FeedbackReview({ view, round, edits, onEdits, columns, columnId, onColumn, note, t, busy, error, collecting, create, ask, onErrors, onOpenCard, onContinue, onDiscard, onVoiceSettings }: {
  view: FeedbackView; round: FeedbackRound; edits: FeedbackEdits; onEdits: (edits: FeedbackEdits) => void;
  columns: readonly FeedbackColumn[]; columnId: string; onColumn: (id: string) => void; note?: string; t: FeedbackText; busy: boolean; error: string; /** Roblox Studio is being asked for its errors. */ collecting: boolean;
  create: (drafts: FeedbackDraft[]) => Promise<FeedbackCardsResult | void>; ask: (readerId: string | null) => void; onErrors: () => void;
  onOpenCard: (id: string) => void; onContinue: () => void; onDiscard: () => void; onVoiceSettings?: () => void;
}) {
  const id = useId(), { plan, pieces, pictures, waiting, asking, failure, studio } = round, [readerId, setReaderId] = useState(view.readerId);
  const reader = view.readers.find(({ id: known }) => known === readerId) ?? view.readers.find(({ id: known }) => known === view.readerId);
  const heard = pieces.filter(piece => piece.text !== null), nothing = !plan?.written && !heard.length && !pictures.length && !waiting && !studio;
  const created = new Set(plan?.created?.map(({ key }) => key)), locked = busy || !!plan?.created, chosen = edits.drafts.filter(({ on }) => on), open = chosen.filter(({ key }) => !created.has(key));
  const numbers = new Map(pictures.map((picture, index) => [picture.id, index + 1]));
  const change = (drafts: EditedDraft[]) => onEdits({ ...edits, drafts, changed: true });
  const edit = (key: string, values: Partial<EditedDraft>) => change(edits.drafts.map(draft => draft.key === key ? { ...draft, ...values } : draft));
  const add = (said: readonly number[], shown: readonly string[]) => {
    const own = pieces.filter(piece => said.includes(piece.id)), text = own.map(piece => piece.text ?? '').join(' ');
    let number = edits.drafts.length + 1;
    while (edits.drafts.some(({ key }) => key === `N${number}`)) number++;
    change([...edits.drafts, { key: `N${number}`, on: true, title: shortTitle(text), description: withWords('', said, { pieces, language: t.language }), pieces: [...said], pictures: [...shown] }]);
  };
  const picture = (picture: string, onRemove?: () => void) => <FeedbackPicture key={picture} id={picture} number={numbers.get(picture) ?? 0} t={t} locked={locked} onRemove={onRemove}
    removeLabel={t('Bild {0} von dieser Karte nehmen', numbers.get(picture) ?? 0)} load={() => window.studio.feedbackPicture({ roundId: round.id, pictureId: picture })} />;

  const usedPieces = new Set(edits.drafts.flatMap(draft => draft.pieces)), usedPictures = new Set(edits.drafts.flatMap(draft => draft.pictures));
  const words = (list: readonly number[]) => pieces.filter(piece => list.includes(piece.id)).map(piece => piece.text ?? '').join(' ');
  // The agent may have read a sentence into two things. Only the wish of the person takes it out of what is planned.
  const wished = edits.drafts.filter(({ key }) => key.startsWith('N'));
  const planned = (plan?.planned ?? []).filter(item => item.draft ? !edits.drafts.some(({ key }) => key === item.draft!.key) : !wished.some(draft => item.pieces.some(part => draft.pieces.includes(part)) || item.pictures.some(part => draft.pictures.includes(part))));
  const apart = new Set([...planned.flatMap(item => item.pieces), ...plan?.aside ?? [], ...plan?.withheld ?? []]), shownElsewhere = new Set(planned.flatMap(item => item.draft?.pictures ?? item.pictures));
  const openPieces = heard.filter(piece => !usedPieces.has(piece.id) && !apart.has(piece.id)), openPictures = pictures.filter(({ id: known }) => !usedPictures.has(known) && !shownElsewhere.has(known));
  const aside = heard.filter(piece => plan?.aside.includes(piece.id) && !usedPieces.has(piece.id)), withheld = heard.filter(piece => plan?.withheld.includes(piece.id) && !usedPieces.has(piece.id));
  const asCard = (label: string, act: () => void) => locked ? null : <button type="button" className="text-button" aria-label={t('Als Karte: {0}', label)} onClick={act}>{t('Als Karte')}</button>;
  const said = (list: typeof heard) => <ul className="feedback-said">{list.map(piece => <li key={piece.id}><span>{piece.text}</span>{asCard(shortTitle(piece.text!), () => add([piece.id], []))}</li>)}</ul>;
  const folded = (title: string, count: number, content: ReactNode) => count ? <details className="feedback-folded"><summary>{title} <span>{count}</span></summary>{content}</details> : null;
  const choice = view.readers.length > 1 ? <select aria-label={t('Wer schreibt am Ende die Karten?')} value={reader?.id ?? ''} onChange={event => setReaderId(event.target.value)}>
    {view.readers.map(({ id: known, name }) => <option key={known} value={known}>{name}</option>)}</select> : null;
  const again = (label: string, small = true) => reader && <button type="button" className={small ? 'text-button' : 'secondary-button small'} disabled={locked} onClick={() => ask(reader.id)}>{label}</button>;
  const byTime = <button type="button" className="secondary-button small" disabled={busy} onClick={() => ask(null)}>{t('Ohne Agent sortieren')}</button>;
  const left = openPieces.length + openPictures.length + edits.drafts.length - chosen.length;

  return <>
    <div className="feedback-body">
      {round.interrupted && <p className="feedback-note">{t('Branchloom wurde während der Runde beendet. Alles bis dahin ist noch da.')}</p>}
      {waiting ? <p className="feedback-note" role="status">{t('Aus deinen letzten Sätzen wird noch Text.')}</p>
        : nothing ? <p className="feedback-note">{t('In dieser Runde wurde nichts gesagt und kein Bild gemacht.')}</p>
          : asking ? <div className="feedback-note" role="status"><p>{t('{0} liest dein Feedback und gleicht es mit dem Projekt ab.', reader?.name ?? t('Der Agent'))}</p>{byTime}</div>
            : failure ? <div className="feedback-note" role="alert"><p><strong>{t('Die Karten ließen sich nicht schreiben.')}</strong> {t.message(failure)}</p><div>{choice}{again(t('Noch einmal versuchen'), false)}{byTime}</div></div>
              : !plan ? <div className="feedback-note"><div>{choice}{again(t('Von einem Agenten lesen lassen'), false)}{byTime}</div></div>
                : plan.by === null && !plan.written && !plan.created && !studio?.only ? <div className="feedback-note"><p>{t('Nach Zeit sortiert, noch von keinem Agenten gelesen.')}</p><div>{choice}{again(t('Von einem Agenten lesen lassen'), false)}</div></div> : null}
      {plan?.created && <p className="feedback-note" role="alert">{t('{0} von {1} Karten sind angelegt. Der Rest kommt mit einem neuen Versuch, nichts entsteht doppelt.', created.size, edits.drafts.length)}</p>}
      {error && <p className="feedback-note" role="alert">{error}</p>}
      {studio?.noPicture && <p>{studio.noPicture === 'stopped' ? t('Ohne Bild, weil das Testspiel nicht mehr lief.') : t('Ohne Bild. Roblox Studio hat kein Bild gegeben.')}</p>}

      {plan && !asking && (edits.drafts.length ? <ol className="feedback-drafts" aria-label={t('Karten aus deinem Feedback')}>{edits.drafts.map(draft => {
        const done = created.has(draft.key);
        return <li key={draft.key} data-off={!draft.on || undefined}>
          <input type="checkbox" checked={draft.on} disabled={locked} title={t('Diese Karte anlegen')} aria-label={draft.title ? t('Diese Karte anlegen: {0}', draft.title) : t('Diese Karte anlegen')} onChange={event => edit(draft.key, { on: event.target.checked })} />
          <div>
            <input value={draft.title} maxLength={FEEDBACK_TITLE} disabled={locked || !draft.on} placeholder={t('Titel')} aria-label={t('Titel')} aria-invalid={draft.on && !draft.title.trim()} onChange={event => edit(draft.key, { title: event.target.value })} />
            <textarea value={draft.description} rows={2} disabled={locked || !draft.on} placeholder={t('Beschreibung')} aria-label={t('Beschreibung')} onChange={event => edit(draft.key, { description: event.target.value })} />
            {done && <small>{t('Schon angelegt')}</small>}
          </div>
          {draft.pictures.length > 0 && <div className="feedback-pictures">{draft.pictures.map(shown => picture(shown, locked ? undefined : () => edit(draft.key, { pictures: draft.pictures.filter(other => other !== shown) })))}</div>}
        </li>; })}</ol> : !nothing && !openPieces.length && !openPictures.length && <p className="feedback-empty">{studio?.only ? t('Für diese Fehler gibt es schon Karten.') : t('Alles davon ist schon geplant oder war kein Wunsch.')}</p>)}
      {view.studio && plan && !asking && !!studio?.more && <p>{t('{0} weitere Fehler sind nicht dabei. Hole sie danach noch einmal.', studio.more)}</p>}

      {plan && !asking && (openPieces.length > 0 || openPictures.length > 0) && <section aria-labelledby={id + 'open'}>
        <h3 id={id + 'open'}>{t('Noch ohne Karte')}</h3>
        {plan.by !== null && <p>{t('Der Agent hat das keiner Karte zugeordnet.')}</p>}
        {said(openPieces)}
        {openPictures.length > 0 && <div className="feedback-pictures">{openPictures.map(({ id: known }) => <div key={known}>{picture(known)}{asCard(t('Bild {0}', numbers.get(known)!), () => add([], [known]))}</div>)}</div>}
      </section>}

      {plan && !asking && folded(t('Schon geplant'), planned.length, <ul className="feedback-planned">{planned.map(item => <li key={item.id}>
        <div>{item.kind === 'card' ? <button type="button" className="text-button" aria-label={t('Karte öffnen: {0}', item.title)} onClick={() => onOpenCard(item.id)}>{item.title}</button> : <strong>{item.title}</strong>}
          <small>{item.kind === 'card' ? t('Karte in {0}', item.place) : t('Idee im Ideenraum')}</small><span>{!item.draft ? words(item.pieces) : item.draft.title !== item.title && item.draft.title}</span></div>
        {asCard(item.title, () => item.draft ? change([...edits.drafts, { ...item.draft, on: true }]) : add(item.pieces, item.pictures))}
      </li>)}</ul>)}
      {plan && !asking && folded(t('Nicht als Karte'), aside.length, said(aside))}
      {plan && !asking && withheld.length > 0 && <section aria-labelledby={id + 'withheld'}><h3 id={id + 'withheld'}>{t('Nicht an den Agenten gegeben')}</h3><p>{t('Das sieht nach Zugangsdaten aus.')}</p>{said(withheld)}</section>}
      {folded(t('Alles, was du gesagt hast'), pieces.length, <ol className="feedback-transcript">{pieces.map(piece => <li key={piece.id}><time>{feedbackClock(piece.at)}</time><span>{piece.text ?? <em>{t('Nicht verstanden')}</em>}</span></li>)}</ol>)}
      {plan && plan.by !== null && !asking && !failure && !plan.created && <div>{again(t('Noch einmal lesen lassen'))}</div>}
      {plan && !asking && !plan.created && <StudioImport view={view} t={t} disabled={busy} collecting={collecting} onErrors={onErrors} />}
      {note && <p>{note}</p>}
    </div>
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={onDiscard}>{t('Verwerfen')}</button>
      {!plan?.written && !plan?.created && !studio?.only && <button type="button" className="secondary-button" disabled={busy || waiting > 0} onClick={onVoiceSettings ?? onContinue}>{onVoiceSettings ? t('Sprachmodell laden') : t('Weiter aufnehmen')}</button>}
      {plan && !asking && edits.drafts.length > 0 && <>
        <label>{t('Spalte')}<select value={columnId} disabled={locked} onChange={event => onColumn(event.target.value)}>
          {columns.map(({ id: known, name, starts }) => <option key={known} value={known}>{starts ? t('{0} (startet Agenten)', name) : name}</option>)}</select></label>
        <button type="button" className="primary-button" disabled={busy || !open.length || !columnId || open.some(({ title }) => !title.trim())} onClick={() => void create(chosen.map(({ on: _, ...draft }) => draft))}>
          {plan.created ? t('Rest anlegen') : t('{0} {0|Karte|Karten} anlegen', open.length)}</button>
      </>}
      {plan && !asking && !plan.created && left > 0 && edits.drafts.length > 0 && <small>{t('Was ohne Karte bleibt, wird danach gelöscht.')}</small>}
    </footer>
  </>;
}
