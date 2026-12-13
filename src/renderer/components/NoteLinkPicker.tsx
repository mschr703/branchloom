import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link2, Search, X } from 'lucide-react';
import type { MemoryNote } from '../../shared/types';
import { noteTitleKey, wikiLinkResolver } from '../../shared/memory-links';

export interface LinkInsertion { start: number; end: number; append: boolean }

export function linkInsertion(text: string, field: HTMLTextAreaElement | null): LinkInsertion {
  if (!field) return { start: text.length, end: text.length, append: true };
  const { selectionStart, selectionEnd } = field;
  const partial = /\[\[[^\[\]\r\n]*$/.exec(text.slice(0, selectionStart));
  const suffix = partial ? /^[^\[\]\r\n]*\]\]/.exec(text.slice(selectionStart)) : null;
  return { start: partial?.index ?? selectionStart,
    end: suffix ? Math.max(selectionEnd, selectionStart + suffix[0].length) : selectionEnd, append: false };
}

interface Props {
  notes: readonly MemoryNote[];
  source: string | null;
  initial: string;
  onClose: () => void;
  onInsert: (title: string) => void;
}

export function NoteLinkPicker({ notes, source, initial, onClose, onInsert }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(initial);
  const resolve = useMemo(() => wikiLinkResolver(notes), [notes]);
  const candidate = query.trim();
  const key = noteTitleKey(candidate);
  const target = resolve(candidate);
  const preferred = target.status === 'resolved' && target.note.id !== source ? target.note : null;
  const matches = notes.filter((note) => note.id !== source && note.id !== preferred?.id &&
    noteTitleKey(note.title).includes(key)).slice(0, preferred ? 39 : 40);
  if (preferred) matches.unshift(preferred);
  const valid = (title: string) => Boolean(title && !/[\[\]\r\n|]/.test(title) && title.length <= 120);
  const canInsert = valid(candidate) && target.status === 'missing';
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className="memory-link-picker" ref={ref} aria-modal="true" aria-label="Notiz verknüpfen"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><Link2 size={17} /><strong>Notiz verknüpfen</strong>
      <button type="button" className="icon-button" aria-label="Schließen" onClick={onClose}><X size={16} /></button></header>
    <label><Search size={16} /><input type="search" aria-label="Linkziel suchen" maxLength={120}
      placeholder="Notiz suchen oder neuen Titel eingeben" value={query} onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (target.status !== 'missing' && (!preferred || !valid(preferred.title))) return;
        ref.current?.querySelector<HTMLButtonElement>('.memory-link-options button:enabled')?.click();
      }} /></label>
    <div className="memory-link-options">
      {matches.map((note) => {
        const duplicate = resolve(note.title).status === 'ambiguous';
        const supported = valid(note.title);
        return <button key={note.id} type="button" disabled={duplicate || !supported} onClick={() => onInsert(note.title)}>
          {note.title}{duplicate ? <small>Titel mehrfach vorhanden</small> : !supported ? <small>Titel für einen Verweis ungeeignet</small> : null}
        </button>;
      })}
      {canInsert && <button type="button" onClick={() => onInsert(candidate)}>Verweis auf „{candidate}“ einfügen
        <small>Nach dem Speichern kannst du die neue Notiz über den Link anlegen.</small></button>}
      {!matches.length && !canInsert && <p>{candidate ? 'Kein eindeutiges Linkziel. Prüfe den Titel.' : 'Gib den Titel deiner nächsten Notiz ein.'}</p>}
    </div>
  </dialog>;
}
