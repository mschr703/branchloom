import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FilePlus2, FolderPlus, Gamepad2, X } from 'lucide-react';
import { blockLimits, type BlockDraft, type BlockDraftCall, type BlockDraftFile, type BlockPlace, type BlockRefusal, type BuildingBlock } from '../../shared/building-blocks';
import { blockPhrases, type BlockPhrase } from '../building-block-language';
import { fileSize } from '../file-size';
import { useModalDialog } from '../use-modal-dialog';
import { BlockFiles } from './BlockFiles';
import './building-blocks.css';

/** Cards show the blocks they can use. They ask again when one was saved, renamed or deleted. */
export const BLOCKS_CHANGED = 'branchloom:blocks-changed';
const refusals: Record<BlockRefusal, BlockPhrase> = {
  'secret-file': 'kann Zugangsdaten enthalten', secret: 'kann Zugangsdaten enthalten', 'private-data': 'kann persönliche Daten enthalten', program: 'ist ein Programm',
  'too-large': 'ist zu groß', unknown: 'unbekannte Dateiart', link: 'ist nur eine Verknüpfung', gone: 'lässt sich nicht lesen',
};
/** What a card made itself comes along. What it only changed, or what nobody can look into, waits for a tick. */
const usual = ({ source, closed, refused }: BlockDraftFile) => !refused && !closed && source !== 'changed';

export interface SaveBlockProps {
  /** Where the work is. Without it, files can come from anywhere on this device. */ place?: BlockPlace; project?: string;
  card?: { id: string; title: string }; /** What the card says it brought. */ about?: string;
  onSaved: (block: BuildingBlock) => void; onClose: () => void;
}

