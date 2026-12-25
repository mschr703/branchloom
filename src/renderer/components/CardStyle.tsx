import { useEffect, useState } from 'react';
import type { CardStyleView, StyleScope } from '../../shared/project-style';
import { stylePhrases } from '../project-style-language';
import { StyleSwatches } from './ProjectStyle';
import './project-style.css';
import './team-agent-setup.css';

/** One small line: which style the agent at this card gets, and a switch for this card alone. Without a style there is nothing to see. */
export function CardStyle({ projectId, team, cardId, mayChange }: StyleScope & { cardId: string; mayChange: boolean }) {
  const t = stylePhrases.useText(), [view, setView] = useState<CardStyleView>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const scope = { projectId, cardId, ...(team && { team }) }, key = JSON.stringify(scope);
  useEffect(() => {
    let live = true;
    setView(undefined); setError(undefined);
    // Without an answer the card stays as it is. The start shows what the agent really gets.
    void window.studio.cardStyle?.(scope)?.then(found => { if (live) setView(found); }, () => {});
    return () => { live = false; };
  }, [key]);
  if (!view?.style) return null;
  const { style, on } = view, name = t('Stil fürs Projekt');
  const change = async () => {
    setBusy(true); setError(undefined);
    try { setView(await window.studio.cardStyle({ ...scope, on: !on })); } catch (reason) { setError(reason); } finally { setBusy(false); }
  };
  return <div className="card-style" data-off={!on || undefined}>
    <StyleSwatches colours={style.colours} />
    <span><strong>{name}</strong><small>{on ? style.summary : t('Für diese Karte aus')}</small></span>
    {mayChange && <button type="button" className="team-agent-start" role="switch" aria-checked={on} disabled={busy} aria-label={t('Stil für diese Karte verwenden')} title={t('Stil für diese Karte verwenden')} onClick={() => void change()}><span aria-hidden /></button>}
    {error !== undefined && <p className="inline-error" role="alert">{t.message(error)}</p>}
  </div>;
}
