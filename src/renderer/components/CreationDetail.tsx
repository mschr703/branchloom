import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2, X } from 'lucide-react';
import { modelParts, modelSize, placed } from '../../shared/block-model';
import { canFollow, CREATION_NAME, creationFormats, fitsNeed, nextEndings, type CardNeed, type Creation, type CreationScope } from '../../shared/creations';
import { aimCreation, useCreationAim } from '../creation-aim';
import { showsModel } from '../creation-media';
import { CreationMount } from './CreationMount';
import { creationPhrases } from '../creations-language';
import { useModalDialog } from '../use-modal-dialog';
import type { useCreations } from '../use-creations';
import { checkSaid, NotYet } from './CreationChecks';
import { CreationLook, kindNames } from './CreationThing';
import { CreationLocation } from './CreationCollection';
import { CreationProjectCopy, fileSize } from './CreationProjectCopy';
import { useStudioExtension } from '../use-studio-extension';
import { ModelStage } from './ModelStage';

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

function StudioPreview({ scope, id, model, busy, canPlace }: { scope: CreationScope; id: string; model: string; busy: boolean; canPlace: boolean }) {
  const enabled = useStudioExtension(), t = creationPhrases.useText();
  const [message, setMessage] = useState(''), [opening, setOpening] = useState(false);
  if (!enabled || typeof window.studio.previewCreation !== 'function') return null;
  const preview = async () => {
    setOpening(true); setMessage('');
    try {
      const state = await window.studio.previewCreation({ ...scope, creationId: id, expectedModel: model });
      setMessage(state === 'started' ? t('Vorschau in Studio angefordert.') : state === 'missing' ? t('Roblox Studio mit MCP wurde nicht gefunden.')
        : state === 'failed' ? t('Die Vorschau konnte nicht gestartet werden.') : t('Öffne die Fassung erneut und prüfe die Erweiterung.'));
    } catch { setMessage(t('Die Vorschau konnte nicht gestartet werden.')); }
    finally { setOpening(false); }
  };
  return <><button type="button" className="secondary-button" disabled={busy || opening} onClick={() => void preview()}
    title={t('Öffnet eine eigene lokale Vorschau. Dein Spiel bleibt unverändert.')}>{t('In Roblox Studio ansehen')}</button>
    <small className="creation-note" role="status">{message || t('Öffnet eine eigene lokale Vorschau. Dein Spiel bleibt unverändert.')}</small>
    {canPlace && <CreationMount key={JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, id, model])}
      busy={busy || opening} call={{ ...scope, creationId: id, expectedModel: model }} />}</>;
}

