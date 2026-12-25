import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2, X } from 'lucide-react';
import { CREATION_NAME, type Creation, type CreationScope } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { useModalDialog } from '../use-modal-dialog';
import type { useCreations } from '../use-creations';
import { DrawingImage } from './CreationStudio';

export interface CardChoice { id: string; title: string; completedAt?: string | null; archivedAt?: string | null }
const FOUND = 6;

/** One thing the project keeps: what it is called, which cards get it, and everything else that can be done with it. */
export function CreationDetail({ scope, item, may, cards: here, creations, returnTo, onClose, onImprove, onOpenCard }: {
  scope: CreationScope; item: Creation; may: boolean; cards?: readonly CardChoice[]; creations: ReturnType<typeof useCreations>; returnTo(): HTMLElement | null | undefined; onClose(): void; onImprove?: () => void; onOpenCard?: (cardId: string) => void;
}) {
  const t = creationPhrases.useText(), dialog = useModalDialog(returnTo), { busy, error, run, save } = creations;
  const [name, setName] = useState(item.name), [read, setRead] = useState<readonly CardChoice[]>(), [query, setQuery] = useState(''), search = useRef<HTMLInputElement>(null), { projectId, team } = scope;
  // The first field would be the name, but nobody comes here to change that.
  useLayoutEffect(() => { search.current?.focus(); }, []);
  useEffect(() => { setName(item.name); }, [item.name]);
  useEffect(() => {
    if (here || !team) return;
    let live = true;
    void window.studio.teamBoard({ workspaceId: team.workspaceId, projectId, expectedMemberId: team.expectedMemberId }).then(board => { if (live) setRead(board.cards); }, () => { if (live) setRead([]); });
    return () => { live = false; };
  }, []);
  const cards = here ?? read ?? [], titles = useMemo(() => new Map(cards.map(card => [card.id, card.title])), [cards]);
  const wanted = query.trim().toLocaleLowerCase(), found = cards.filter(card => !card.completedAt && !card.archivedAt && !item.cards.includes(card.id) && card.title.toLocaleLowerCase().includes(wanted)).slice(0, FOUND);
  const hang = async (cardId: string, on: boolean) => { if (await run({ action: 'hangCreation', creationId: item.id, cardId, on }) && on) { setQuery(''); search.current?.focus(); } };
  const rename = async () => {
    const next = name.replace(/\s+/gu, ' ').trim();
    if (!next || next === item.name || !await run({ action: 'renameCreation', creationId: item.id, name: next })) setName(item.name);
  };
  const remove = async () => {
    const count = item.cards.length;
    if (!window.confirm(count ? t('„{0}“ auch von {1} {1|Karte|Karten} nehmen und aus der Sammlung entfernen?', item.name, count) : t('„{0}“ aus der Sammlung entfernen?', item.name))) return;
    if (await run({ action: 'removeCreation', creationId: item.id })) onClose();
  };

  return <dialog ref={dialog} className="creation-detail" aria-label={item.name} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="creation-detail-body">
      <div className="creation-field">{item.svg && <DrawingImage svg={item.svg} name={item.name} />}</div>
      <div className="creation-about">
        <header>{item.mine ? <input className="creation-name" aria-label={t('Name')} maxLength={CREATION_NAME} value={name} onChange={event => setName(event.target.value)} onBlur={() => void rename()}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} /> : <h2 className="creation-name">{item.name}</h2>}
          <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={18} aria-hidden /></button></header>
        {item.by && <p className="creation-note">{t('Von {0}', item.by)}</p>}
        {item.cards.length > 0 && <section aria-label={t('Hängt an')}><h3>{t('Hängt an')}</h3>
          <ul className="creation-cards">{item.cards.map(cardId => { const title = titles.get(cardId) ?? t('Karte {0}', `#${cardId.slice(0, 6)}`); return <li key={cardId}>
            {onOpenCard ? <button type="button" className="text-button" onClick={() => { onClose(); onOpenCard(cardId); }}>{title}</button> : <span>{title}</span>}
            {may && <button type="button" className="icon-button" disabled={busy} aria-label={t('Von „{0}“ abnehmen', title)} title={t('Von „{0}“ abnehmen', title)} onClick={() => void hang(cardId, false)}><X size={14} aria-hidden /></button>}</li>; })}</ul></section>}
        {may && <section aria-label={t('An Karte hängen')}><h3>{t('An Karte hängen')}</h3>
          <label className="creation-search"><Search size={15} aria-hidden /><input ref={search} type="search" value={query} maxLength={120} aria-label={t('Karte suchen')} placeholder={t('Karte suchen')} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && wanted && found[0]) { event.preventDefault(); void hang(found[0].id, true); } }} /></label>
          {found.length ? <ul className="creation-cards-found">{found.map(card => <li key={card.id}><button type="button" disabled={busy} onClick={() => void hang(card.id, true)}>{card.title}</button></li>)}</ul>
            : (here || read) && (wanted || !item.cards.length) && <p className="creation-note">{t('Keine offene Karte gefunden.')}</p>}
          <p className="creation-note">{t('Der Agent dieser Karte bekommt das Icon als Datei.')}</p></section>}
        {error !== undefined && <p role="alert" className="inline-error">{t.message(error)}</p>}
        <footer>
          {onImprove && <button type="button" className="secondary-button" onClick={onImprove}>{t('Nachbessern')}</button>}
          {item.svg && <span className="creation-files" role="group" aria-label={t('Als Datei speichern')} title={t('Als Datei speichern')}><Download size={15} aria-hidden />
            {(['png', 'svg'] as const).map(format => <button key={format} type="button" className="text-button" disabled={busy} onClick={() => void save(item.id, format)}>{format.toUpperCase()}</button>)}</span>}
          {item.mine && <button type="button" className="icon-button" disabled={busy} aria-label={t('Aus der Sammlung entfernen')} title={t('Aus der Sammlung entfernen')} onClick={() => void remove()}><Trash2 size={16} aria-hidden /></button>}
        </footer>
      </div>
    </div>
  </dialog>;
}
