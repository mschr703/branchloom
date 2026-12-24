import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { laterCard } from '../later-card';
import { cardFieldLabels, lostConnection } from './team-card-fields-language';

type CardTitle = { id: string; title: string; revision: number };
const TRIES = 3;
type Edit = { cardId: string; title: string; baseTitle: string; baseRevision: number };

/** A canonical title needs an explicit owner/admin decision; shared prose remains in the live draft. */
export function TeamCardTitleControl({ workspaceId, projectId, expectedMemberId, card, offline = false, onReload, onSaved, onEditing }: {
  workspaceId: string; projectId: string; expectedMemberId?: string; card: CardTitle; offline?: boolean;
  onReload: () => Promise<void>; onSaved?: () => void; onEditing?: (dirty: boolean) => void;
}) {
  const language = useUiLanguage();
  const t = cardFieldLabels(language);
  const [edit, setEdit] = useState<Edit>({ cardId: card.id, title: card.title,
    baseTitle: card.title, baseRevision: card.revision });
  const [operation, setOperation] = useState<'saving' | 'loading' | null>(null);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const pending = useRef<{ title: string; expectedRevision: number; mutationId: string } | null>(null);
  const latestCard = useRef(card);
  latestCard.current = card;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // A refused title stays explained until it is typed again, saved or dropped. A new revision alone explains nothing.
  useEffect(() => { setConflict(false); }, [card.id]);
  useEffect(() => {
    setEdit((current) => {
      if (current.cardId !== card.id || current.title === current.baseTitle) {
        return { cardId: card.id, title: card.title, baseTitle: card.title, baseRevision: card.revision };
      }
      return current;
    });
  }, [card.id, card.title, card.revision]);

  const protectedTitle = card.title === '[Sensitive title hidden]';
  const changed = edit.title.trim() !== edit.baseTitle;
  // Moving a card also raises its revision. Only another title makes this entry outdated.
  // An uncertain save keeps its original revision, so repeating it stays the same request.
  const baseRevision = !uncertain && operation !== 'saving' && card.id === edit.cardId && card.title === edit.baseTitle
    ? card.revision : edit.baseRevision;
  const stale = card.revision !== baseRevision;
  const valid = Boolean(edit.title.trim()) && edit.title.trim().length <= 160;
  const locked = operation !== null || offline;
  const dirty = !protectedTitle && (changed || uncertain || operation === 'saving');
  useEffect(() => { onEditing?.(dirty); }, [dirty, onEditing]);
  useEffect(() => () => onEditing?.(false), [onEditing]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || protectedTitle || !changed || !valid || (stale && !uncertain)) return;
    const request = pending.current?.title === edit.title.trim() &&
      pending.current.expectedRevision === baseRevision ? pending.current :
      { title: edit.title.trim(), expectedRevision: baseRevision, mutationId: crypto.randomUUID() };
    pending.current = request;
    setOperation('saving'); setError(''); setConflict(false);
    try { await send(request, TRIES - 1); }
    finally { if (mounted.current) setOperation(null); }
  }

  async function send(request: NonNullable<typeof pending.current>, triesLeft: number): Promise<void> {
    pending.current = request;
    setEdit((current) => ({ ...current, baseRevision: request.expectedRevision }));
    try {
      const saved = await window.studio.setTeamCardTitle({ workspaceId, projectId, expectedMemberId, cardId: card.id, ...request });
      if (!mounted.current) return;
      setEdit({ cardId: card.id, title: saved.title, baseTitle: saved.title, baseRevision: saved.revision });
      pending.current = null;
      setUncertain(false);
      setConfirmReplace(false);
      setOperation('loading');
      onSaved?.();
      try { await onReload(); }
      catch { setError(t('titleSavedNotLoaded')); }
    } catch (reason) {
      const message = failureText(reason);
      const transportUnknown = lostConnection(message);
      if (!transportUnknown) pending.current = null;
      setUncertain(transportUnknown);
      if (/(?:Card|Team data) changed/.test(message)) {
        try { await onReload(); }
        catch { if (mounted.current) setConflict(true); return; }
        const fresh = await laterCard(latestCard, request.expectedRevision);
        if (!mounted.current) return;
        // Somebody moved the card or changed another field. The title is still the one this entry replaces.
        if (triesLeft > 0 && fresh?.id === card.id && fresh.title === edit.baseTitle)
          return send({ title: request.title, expectedRevision: fresh.revision, mutationId: crypto.randomUUID() }, triesLeft - 1);
        setConflict(true);
      } else setError(transportUnknown ? t('titleUncertain') : message);
    }
  }

  async function refresh() {
    if (locked) return;
    if (changed && !confirmReplace) { setConfirmReplace(true); return; }
    setOperation('loading');
    try {
      await onReload();
      const current = latestCard.current;
      setEdit({ cardId: current.id, title: current.title, baseTitle: current.title, baseRevision: current.revision });
      pending.current = null;
      setUncertain(false);
      setConfirmReplace(false);
      setError(''); setConflict(false);
    } catch { setError(t('titleKept')); }
    finally { setOperation(null); }
  }

  return <form className="team-card-title-control" aria-label={t('titleForm')}
    onSubmit={(event) => void save(event)}>
    <div className="team-card-title-heading"><strong>{t('title')}</strong><span>{t('binding')}</span></div>
    {protectedTitle ? <p>{t('titleProtected')}</p> : <>
      <div className="team-card-title-row"><input id={`team-card-title-${card.id}`} aria-label={t('title')}
        value={edit.title} maxLength={160} disabled={locked} onChange={(event) => {
          if (locked) return;
          const title = event.currentTarget.value;
          setEdit((current) => ({ ...current, title }));
          pending.current = null; setUncertain(false); setError(''); setConflict(false);
          setConfirmReplace(false);
        }} />
        <button type="submit" className="secondary-button small" disabled={locked || !changed || !valid || (stale && !uncertain)}>
          {t(uncertain ? 'verify' : 'titleApply')}</button></div>
      {stale && changed && !uncertain ? <div className="team-card-title-stale" role="status">{t('titleStale', card.title)} <button type="button" className="text-button" disabled={locked}
        onClick={() => { setEdit(current => ({ ...current, baseTitle: card.title, baseRevision: card.revision })); setConflict(false); setConfirmReplace(false); }}>{t('keepMine')}</button></div> : null}
      {(stale || error || conflict) ? <><button type="button" className="text-button" disabled={locked}
        onClick={() => void refresh()}>{t(confirmReplace ? 'titleDiscard' : 'reload')}</button>
        {confirmReplace ? <p className="team-card-title-stale" role="status">{t('titleDiscardHint')}</p> : null}</> : null}
      {error || (conflict && !stale) ? <p className="inline-error" role="alert">{error ? shownFailure(language, error) : t('titleChanged')}</p> : null}
    </>}
  </form>;
}