/** One thing the project keeps: what it is called, which cards get it, and everything else that can be done with it. */
export function CreationDetail({ scope, host, item: selected, may: permitted, cards: known, needs, creations, returnTo, onClose, onPass, onReturn, onImprove, onOpenCard, onLocation, onOpen }: {
  scope: CreationScope; /** A team works with this project of mine. */ host?: boolean; item: Creation; may: boolean; cards?: readonly CardChoice[]; /** What is still missing on cards. */ needs: readonly CardNeed[]; creations: ReturnType<typeof useCreations>; returnTo(): HTMLElement | null | undefined; onClose(): void; /** This person can say that it fits. */ onPass?: () => void; /** Or that it does not fit yet. */ onReturn?: (say?: string) => void; onImprove?: () => void; onLocation?: (id: string | null) => void; onOpenCard?: (cardId: string) => void; /** Another version is there now. */ onOpen?: (creationId: string) => void;
}) {
  const t = creationPhrases.useText(), dialog = useModalDialog(returnTo), { busy, error, run, add, save } = creations, aim = useCreationAim(scope.projectId), [playError, setPlayError] = useState<unknown>();
  const [preview, setPreview] = useState<string>(), series = selected.version?.seriesId;
  const active = series ? (creations.view?.collection ?? []).filter(entry => entry.version?.seriesId === series) : [];
  const versions = series ? [...active, ...(creations.view?.past ?? []).filter(entry => entry.version?.seriesId === series)]
    .sort((a, b) => b.version!.number - a.version!.number) : [];
  const item = versions.find(entry => entry.id === preview) ?? selected, viewing = item.id !== selected.id, may = permitted && !viewing;
  const latest = !series || active.every(entry => entry.version!.number <= selected.version!.number);
  // An agent can go on from it, and so can a person with a program of their own.
  const follows = may && canFollow(item) && latest && onOpen && creations.view?.past && nextEndings(item.kind).length > 0;
  const [back, setBack] = useState(false), answer = useRef<HTMLButtonElement>(null), returns = !viewing && item.waits && item.notYet === undefined && onReturn;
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
    // What does not work stays in the field, so that somebody can put it right.
    if (!next || next === item.name) setName(item.name); else await creations.rename(item.id, next);
  };
  const remove = async () => {
    const count = item.cards.length;
    const question = count ? t('„{0}“ auch von {1} {1|Karte|Karten} nehmen und aus der Sammlung entfernen?', item.name, count) : t('„{0}“ aus der Sammlung entfernen?', item.name);
    const lies = creations.view?.copies?.some(({ creationId, state }) => state !== 'gone' && (creationId === item.id || versions.some(({ id }) => id === creationId)));
    if (!window.confirm([question, active.length === 1 && versions.length > 1 && t('Damit entfernst du auch die früheren Fassungen.'), lies && t('Was davon im Projekt liegt, bleibt dort.')].filter(Boolean).join(' '))) return;
    if (await run({ action: 'removeCreation', creationId: item.id })) onClose();
  };

  const file = item.kind === 'map' ? undefined : item.file;
  const formats = file ? [] : creationFormats(item);
  const follow = async () => { const id = await add({ versionOf: item.id, kind: item.kind }); if (id) onOpen!(id); };

  return <dialog ref={dialog} className="creation-detail" aria-label={item.name} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="creation-detail-body">
      {showsModel(item) ? <ModelStage key={item.id} scope={scope} item={item} /> : <CreationLook key={item.id} scope={scope} item={item} onError={setPlayError} />}
      <div className="creation-about">
        <header>{!viewing && item.mine ? <input className="creation-name" aria-label={t('Name')} maxLength={CREATION_NAME} value={name} onChange={event => setName(event.target.value)} onBlur={() => void rename()}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} /> : <h2 className="creation-name">{item.name}</h2>}
          <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={18} aria-hidden /></button></header>
        {(versions.length > 1 || follows) && <section className="creation-location">
          {versions.length > 1 && <label><span>{t('Fassungen')}</span>
            <select value={item.id} disabled={busy || back} onChange={event => setPreview(event.target.value)}>
              {versions.map(entry => <option key={entry.id} value={entry.id}>{t('Fassung {0}', entry.version!.number)} · {entry.name}</option>)}
            </select>
          </label>}
          {follows && <button type="button" className="text-button" disabled={busy} onClick={() => void follow()}>{t('Eigene Datei als neue Fassung')}</button>}
          {viewing && <button type="button" className="text-button" onClick={() => setPreview(undefined)}>{t('Zurück zu Fassung {0}', selected.version!.number)}</button>}
        </section>}
        {(item.by || file || item.roblox || parts) && <p className="creation-note">{[parts && t(kindNames[item.kind]), item.by && t('Von {0}', item.by), file && `${file.file}, ${fileSize(file.size)}`, item.roblox && `Roblox ${item.roblox}`, parts && t('{0} {0|Teil|Teile}', placed(parts).length), parts && t('{0} Studs', modelSize(parts).map(side => side.toLocaleString(t.language)).join(' × '))].filter(Boolean).join(' · ')}</p>}
        {file && !item.here && <p className="creation-note">{item.by ? t('Die Datei liegt auf dem Computer von {0}.', item.by) : t.message('Die Datei liegt auf einem anderen Computer.')} <button type="button" className="text-button" disabled={busy} onClick={() => void add({ creationId: item.id })}>{t('Dieselbe Datei hier wählen')}</button></p>}
        {item.waits && (viewing || item.notYet !== undefined || !onPass) && <p className="creation-note">{checkSaid(t, item)}</p>}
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
        <CreationProjectCopy key={item.id} may={permitted} {...{ scope, host, item, versions, titles, creations, onOpen }} />
        {(error ?? playError) !== undefined && <p role="alert" className="inline-error">{t.message(error ?? playError)}</p>}
        {back && returns && <NotYet busy={busy} onSend={returns} onClose={() => { setBack(false); answer.current?.focus(); }} />}
        <footer>
          {!viewing && item.waits && onPass && <button type="button" className="primary-button" disabled={busy} onClick={onPass}>{t('Passt')}</button>}
          {returns && <button ref={answer} type="button" className="secondary-button" aria-expanded={back} disabled={busy} onClick={() => setBack(!back)}>{t('Noch nicht')}</button>}
          {!viewing && latest && onImprove && <button type="button" className="secondary-button" onClick={onImprove}>{t('Nachbessern')}</button>}
          {item.roblox && <button type="button" className="secondary-button" disabled={busy} onClick={listen}>{t('Bei Roblox anhören')}</button>}
          {item.model && <StudioPreview key={item.id} scope={scope} id={item.id} model={item.model} busy={busy} canPlace={may && latest && !item.waits} />}
          {formats.length > 0 && <span className="creation-files" role="group" aria-label={t('Als Datei speichern')} title={t('Als Datei speichern')}><Download size={15} aria-hidden />
            {formats.map(format => <button key={format} type="button" className="text-button" disabled={busy} onClick={() => void save(item.id, format)}>{format.toUpperCase()}</button>)}</span>}
          {file && item.here && <button type="button" className="secondary-button" disabled={busy} onClick={() => void save(item.id, 'file')}>{t('Als Datei speichern')}</button>}
          {!viewing && item.mine && <button type="button" className="icon-button" disabled={busy} aria-label={t('Aus der Sammlung entfernen')} title={t('Aus der Sammlung entfernen')} onClick={() => void remove()}><Trash2 size={16} aria-hidden /></button>}
        </footer>
      </div>
    </div>
  </dialog>;
}
