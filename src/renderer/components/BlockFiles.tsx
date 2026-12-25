import { useEffect, useState, type ReactNode } from 'react';
import { GAME_MODEL, REMOVED, type BlockDraftFile, type BlockFile, type BlockFileInput, type BlockFileView } from '../../shared/building-blocks';
import type { BlockText } from '../building-block-language';
import { fileSize } from '../file-size';

/** More files than this stand folded in their folders. */
const FLAT = 12;
/** The beginning of a file says what it is. The rest comes after a click, so that no list scrolls inside of the window. */
const LINES = 40;

export type ShownFile = BlockFile & Partial<Pick<BlockDraftFile, 'places' | 'closed'>>;
export interface FileFolder<File> { name: string | null; files: File[] }

/** The folders below the one that all files share. A few files stay one plain list. */
export function fileFolders<File extends BlockFile>(files: File[]): FileFolder<File>[] {
  if (files.length <= FLAT) return files.length ? [{ name: null, files }] : [];
  const ways = files.map(({ path }) => path.split('/').slice(0, -1)), first = ways[0]!;
  let shared = 0;
  while (shared < first.length && ways.every(way => way[shared] === first[shared])) shared++;
  const folders = new Map<string, File[]>();
  files.forEach((file, index) => {
    const name = ways[index]!.slice(0, shared + 1).join('/');
    folders.set(name, [...folders.get(name) ?? [], file]);
  });
  return [...folders].map(([name, held]) => ({ name: name || null, files: held }));
}

/** Everything of one file that would be saved, or is. It is only read once somebody wants to see it. */
function FileContent({ file, source, t }: { file: ShownFile; source: { draftId: string } | { blockId: string }; t: BlockText }) {
  const [view, setView] = useState<BlockFileView>(), [error, setError] = useState<unknown>(), [all, setAll] = useState(false);
  const input: BlockFileInput = { ...source, path: file.path }, model = file.path === GAME_MODEL;
  useEffect(() => {
    if (model) return;
    let live = true;
    window.studio.blockFile(input).then(found => { if (live) setView(found); }, reason => { if (live) setError(reason); });
    return () => { live = false; };
  }, [JSON.stringify(input)]);
  if (model) return <p>{t('Alle Objekte mit ihren Eigenschaften, ohne den Text der Skripte. Den siehst du in den Dateien darüber.')}</p>;
  if (error !== undefined) return <p role="alert">{t.message(error)}</p>;
  if (!view) return <p role="status">{t('Datei wird gelesen …')}</p>;
  if ('picture' in view) return <img src={view.picture} alt={file.path} />;
  if ('closed' in view) return <p>{t('Diese Datei lässt sich hier nicht anzeigen.')}</p>;
  const lines = view.text.split('\n'), folded = !all && lines.length > LINES + 10, text = folded ? lines.slice(0, LINES).join('\n') : view.text;
  return <>
    <pre dir="auto">{text.split(REMOVED).map((part, index) => <span key={index}>{index > 0 && <mark>{REMOVED}</mark>}{part}</span>)}</pre>
    {folded ? <button type="button" className="text-button" onClick={() => setAll(true)}>{t('Ganze Datei zeigen ({0} Zeilen)', lines.length)}</button> : view.cut && <p>{t('Nur der Anfang wird gezeigt.')}</p>}
  </>;
}

/** What the person should know about a file before it is saved. */
function fileNote({ path, places, removed, closed }: ShownFile, t: BlockText): string {
  if (closed) return t('Branchloom kann nicht hineinsehen');
  if (places?.length) return t('Entfernt in Zeile {0}', [...new Set(places.map(({ line }) => line))].slice(0, 6).join(', ') + (places.length > 6 ? ' …' : ''));
  return removed ? path === GAME_MODEL ? t('{0} {0|Wert|Werte} geleert', removed) : t('{0} {0|Stelle|Stellen} entfernt', removed) : '';
}

/** Files that open with a click. `box` puts a tick in front of a file, or of a whole folder. */
export function BlockFiles<File extends ShownFile>({ files, source, box, off, t }: {
  files: File[]; source: { draftId: string } | { blockId: string }; t: BlockText;
  box?: (files: File[], label: string) => ReactNode; off?: (file: File) => boolean;
}) {
  const row = (file: File, below = '') => {
    const note = fileNote(file, t);
    return <li key={file.path} data-off={off?.(file) || undefined}>{box?.([file], file.path)}
      <Folded summary={<><bdi dir="ltr">{file.path.slice(below.length)}</bdi><small>{fileSize(t.language, file.size)}</small>{note && <small className="block-note">{note}</small>}</>}><FileContent {...{ file, source, t }} /></Folded></li>;
  };
  return <ul className="block-files">{fileFolders(files).flatMap(({ name, files: held }) => name === null ? held.map(file => row(file))
    : [<li key={name + '/'} data-off={off && held.every(off) || undefined}>{box?.(held, name)}
      <Folded summary={<><bdi dir="ltr">{name}</bdi><small>{t('{0} {0|Datei|Dateien}', held.length)}</small>{held.some(file => fileNote(file, t)) && <small className="block-note">{t('Mit Hinweisen')}</small>}</>}>
        <ul>{held.map(file => row(file, name + '/'))}</ul></Folded></li>])}</ul>;
}

/** Its content only exists while it is open. */
function Folded({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}><summary>{summary}</summary>{open && children}</details>;
}
