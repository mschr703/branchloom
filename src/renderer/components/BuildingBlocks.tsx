import { useEffect, useId, useRef, useState } from 'react';
import { Blocks, ChevronDown, Plus } from 'lucide-react';
import { blockLimits, type BlockPlace, type BuildingBlock, type BuildingBlockDetails } from '../../shared/building-blocks';
import { isTodoColumn } from '../../shared/queue-route';
import { blockPhrases, type BlockText } from '../building-block-language';
import { fileSize } from '../file-size';
import { readStarterPlace } from '../starter-place';
import { BlockFiles } from './BlockFiles';
import { BLOCKS_CHANGED, SaveBlock } from './SaveBlock';
import './building-blocks.css';

export const hasBlocks = () => typeof window.studio?.buildingBlocks === 'function';
const day = { day: 'numeric', month: 'short', year: 'numeric' } as const;

/** The saved work of this person. From here it goes into the project that is open, as a card. */
export function BuildingBlocks({ place, project, query, onOpenCard }: {
  /** The project that is open. */ place?: BlockPlace; project?: string; query: string; onOpenCard?: (cardId: string) => void;
}) {
  const t = blockPhrases.useText(), [blocks, setBlocks] = useState<BuildingBlock[]>(), [error, setError] = useState<unknown>(), [message, setMessage] = useState('');
  const [open, setOpen] = useState<{ id: string; use: boolean }>(), [saving, setSaving] = useState(false), [busy, setBusy] = useState(false);
  const load = () => window.studio.buildingBlocks().then(found => { setBlocks(found); setError(undefined); }, setError);
  useEffect(() => { void load(); }, []);
  const told = (found: BuildingBlock[]) => { setBlocks(found); window.dispatchEvent(new CustomEvent(BLOCKS_CHANGED)); };
  const wanted = query.trim().toLocaleLowerCase(), listed = blocks?.filter(({ name, about, from }) => [name, about, from].some(text => text.toLocaleLowerCase().includes(wanted)));
  const toggle = (id: string, use: boolean) => { setMessage(''); setOpen(open?.id === id && open.use === use ? undefined : { id, use }); };
  async function change(task: () => Promise<BuildingBlock[]>): Promise<unknown> {
    setBusy(true);
    try { told(await task()); return undefined; } catch (reason) { return reason; } finally { setBusy(false); }
  }
  const remove = async (block: BuildingBlock) => {
    if (!window.confirm(t('Baustein „{0}“ mit allen seinen Dateien löschen?', block.name))) return undefined;
    const reason = await change(() => window.studio.changeBuildingBlock({ action: 'delete', id: block.id }));
    if (reason === undefined) setOpen(undefined);
    return reason;
  };
  return <div className="building-blocks">
    {message && <p role="status">{message}</p>}
    {error !== undefined && <p role="alert">{t.message(error)}</p>}
    {!blocks && error === undefined && <p role="status">{t('Bausteine werden gelesen …')}</p>}
    {listed?.map(block => {
      const shown = open?.id === block.id ? open : undefined, { game } = block;
      return <article key={block.id}>
        <Blocks size={22} aria-hidden />
        <div>
          <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={!!shown && !shown.use} onClick={() => toggle(block.id, false)}><bdi>{block.name}</bdi><ChevronDown size={16} aria-hidden /></button></h3>
          {block.about && <p className="extension-excerpt"><bdi>{block.about}</bdi></p>}
          <small>{[block.from && t('aus „{0}“', block.from), game ? t('{0} {0|Objekt|Objekte} aus Roblox Studio', game.objects) : t('{0} {0|Datei|Dateien}', block.files), t.date(block.savedAt, day)].filter(Boolean).join(' · ')}</small>
        </div>
        {onOpenCard && <div className="extension-actions">
          <button type="button" className="secondary-button" disabled={busy || !place} title={place ? undefined : t('Öffne zuerst das Projekt, in das er soll.')} aria-expanded={!!shown?.use} aria-label={t('„{0}“ hier einbauen', block.name)} onClick={() => toggle(block.id, true)}>{t('Einbauen')}</button>
        </div>}
        {shown && (shown.use && place && onOpenCard ? <UseBlock block={block} place={place} t={t} onCreated={onOpenCard} />
          : <BlockDetails key={block.name + block.savedAt} block={block} busy={busy} t={t} onRemove={() => remove(block)} onRename={(name, about) => change(() => window.studio.changeBuildingBlock({ action: 'rename', id: block.id, name, about }))} />)}
      </article>;
    })}
    {blocks && !wanted && <article>
      <Plus size={22} aria-hidden />
      <div><h3>{t('Neuer Baustein')}</h3>
        <p>{t('Speichere hier, was gut geworden ist, zum Beispiel einen Shop oder ein Türsystem. In jedem anderen Projekt reicht dann auf einer Karte „Nimm meinen Shop“, und der Agent baut ihn ein.')}</p></div>
      <div className="extension-actions"><button type="button" className="secondary-button" aria-haspopup="dialog" disabled={busy} aria-label={t('Neuer Baustein')} onClick={() => { setMessage(''); setSaving(true); }}>{t('Anlegen')}</button></div>
    </article>}
    {listed?.length === 0 && wanted && <p role="status">{t('Kein Baustein passt dazu.')}</p>}
    {saving && <SaveBlock place={place} project={project} onClose={() => setSaving(false)} onSaved={({ name }) => {
      setSaving(false); setMessage(t('„{0}“ ist gespeichert. Auf einer Karte reicht ab jetzt: Nimm meinen Baustein „{0}“.', name)); void load();
    }} />}
  </div>;
}

