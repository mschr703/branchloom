import { useEffect, useState } from 'react';
import { Blocks, X } from 'lucide-react';
import { blockLimits, type BlockPlace, type CardBlocks as View } from '../../shared/building-blocks';
import { blockPhrases } from '../building-block-language';
import { BLOCKS_CHANGED } from './SaveBlock';
import { useCardBrief } from './TeamCardBrief';
import './building-blocks.css';

/** One small line: which saved work the agent of this card gets. Who has none saved never sees it. */
export function CardBlocks({ projectId, team, cardId, title, description, revision, offline = false }: BlockPlace & {
  cardId: string; title: string; /** Only known here on an own card. */ description?: string; /** The revision of a team card, whose approved text has to be read. */ revision?: number; offline?: boolean;
}) {
  const t = blockPhrases.useText(), [held, setHeld] = useState<{ cardId: string; view: View }>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const view = held?.cardId === cardId ? held.view : undefined, any = !!view?.blocks.length;
  const [brief] = useCardBrief(team && any && revision !== undefined ? { workspaceId: team.workspaceId, projectId, expectedMemberId: team.expectedMemberId, cardId, expectedRevision: revision } : null, true, offline);
  const text = [title, description, brief?.state === 'ready' ? brief.text : ''].filter(Boolean).join('\n'), input = { cardId, projectId, ...(team && { workspaceId: team.workspaceId }), text };
  useEffect(() => {
    let live = true;
    // Without an answer the card stays as it is. The start shows what the agent really gets.
    const read = () => void window.studio.cardBlocks?.(input)?.then(found => { if (live) setHeld({ cardId, view: found }); }, () => {});
    read();
    window.addEventListener(BLOCKS_CHANGED, read);
    return () => { live = false; window.removeEventListener(BLOCKS_CHANGED, read); };
  }, [JSON.stringify(input)]);
  useEffect(() => { setError(undefined); }, [cardId]);
  if (!view || !any) return null;
  const change = async (id: string, on: boolean) => {
    setBusy(true); setError(undefined);
    try { setHeld({ cardId, view: await window.studio.cardBlocks({ ...input, change: { id, on } }) }); } catch (reason) { setError(reason); } finally { setBusy(false); }
  };
  const byId = new Map(view.blocks.map(block => [block.id, block])), given = view.given.flatMap(({ id }) => byId.get(id) ?? []);
  const suggested = view.suggested.flatMap(id => byId.get(id) ?? []).filter(block => !given.includes(block)).slice(0, 2), left = view.blocks.filter(block => !given.includes(block));
  return <div className="card-blocks">
    {given.length > 0 && <div><Blocks size={16} aria-hidden /><strong>{t('Baustein für den Agenten')}</strong>
      <ul>{given.map(({ id, name, about }) => <li key={id}><bdi title={about || undefined}>{name}</bdi>
        <button type="button" className="icon-button" disabled={busy} aria-label={t('„{0}“ nicht mitgeben', name)} title={t('„{0}“ nicht mitgeben', name)} onClick={() => void change(id, false)}><X size={14} aria-hidden /></button></li>)}</ul></div>}
    {suggested.map(({ id, name }) => <div key={id} role="group" aria-label={name}><Blocks size={16} aria-hidden /><span>{t('Meint die Karte deinen Baustein „{0}“?', name)}</span>
      <button type="button" className="secondary-button small" disabled={busy} onClick={() => void change(id, true)}>{t('Mitgeben')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void change(id, false)}>{t('Nein')}</button></div>)}
    {left.length > 0 && given.length < blockLimits.perCard && !suggested.length && <select value="" disabled={busy} aria-label={t('Baustein mitgeben')} onChange={event => void change(event.target.value, true)}>
      <option value="" disabled>{t('Baustein mitgeben')}</option>{left.map(({ id, name, from }) => <option key={id} value={id}>{from ? `${name} (${from})` : name}</option>)}</select>}
    {error !== undefined && <p className="inline-error" role="alert">{t.message(error)}</p>}
  </div>;
}
