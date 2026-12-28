import { useRef, useState, type DragEvent } from 'react';
import { Check, ChevronRight, Folder, FolderOpen, FolderPlus, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Trash2, X } from 'lucide-react';
import { CREATION_NAME, type Creation, type CreationFolder, type CreationScope, type CreationsView } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import type { useCreations } from '../use-creations';
import { CreationThing, ListenButton } from './CreationThing';

type Actions = ReturnType<typeof useCreations>;
type Location = (id: string | null) => void;
type FolderList = readonly CreationFolder[];

function pathTo(folders: FolderList, folder: CreationFolder | undefined) {
  const parts: CreationFolder[] = [];
  for (let at = folder; at && parts.length < folders.length; at = folders.find(entry => entry.id === at?.parentId)) parts.unshift(at);
  return parts;
}

/** Parent before children, with a stable location even after a rename. */
function ordered(folders: FolderList) {
  const entries: { folder: CreationFolder; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const folder of folders) if (folder.parentId === parent) {
      entries.push({ folder, depth });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return entries;
}

/** The same move as dragging, also available to keyboard and touch users. */
export function CreationLocation({ item, folders, creations, onLocation }: {
  item: Creation; folders: FolderList; creations: Actions; onLocation: Location;
}) {
  const t = creationPhrases.useText(), from = folders.find(folder => folder.creationIds.includes(item.id))?.id ?? null;
  const expectedRevision = item.locationRevision ?? 0;
  const [picked, setPicked] = useState<{ from: string | null; to: string | null; expectedRevision: number }>();
  const to = picked && picked.expectedRevision === expectedRevision && picked.from === from && (picked.to === null || folders.some(folder => folder.id === picked.to)) ? picked.to : from;
  const move = async () => {
    if (to !== from && await creations.run({ action: 'moveCreation', creationId: item.id, from, folderId: to, expectedRevision })) {
      setPicked(undefined); onLocation(to);
    }
  };
  return <section className="creation-location">
    <label><span>{t('Ordner')}</span>
      <select value={to ?? ''} disabled={creations.busy} onChange={event => setPicked({ from, to: event.target.value || null, expectedRevision })}>
        <option value="">{t('Ohne Ordner')}</option>
        {ordered(folders).map(({ folder }) => <option key={folder.id} value={folder.id}>{pathTo(folders, folder).map(part => part.name).join(' › ')}</option>)}
      </select>
    </label>
    {from !== to && <button type="button" className="secondary-button" disabled={creations.busy} onClick={() => void move()}>{t('Verschieben')}</button>}
  </section>;
}

type Editing = { from: string | null; name: string; previous?: string; folderId: string };
type Props = {
  scope: CreationScope; view: CreationsView; creations: Actions; current?: CreationFolder;
  onLocation: Location; onOpen(id: string): void; onError(reason: unknown): void;
};
const dragType = 'application/x-branchloom-creation';

export function CreationCollection({ scope, view, creations, current, onLocation, onOpen, onError }: Props) {
  const t = creationPhrases.useText(), { run, busy } = creations, { may, unsupported, folders = [], collection } = view;
  const [collapsed, setCollapsed] = useState(false), [edit, setEdit] = useState<Editing>();
  const [over, setOver] = useState<string | null>(), drag = useRef<{ creationId: string; from: string | null; expectedRevision: number }>(undefined);
  const title = useRef<HTMLHeadingElement>(null);
  const from = current?.id ?? null, canEdit = may && !unsupported && view.folders !== undefined;
  const path = pathTo(folders, current), listed = new Set(current?.creationIds ?? folders.flatMap(folder => folder.creationIds));
  const kept = collection.filter(item => !item.waits && (current ? listed.has(item.id) : !listed.has(item.id))).reverse();
  const editable = current?.mine && canEdit, empty = current && !current.creationIds.length && !folders.some(folder => folder.parentId === current.id);
  const choose = (id: string | null) => { setEdit(undefined); onLocation(id); };
  const cancel = () => { setEdit(undefined); title.current?.focus({ preventScroll: true }); };
  const save = async () => {
    if (!edit || edit.from !== from || busy || !canEdit || !edit.name.trim()) return;
    const { name, folderId, previous } = edit;
    const ok = previous === undefined ? await run({ action: 'addCreationFolder', parentId: from, name, folderId })
      : await run({ action: 'renameCreationFolder', folderId, previous, name });
    if (ok) { cancel(); setCollapsed(false); onLocation(folderId); }
  };
  const remove = async () => {
    if (current && empty && window.confirm(t('Leeren Ordner „{0}“ entfernen?', current.name)) &&
      await run({ action: 'removeCreationFolder', folderId: current.id, previous: current.name })) {
      choose(current.parentId); title.current?.focus({ preventScroll: true });
    }
  };

  const end = () => { drag.current = undefined; setOver(undefined); };
  const start = (event: DragEvent, item: Creation) => {
    drag.current = { creationId: item.id, from, expectedRevision: item.locationRevision ?? 0 };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(dragType, item.id);
    setCollapsed(false);
  };
  const entry = (folder?: CreationFolder, depth = 0) => {
    const id = folder?.id ?? null, name = folder?.name ?? t('Ohne Ordner'), active = id === from, Icon = active ? FolderOpen : Folder;
    const allowed = () => canEdit && !busy && drag.current && drag.current.from !== id;
    return <button type="button" key={id ?? ''} title={name} style={{ paddingInlineStart: 6 + depth * 10 }} aria-current={active ? 'location' : undefined}
      data-over={id === over || undefined} disabled={busy} onClick={() => choose(id)}
      onDragOver={event => { if (allowed()) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(id); } }}
      onDragLeave={() => setOver(undefined)}
      onDrop={event => {
        event.preventDefault();
        const source = drag.current;
        if (allowed() && source && event.dataTransfer.getData(dragType) === source.creationId)
          void run({ action: 'moveCreation', ...source, folderId: id });
        end();
      }}><Icon size={15} aria-hidden /><span>{name}</span></button>;
  };
  const toggle = t(collapsed ? 'Ordner einblenden' : 'Ordner ausblenden');
  return <section className="creation-collection" aria-label={t('Sammlung')} data-folders={folders.length > 0 || undefined}>
    <header>
      {folders.length > 0 && <button type="button" className="icon-button" aria-label={toggle} title={toggle} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
        {collapsed ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}</button>}
      <h3 ref={title} tabIndex={-1}>{t('Sammlung')}</h3>
      {editable && <button type="button" className="icon-button" disabled={busy} aria-label={t('Ordner umbenennen')} title={t('Ordner umbenennen')}
        onClick={() => setEdit({ from, name: current.name, previous: current.name, folderId: current.id })}><Pencil size={15} aria-hidden /></button>}
      {editable && empty && <button type="button" className="icon-button" disabled={busy} aria-label={t('Leeren Ordner entfernen')} title={t('Leeren Ordner entfernen')} onClick={() => void remove()}><Trash2 size={15} aria-hidden /></button>}
      {canEdit && <button type="button" className="icon-button" disabled={busy} aria-label={t('Neuer Ordner')} title={t('Neuer Ordner')}
        onClick={() => setEdit({ from, name: '', folderId: crypto.randomUUID() })}><FolderPlus size={16} aria-hidden /></button>}
      {may && !unsupported && <button type="button" className="icon-button" disabled={busy} aria-label={t('Datei hinzufügen')} title={t('Datei hinzufügen')} onClick={() => void creations.add(from ? { folderId: from } : {})}><Plus size={16} aria-hidden /></button>}
    </header>
    {current && <nav className="creation-path" aria-label={t('Ordnerpfad')}>
      <button className="text-button" type="button" disabled={busy} onClick={() => choose(null)}>{t('Sammlung')}</button>
      {path.map(part => <span key={part.id}><ChevronRight size={13} aria-hidden />{part === current ? <strong>{part.name}</strong> :
        <button className="text-button" type="button" disabled={busy} onClick={() => choose(part.id)}>{part.name}</button>}</span>)}
    </nav>}
    {edit && edit.from === from && canEdit && <form className="creation-folder-name" onSubmit={event => { event.preventDefault(); void save(); }}
      onKeyDown={event => { if (!busy && event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); event.preventDefault(); cancel(); } }}>
      <input key={edit.folderId} autoFocus type="text" aria-label={t('Ordnername')} placeholder={t('Ordnername')} disabled={busy} maxLength={CREATION_NAME}
        value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} />
      <button type="submit" className="icon-button" disabled={busy || !edit.name.trim()} aria-label={t('Ordner speichern')} title={t('Ordner speichern')}><Check size={16} aria-hidden /></button>
      <button type="button" className="icon-button" disabled={busy} aria-label={t('Abbrechen')} title={t('Abbrechen')} onClick={cancel}><X size={16} aria-hidden /></button>
    </form>}
    <div className="creation-shelf">
      {folders.length > 0 && !collapsed && <nav className="creation-folders" aria-label={t('Ordner')}>
        {entry()}{ordered(folders).map(({ folder, depth }) => entry(folder, depth))}
      </nav>}
      {unsupported ? <p className="creation-note">{t('Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.')}</p> :
        kept.length ? <ul>{kept.map(item => {
          const cards = item.cards.length ? t('Hängt an {0} {0|Karte|Karten}', item.cards.length) : undefined;
          const draggable = canEdit && item.mine && folders.length > 0 && !busy;
          return <li key={item.id} data-creation={item.id}>
            <button type="button" aria-haspopup="dialog" aria-label={item.version ? item.name + ' · ' + t('Fassung {0}', item.version.number) : item.name} title={cards} onClick={() => onOpen(item.id)}
              draggable={draggable} onDragStart={draggable ? event => start(event, item) : undefined} onDragEnd={end}>
              <span className="creation-field"><CreationThing scope={scope} item={item} />{cards && <b aria-label={cards}>{item.cards.length}</b>}</span><bdi>{item.name}</bdi>
              {item.version && <span className="creation-note">{t('Fassung {0}', item.version.number)}</span>}
            </button>
            <ListenButton scope={scope} item={item} onOpen={() => void run({ action: 'openSound', creationId: item.id })} onError={onError} />
          </li>;
        })}</ul> : folders.length ? <p className="creation-note">{t('Hier sind noch keine Entwürfe.')}</p>
          : may && <p className="creation-note">{t('Was du aufnimmst, liegt hier für alle Karten bereit.')}</p>}
    </div>
    {!may && !unsupported && <p className="creation-note">{t('Aufnehmen kann, wer hier Agenten starten oder Karten verwalten darf.')}</p>}
  </section>;
}