function BlockDetails({ block, busy, t, onRename, onRemove }: { block: BuildingBlock; busy: boolean; t: BlockText;
  /** Each says why it did not work. */ onRename: (name: string, about: string) => Promise<unknown>; onRemove: () => Promise<unknown> }) {
  const [details, setDetails] = useState<BuildingBlockDetails>(), [name, setName] = useState(block.name), [about, setAbout] = useState(block.about), [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    window.studio.buildingBlock(block.id).then(found => { if (live) setDetails(found); }, reason => { if (live) setError(reason); });
    return () => { live = false; };
  }, [block.id]);
  const same = name.trim() === block.name && about.trim() === block.about;
  return <section aria-label={block.name}>
    {details ? <><h4>{t('Dateien')} <small>{t('{0} {0|Datei|Dateien}', details.files)}, {fileSize(t.language, details.size)}</small></h4><BlockFiles files={details.list} source={{ blockId: block.id }} t={t} /></>
      : error === undefined && <p role="status">{t('Dateien werden gelesen …')}</p>}
    <form onSubmit={event => { event.preventDefault(); if (!same && name.trim()) void onRename(name, about).then(setError); }}>
      <label>{t('Name')}<input value={name} maxLength={blockLimits.name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <label>{t('Beschreibung')}<textarea rows={2} value={about} maxLength={blockLimits.about} disabled={busy} onChange={event => setAbout(event.target.value)} /></label>
      {error !== undefined && <p role="alert">{t.message(error)}</p>}
      <div><button type="submit" className="secondary-button" disabled={busy || same || !name.trim()}>{t('Änderungen speichern')}</button>
        <button type="button" className="text-button danger" disabled={busy} onClick={() => void onRemove().then(setError)}>{t('Löschen')}</button></div>
    </form>
  </section>;
}

type Target = { column: { id: string; name: string } } | { refused: string };
/** Says what will happen, and in which column, before anything is there. */
function UseBlock({ block, place, t, onCreated }: { block: BuildingBlock; place: BlockPlace; t: BlockText; onCreated: (cardId: string) => void }) {
  const id = useId(), [target, setTarget] = useState<Target>(), [wish, setWish] = useState(''), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const command = useRef<{ text: string; mutationId: string }>(undefined), field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let live = true;
    field.current?.focus();
    readStarterPlace(place).then(({ cards, columns }) => {
      const column = columns.find(isTodoColumn) ?? columns[0];
      if (live) setTarget(!cards ? { refused: t('In diesem Projekt darfst du keine Karten mit Beschreibung anlegen. Das kann der Owner erlauben.') }
        : column ? { column } : { refused: t('In jeder Spalte startet gerade von selbst ein Agent. Schalte das in einer Spalte aus, dann geht es.') });
    }, reason => { if (live) setError(reason); });
    return () => { live = false; };
  }, []);
  async function create() {
    if (busy || !target || !('column' in target)) return;
    setBusy(true); setError(undefined);
    const description = [t('Nimm meinen Baustein „{0}“ und pass ihn an dieses Projekt an.', block.name), wish.trim()].filter(Boolean).join('\n\n');
    // The same text once more is the same card, also when the first answer got lost on its way.
    if (command.current?.text !== description) command.current = { text: description, mutationId: crypto.randomUUID() };
    try { onCreated((await window.studio.useBuildingBlock({ ...place, id: block.id, columnId: target.column.id, title: t('„{0}“ einbauen', block.name), description, mutationId: command.current.mutationId })).cardId); }
    catch (reason) { setError(reason); setBusy(false); }
  }
  const refused = target && 'refused' in target ? target.refused : undefined;
  return <section aria-label={t('„{0}“ hier einbauen', block.name)}>
    <form onSubmit={event => { event.preventDefault(); void create(); }}>
      <label>{t('Was soll hier anders sein?')}<textarea ref={field} rows={2} value={wish} maxLength={2_000} disabled={busy || !!refused} aria-describedby={id} placeholder={t('Zum Beispiel: in Blau und mit Brötchen statt Schuhen')} onChange={event => setWish(event.target.value)} /></label>
      {refused ? <p role="status">{refused}</p> : target && 'column' in target && <p id={id}>{t('Es entsteht eine Karte in „{0}“. Der Agent startet erst, wenn du ihn startest.', target.column.name)}</p>}
      {error !== undefined && <p role="alert">{t.message(error)}</p>}
      <div><button type="submit" className="primary-button" disabled={busy || !target || !!refused}>{t('Karte anlegen')}</button></div>
    </form>
  </section>;
}
