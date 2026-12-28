import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2, X } from 'lucide-react';
import { modelParts, modelSize, placed } from '../../shared/block-model';
import { CREATION_NAME, fitsNeed, type CardNeed, type Creation, type CreationScope } from '../../shared/creations';
import { aimCreation, useCreationAim } from '../creation-aim';
import { showsModel } from '../creation-media';
import { creationPhrases } from '../creations-language';
import { useModalDialog } from '../use-modal-dialog';
import type { useCreations } from '../use-creations';
import { checkSaid, NotYet } from './CreationChecks';
import { CreationThing, kindNames, ListenButton } from './CreationThing';
import { CreationLocation } from './CreationCollection';
import { ModelStage } from './ModelStage';

const size = (bytes: number) => bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1_000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
export interface CardChoice { id: string; title: string; completedAt?: string | null; archivedAt?: string | null }
const FOUND = 6;

/** The cards of a team are read once somebody needs their names. */
export function useCardChoices({ projectId, team }: CreationScope, here: readonly CardChoice[] | undefined, wanted: boolean): readonly CardChoice[] | undefined {
  const [read, setRead] = useState<readonly CardChoice[]>(), asks = wanted && !here && Boolean(team);
  useEffect(() => {
    if (!asks || typeof window.studio.teamBoard !== 'function') return;
    let live = true;
    void window.studio.teamBoard({ workspaceId: team!.workspaceId, projectId, expectedMemberId: team!.expectedMemberId }).then(board => { if (live) setRead(board.cards); }, () => { if (live) setRead([]); });
    return () => { live = false; };
  }, [asks]);
  return here ?? read;
}