/** Shows every file before it is saved. Only what stands here with a tick goes into the building block, and it stays on this device. */
export function SaveBlock({ place, project, card, about = '', onSaved, onClose }: SaveBlockProps) {
  const t = blockPhrases.useText(), id = useId(), dialog = useModalDialog(), nameField = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<BlockDraft>(), [words, setWords] = useState({ name: '', about: about.slice(0, blockLimits.about) }), [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<'read' | 'save'>(), [error, setError] = useState<unknown>(), [taken, setTaken] = useState<BuildingBlock>(), [touched, setTouched] = useState(false);
  useEffect(() => {
    let live = true, opened: string | undefined;
    const forget = (draftId: string) => void window.studio.collectBlock({ action: 'close', draftId }).catch(() => { /* It only stood in memory. */ });
    window.studio.collectBlock({ action: 'open', ...(place && { place }), ...(card && { cardId: card.id, title: card.title }), ...(project && { project }) }).then(found => {
      if (!found) return;
      if (!live) return forget(found.id);
      opened = found.id;
      setDraft(found); setWords(old => ({ ...old, name: old.name || found.name }));
    }, reason => { if (live) setError(reason); });
    const off = window.studio.onStudioImportsChanged?.(() => {
      if (!opened) return;
      setDraft(current => current && { ...current, studio: null, inGame: undefined });
      void window.studio.collectBlock({ action: 'refresh', draftId: opened }).then(next => {
        if (live && next) setDraft(current => current && { ...current, studio: next.studio, inGame: next.inGame });
      }, () => { /* Keep the draft and leave Studio hidden. */ });
    });
    return () => { live = false; off?.(); if (opened) forget(opened); };
  }, []);
  // The name is the only thing nobody can guess for sure.
  useEffect(() => { if (draft) nameField.current?.select(); }, [draft?.id]);

  const close = () => { if (busy !== 'save' && (!touched || window.confirm(t('Auswahl verwerfen? Gespeichert ist noch nichts.')))) onClose(); };
  const files = draft?.files ?? [], on = (file: BlockDraftFile) => !file.refused && (ticks[file.path] ?? usual(file));
  const open = files.filter(file => !file.refused), refused = files.filter(file => file.refused), main = open.filter(({ source }) => source !== 'changed'), changed = open.filter(({ source }) => source === 'changed');
  const chosen = open.filter(on), size = chosen.reduce((sum, file) => sum + file.size, 0), removed = chosen.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const tooMuch = chosen.length > blockLimits.files || size > blockLimits.totalBytes;
  const say = (next: Partial<typeof words>) => { setWords(old => ({ ...old, ...next })); setTouched(true); setTaken(undefined); setError(undefined); };

  async function add(action: Exclude<BlockDraftCall['action'], 'open' | 'close' | 'refresh'>) {
    if (busy || !draft) return;
    setBusy('read'); setError(undefined);
    try {
      const next = await window.studio.collectBlock({ action, draftId: draft.id });
      if (!next) return;
      const before = new Map(draft.files.map(({ path, source }) => [path, source]));
      // What somebody just brought here counts, whatever was ticked for this place before.
      setTicks(old => Object.fromEntries(Object.entries(old).filter(([path]) => next.files.find(file => file.path === path)?.source === before.get(path))));
      setDraft(next); setTouched(true);
    } catch (reason) { setError(reason); } finally { setBusy(undefined); }
  }
  async function save(replaces?: string) {
    if (busy || !draft) return;
    setBusy('save'); setError(undefined);
    try {
      const answer = await window.studio.saveBuildingBlock({ draftId: draft.id, ...words, paths: chosen.map(({ path }) => path), ...(replaces && { replaces }) });
      if ('taken' in answer) { setTaken(answer.taken); return; }
      window.dispatchEvent(new CustomEvent(BLOCKS_CHANGED));
      onSaved(answer.saved);
    } catch (reason) { setTaken(undefined); setError(reason); } finally { setBusy(undefined); }
  }
  const box = (held: BlockDraftFile[], label: string) => {
    const ticked = held.filter(on).length, all = ticked === held.length;
    return <input type="checkbox" checked={all} ref={field => { if (field) field.indeterminate = ticked > 0 && !all; }} disabled={!!busy} aria-label={t('Mitnehmen: {0}', label)}
      onChange={() => { setTicks(old => ({ ...old, ...Object.fromEntries(held.map(({ path }) => [path, !all])) })); setTouched(true); }} />;
  };
  const list = (held: BlockDraftFile[]) => <BlockFiles files={held} source={{ draftId: draft!.id }} box={box} off={file => !on(file)} t={t} />;

  return createPortal(<dialog ref={dialog} className="save-block" aria-labelledby={id} onCancel={event => {
    event.preventDefault();
    // React hands this on to the window that opened this one, and both would close.
    event.stopPropagation();
    close();
  }}>
    <header>
      <h2 id={id}>{t('Als Baustein speichern')}</h2>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={close}><X size={18} aria-hidden /></button>
    </header>
    {!draft ? <div className="save-block-body">{error !== undefined ? <p role="alert">{t.message(error)}</p> : <p role="status">{t('Dateien werden gelesen …')}</p>}</div> : <>
      <div className="save-block-body">
        <label>{t('Name')}<input ref={nameField} value={words.name} maxLength={blockLimits.name} disabled={busy === 'save'} placeholder={t('Zum Beispiel: Shop')} onChange={event => say({ name: event.target.value })} /></label>
        <label>{t('Beschreibung')}<textarea rows={2} value={words.about} maxLength={blockLimits.about} disabled={busy === 'save'} placeholder={t('Was kann er, und was ist daran besonders?')} onChange={event => say({ about: event.target.value })} /></label>
        <section aria-labelledby={id + 'files'}>
          <h3 id={id + 'files'}>{t('Das wird gespeichert')}</h3>
          {open.length > 0 ? <p>{t('Klick auf eine Datei, um sie anzusehen. Gespeichert wird genau das, was du hier siehst.')}</p>
            : <p>{draft.inGame ? t('Diese Karte hat direkt im Spiel gearbeitet.') : card ? t('Zu dieser Karte liegen hier keine Dateien. Wähle selbst aus, was dazugehört.') : t('Wähle aus, was zum Baustein gehört.')}</p>}
          {chosen.length > 0 && <p className="save-block-check" data-found={removed > 0 || undefined}>{removed > 0
            ? t('An {0} {0|Stelle|Stellen} hat Branchloom Zugangsdaten oder persönliche Pfade entfernt. Es erkennt nur bekannte Muster, sieh deshalb selbst kurz drüber.', removed)
            : t('Zugangsdaten hat Branchloom nicht gefunden. Es erkennt nur bekannte Muster, sieh deshalb selbst kurz drüber.')}</p>}
          {main.length > 0 && list(main)}
          {draft.more && <p role="status">{t('Das waren mehr Dateien, als hier Platz haben. Nimm nur den Ordner, den du wirklich brauchst.')}</p>}
          {draft.studio && <p>{t('Markiere in „{0}“ im Explorer alles, was dazugehört, und hol es dann hierher.', draft.studio)}</p>}
          <div className="save-block-add">
            {draft.studio && <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void add('studio')}><Gamepad2 size={16} aria-hidden />{t('Auswahl aus Roblox Studio holen')}</button>}
            <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void add('files')}><FilePlus2 size={16} aria-hidden />{t('Dateien hinzufügen')}</button>
            <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void add('folder')}><FolderPlus size={16} aria-hidden />{t('Ordner hinzufügen')}</button>
          </div>
          {busy === 'read' && <p role="status">{t('Dateien werden gelesen …')}</p>}
        </section>
        {changed.length > 0 && <section aria-labelledby={id + 'changed'}><h3 id={id + 'changed'}>{t('Nur geändert')}</h3>
          <p>{t('Diese Dateien gab es schon vorher. Hake sie an, wenn sie dazugehören.')}</p>{list(changed)}</section>}
        {refused.length > 0 && <details className="save-block-left" open={refused.length < 6}><summary>{t('Bleibt draußen')} <small>{t('{0} {0|Datei|Dateien}', refused.length)}</small></summary>
          <ul>{refused.map(({ path, refused: reason }) => <li key={path}><bdi dir="ltr">{path}</bdi><small>{t(refusals[reason!])}</small></li>)}</ul></details>}
      </div>
      <footer>
        {error !== undefined && <p role="alert">{t.message(error)}</p>}
        {tooMuch && <p role="alert">{t('Höchstens 300 Dateien und 20 MB passen in einen Baustein.')}</p>}
        {taken ? <>
          <p role="alert">{t('„{0}“ gibt es schon, gespeichert am {1}. Beim Ersetzen geht sein alter Inhalt verloren.', taken.name, t.date(taken.savedAt, { dateStyle: 'medium' }))}</p>
          <button type="button" className="text-button" disabled={!!busy} onClick={() => { setTaken(undefined); nameField.current?.focus(); nameField.current?.select(); }}>{t('Anderen Namen nehmen')}</button>
          <button type="button" className="primary-button" autoFocus disabled={!!busy} onClick={() => void save(taken.id)}>{t('Ersetzen')}</button>
        </> : <>
          <span role="status">{t('{0} {0|Datei|Dateien}, {1}. Bleibt auf diesem Gerät.', chosen.length, fileSize(t.language, size))}</span>
          <button type="button" className="primary-button" disabled={!!busy || !chosen.length || tooMuch || !words.name.trim()} onClick={() => void save()}>{t('Baustein speichern')}</button>
        </>}
      </footer>
    </>}
  </dialog>, document.body);
}
