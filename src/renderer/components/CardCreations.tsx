import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { CardCreations as Hung, CreationScope } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { DrawingImage } from './CreationStudio';
import './creations.css';

/** One small line with what hangs on this card. Without anything there is nothing to see. */
export function CardCreations({ projectId, team, cardId }: CreationScope & { cardId: string }) {
  const t = creationPhrases.useText(), [hung, setHung] = useState<Hung>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const scope = { projectId, cardId, ...(team && { team }) }, key = JSON.stringify(scope);
  useEffect(() => {
    let live = true;
    setHung(undefined); setError(undefined);
    // Without an answer the card stays as it is. The start shows what the agent really gets.
    void window.studio.cardCreations?.(scope)?.then(found => { if (live) setHung(found); }, () => {});
    return () => { live = false; };
  }, [key]);
  if (!hung?.items.length) return null;
  const take = async (creationId: string) => {
    setBusy(true); setError(undefined);
    try { setHung(await window.studio.cardCreations({ ...scope, creationId })); } catch (reason) { setError(reason); } finally { setBusy(false); }
  };
  return <div className="card-creations"><strong>{t('Icons')}</strong>
    <ul>{hung.items.map(item => <li key={item.id} title={item.name}><DrawingImage {...item} />
      {hung.may && <button type="button" disabled={busy} aria-label={t('„{0}“ von dieser Karte nehmen', item.name)} title={t('„{0}“ von dieser Karte nehmen', item.name)} onClick={() => void take(item.id)}><X size={11} aria-hidden /></button>}</li>)}</ul>
    {error !== undefined && <p className="inline-error" role="alert">{t.message(error)}</p>}
  </div>;
}