/** One thing the project keeps: what it is called, which cards get it, and everything else that can be done with it. */
export function CreationDetail({ scope, item, may, cards: known, needs, creations, returnTo, onClose, onPass, onReturn, onImprove, onOpenCard, onLocation }: {
  scope: CreationScope; item: Creation; may: boolean; cards?: readonly CardChoice[]; /** What is still missing on cards. */ needs: readonly CardNeed[]; creations: ReturnType<typeof useCreations>; returnTo(): HTMLElement | null | undefined; onClose(): void; /** This person can say that it fits. */ onPass?: () => void; /** Or that it does not fit yet. */ onReturn?: (say?: string) => void; onImprove?: () => void; onLocation?: (id: string | null) => void; onOpenCard?: (cardId: string) => void;
}) {
  const t = creationPhrases.useText(), dialog = useModalDialog(returnTo), { busy, error, run, add, save } = creations, aim = useCreationAim(scope.projectId), [playError, setPlayError] = useState<unknown>();
  const [back, setBack] = useState(false), answer = useRef<HTMLButtonElement>(null), returns = item.waits && item.notYet === undefined && onReturn;
  const [name, setName] = useState(item.name), [query, setQuery] = useState(''), search = useRef<HTMLInputElement>(null);
  // The first field would be the name, but nobody comes here to change that.
  useLayoutEffect(() => { search.current?.focus(); }, []);
  useEffect(() => { setName(item.name); }, [item.name]);
  const cards = known ?? [], wants = needs.filter(need => fitsNeed(need.kind, item.kind)).sort((a, b) => Number(b.id === aim?.needId) - Number(a.id === aim?.needId)).slice(0, FOUND), titles = useMemo(() => new Map(cards.map(card => [card.id, card.title])), [cards]);
  const wanted = query.trim().toLocaleLowerCase(), found = cards.filter(card => !card.completedAt && !card.archivedAt && !item.cards.includes(card.id) && card.title.toLocaleLowerCase().includes(wanted)).slice(0, FOUND);
  const hang = async (cardId: string, on: boolean, needId?: string) => {
    if (!await run({ action: 'hangCreation', creationId: item.id, cardId, on, ...(needId && { needId }) }) || !on) return;
    if (needId && needId === aim?.needId) aimCreation(undefined);
    setQuery(''); search.current?.focus();
  };
  const parts = useMemo(() => item.model === undefined ? undefined : modelParts(item.model), [item.model]);
  const listen = () => void run({ action: 'openSound', creationId: item.id });
  const rename = async () => {
    const next = name.replace(/\s+/gu, ' ').trim();
    if (!next || next === item.name || !await run({ action: 'renameCreation', creationId: item.id, name: next })) setName(item.name);
  };
  const remove = async () => {
    const count = item.cards.length;
    if (!window.confirm(count ? t('„{0}“ auch von {1} {1|Karte|Karten} nehmen und aus der Sammlung entfernen?', item.name, count) : t('„{0}“ aus der Sammlung entfernen?', item.name))) return;
    if (await run({ action: 'removeCreation', creationId: item.id })) onClose();
  };

  const file = item.kind === 'map' ? undefined : item.file;
  const formats = item.svg ? ['png', 'svg'] as const : parts && ['glb', 'rbxmx'] as const;

  return <dialog ref={dialog} className="creation-detail" aria-label={item.name} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="creation-detail-body">
      {showsModel(item) ? <ModelStage scope={scope} item={item} /> : <div className="creation-field"><CreationThing scope={scope} item={item} name={item.name} />{!item.roblox && <ListenButton scope={scope} item={item} onOpen={listen} onError={setPlayError} />}</div>}
      <div className="creation-about">
        <header>{item.mine ? <input className="creation-name" aria-label={t('Name')} maxLength={CREATION_NAME} value={name} onChange={event => setName(event.target.value)} onBlur={() => void rename()}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} /> : <h2 className="creation-name">{item.name}</h2>}
          <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={18} aria-hidden /></button></header>
        {(item.by || file || item.roblox || parts) && <p className="creation-note">{[parts && t(kindNames[item.kind]), item.by && t('Von {0}', item.by), file && `${file.file}, ${size(file.size)}`, item.roblox && `Roblox ${item.roblox}`, parts && t('{0} {0|Teil|Teile}', placed(parts).length), parts && t('{0} Studs', modelSize(parts).map(side => side.toLocaleString(t.language)).join(' × '))].filter(Boolean).join(' · ')}</p>}
        {file && !item.here && <p className="creation-note">{item.by ? t('Die Datei liegt auf dem Computer von {0}.', item.by) : t.message('Die Datei liegt auf einem anderen Computer.')} <button type="button" className="text-button" disabled={busy} onClick={() => void add({ creationId: item.id })}>{t('Dieselbe Datei hier wählen')}</button></p>}
        {item.waits && (item.notYet !== undefined || !onPass) && <p className="creation-note">{checkSaid(t, item)}</p>}
        {may && item.mine && onLocation && !!creations.view?.folders?.length &&
          <CreationLocation item={item} folders={creations.view.folders} creations={creations} onLocation={onLocation} />}
        {item.cards.length > 0 && <section aria-label={t('Hängt an')}><h3>{t('Hängt an')}</h3>
          <ul className="creation-cards">{item.cards.map(cardId => { const title = titles.get(cardId) ?? t('Karte {0}', `#${cardId.slice(0, 6)}`); return <li key={cardId}>
            {onOpenCard ? <button type="button" className="text-button" onClick={() => { onClose(); onOpenCard(cardId); }}>{title}</button> : <span>{title}</span>}
            {may && <button type="button" className="icon-button" disabled={busy} aria-label={t('Von „{0}“ abnehmen', title)} title={t('Von „{0}“ abnehmen', title)} onClick={() => void hang(cardId, false)}><X size={14} aria-hidden /></button>}</li>; })}</ul></section>}
        {may && wants.length > 0 && <section aria-label={t('Fehlt noch')}><h3>{t('Fehlt noch')}</h3>
          <ul className="creation-cards-found">{wants.map(need => <li key={need.id}><button type="button" disabled={busy} onClick={() => void hang(need.cardId, true, need.id)}>{need.name}<small>{titles.get(need.cardId)}</small></button></li>)}</ul></section>}
        {may && <section aria-label={t('An Karte hängen')}><h3>{t('An Karte hängen')}</h3>
          <label className="creation-search"><Search size={15} aria-hidden /><input ref={search} type="search" value={query} maxLength={120} aria-label={t('Karte suchen')} placeholder={t('Karte suchen')} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && wanted && found[0]) { event.preventDefault(); void hang(found[0].id, true); } }} /></label>
          {found.length ? <ul className="creation-cards-found">{found.map(card => <li key={card.id}><button type="button" disabled={busy} onClick={() => void hang(card.id, true)}>{card.title}</button></li>)}</ul>
            : known && (wanted || !item.cards.length) && <p className="creation-note">{t('Keine offene Karte gefunden.')}</p>}
          <p className="creation-note">{t(item.roblox ? 'Der Agent dieser Karte bekommt die Nummer bei Roblox.' : 'Der Agent dieser Karte bekommt es als Datei.')}</p></section>}
        {(error ?? playError) !== undefined && <p role="alert" className="inline-error">{t.message(error ?? playError)}</p>}
        {back && returns && <NotYet busy={busy} onSend={returns} onClose={() => { setBack(false); answer.current?.focus(); }} />}
        <footer>
          {item.waits && onPass && <button type="button" className="primary-button" disabled={busy} onClick={onPass}>{t('Passt')}</button>}
          {returns && <button ref={answer} type="button" className="secondary-button" aria-expanded={back} disabled={busy} onClick={() => setBack(!back)}>{t('Noch nicht')}</button>}
          {onImprove && <button type="button" className="secondary-button" onClick={onImprove}>{t('Nachbessern')}</button>}
          {item.roblox && <button type="button" className="secondary-button" disabled={busy} onClick={listen}>{t('Bei Roblox anhören')}</button>}
          {formats && <span className="creation-files" role="group" aria-label={t('Als Datei speichern')} title={t('Als Datei speichern')}><Download size={15} aria-hidden />
            {formats.map(format => <button key={format} type="button" className="text-button" disabled={busy} onClick={() => void save(item.id, format)}>{format.toUpperCase()}</button>)}</span>}
          {file && item.here && <button type="button" className="secondary-button" disabled={busy} onClick={() => void save(item.id, 'file')}>{t('Als Datei speichern')}</button>}
          {item.mine && <button type="button" className="icon-button" disabled={busy} aria-label={t('Aus der Sammlung entfernen')} title={t('Aus der Sammlung entfernen')} onClick={() => void remove()}><Trash2 size={16} aria-hidden /></button>}
        </footer>
      </div>
    </div>
  </dialog>;
}
