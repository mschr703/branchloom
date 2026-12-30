import { useEffect, useRef, useState } from 'react';
import { FileText, Folder, Link2, MousePointer2, Trash2 } from 'lucide-react';
import type { Card, CardContextKind, CardContextPreview, CardContextReference } from '../../shared/types';
import { CARD_ATTACHMENT_DRAG_TYPE } from '../attachment-drag';
import { WHITEBOARD_CONTEXT_DRAG_TYPE } from '../whiteboard-context-drag';
import { DESIGN_CONTEXT_DRAG_TYPE } from '../design-context-drag';
import { WhiteboardContextSources } from './WhiteboardContextSources';
import { DesignContextSources } from './DesignContextSources';
import { useCardText, type CardText } from './card-phrases-language';
import { useTypedText } from '../typed-text';
import './card-context.css';
const referenceNote = (t: CardText, item: CardContextReference): string => {
  if (item.kind === 'url') return t('Adresse gespeichert, Inhalt nicht geprüft');
  if (item.kind === 'folder') return item.available ? t('Projektordner, Inhalt nicht gelesen') : t('Ordner fehlt oder liegt nicht mehr im Projekt');
  if (item.kind === 'design') return item.available ? t('Gespeicherter Design-Beleg, Live-Seite nicht geprüft') : t('Design-Beleg fehlt oder gehört nicht mehr zum Projekt');
  return item.available ? t('Projektdatei') : t('Datei fehlt oder liegt nicht mehr im Projekt');
};

export function CardContextPanel({ card, attachmentRequest, onChanged }: { card: Card; attachmentRequest?: { cardId: string; attachmentId: string; token: number } | null; onChanged?: () => void }) {
  const t = useCardText();
  const [items, setItems] = useState<CardContextReference[]>([]);
  const [kind, setKind] = useState<CardContextKind>('file');
  const [target, setTarget] = useState('');
  const [preview, setPreview] = useState<CardContextPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [prepared, setPrepared] = useState('');
  const [preparedWhiteboard, setPreparedWhiteboard] = useState<{ nodeId: string; kind: 'file' | 'folder'; target: string } | null>(null);
  const [preparedDesign, setPreparedDesign] = useState<{ selectionId: string; fingerprint: string; label: string } | null>(null);
  const [designNote, setDesignNote] = useState('');
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const targetInput = useRef<HTMLInputElement>(null);
  const noteInput = useRef<HTMLInputElement>(null);
  // What a button filled in is only a click away.
  useTypedText(!!target.trim() && !prepared || !!designNote.trim());

  useEffect(() => {
    let live = true;
    setItems([]); setPreview(null); setTarget(''); setError(''); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setDesignNote(''); setWhiteboardOpen(false); setDesignOpen(false); setLoading(true);
    void window.studio.cardContextReferences(card.id).then((refs) => { if (live) { setItems(refs); setLoading(false); } })
      .catch((reason: unknown) => { if (live) { setError(t.message(reason)); setLoading(false); } });
    return () => { live = false; };
  }, [card.id]);

  useEffect(() => onChanged?.(), [items]);

  useEffect(() => {
    if (attachmentRequest?.cardId === card.id) void prepareAttachment(attachmentRequest.attachmentId);
  }, [card.id, attachmentRequest?.token]);

  async function prepareAttachment(attachmentId: string) {
    if (preparing || busy || card.archivedAt) return;
    setPreparing(true); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setError('');
    try {
      const path = await window.studio.cardContextCandidateFromAttachment({ cardId: card.id, attachmentId });
      setKind('file'); setTarget(path);
      setPrepared(t('Projektdatei „{0}“ vorbereitet. Prüfe den Pfad und klicke „Bezug hinzufügen“.', path));
      requestAnimationFrame(() => targetInput.current?.focus());
    } catch (reason) { setError(t.message(reason)); }
    finally { setPreparing(false); }
  }

  async function prepareWhiteboard(nodeId: string) {
    if (preparing || busy || card.archivedAt) return;
    setPreparing(true); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setError('');
    try {
      const candidate = await window.studio.cardContextCandidateFromWhiteboardNode({ cardId: card.id, nodeId });
      setKind(candidate.kind); setTarget(candidate.target); setPreparedWhiteboard({ nodeId, ...candidate });
      setPrepared(candidate.kind === 'file' ? t('Whiteboard-Datei „{0}“ vorbereitet. Prüfe den Pfad und klicke „Bezug hinzufügen“.', candidate.target)
        : t('Whiteboard-Ordner „{0}“ vorbereitet. Prüfe den Pfad und klicke „Bezug hinzufügen“.', candidate.target));
      requestAnimationFrame(() => targetInput.current?.focus());
    } catch (reason) { setError(t.message(reason)); }
    finally { setPreparing(false); }
  }

  async function prepareDesign(selectionId: string) {
    if (preparing || busy || card.archivedAt) return;
    setPreparing(true); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setError('');
    try {
      const candidate = await window.studio.cardContextCandidateFromDesignSelection({ cardId: card.id, selectionId });
      setKind('design'); setTarget(candidate.selectionId);
      setPreparedDesign({ selectionId: candidate.selectionId, fingerprint: candidate.fingerprint, label: candidate.label });
      setPrepared(t('Design-Beleg „{0}“ aus {1} vorbereitet. Ergänze bei Bedarf eine Notiz und klicke „Bezug hinzufügen“. Die Seite wurde nicht geladen.', candidate.label, candidate.sourceUrl));
      requestAnimationFrame(() => noteInput.current?.focus());
    } catch (reason) { setError(t.message(reason)); }
    finally { setPreparing(false); }
  }

  function onDrop(event: React.DragEvent<HTMLElement>) {
    if (card.archivedAt) return;
    const design = event.dataTransfer.types.includes(DESIGN_CONTEXT_DRAG_TYPE);
    const whiteboard = event.dataTransfer.types.includes(WHITEBOARD_CONTEXT_DRAG_TYPE);
    if (!design && !whiteboard && !event.dataTransfer.types.includes(CARD_ATTACHMENT_DRAG_TYPE)) return;
    event.preventDefault(); setDragActive(false);
    if (design) {
      const selectionId = event.dataTransfer.getData(DESIGN_CONTEXT_DRAG_TYPE);
      if (selectionId) void prepareDesign(selectionId);
    } else if (whiteboard) {
      const nodeId = event.dataTransfer.getData(WHITEBOARD_CONTEXT_DRAG_TYPE);
      if (nodeId) void prepareWhiteboard(nodeId);
    } else {
      const attachmentId = event.dataTransfer.getData(CARD_ATTACHMENT_DRAG_TYPE);
      if (attachmentId) void prepareAttachment(attachmentId);
    }
  }

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || card.archivedAt) return;
    setBusy(true); setError('');
    try {
      setItems(kind === 'design' && preparedDesign?.selectionId === target
        ? await window.studio.addCardContextReferenceFromDesignSelection({ cardId: card.id, selectionId: target, expectedFingerprint: preparedDesign.fingerprint, note: designNote })
        : preparedWhiteboard && preparedWhiteboard.kind === kind && preparedWhiteboard.target === target
        ? await window.studio.addCardContextReferenceFromWhiteboardNode({ cardId: card.id, nodeId: preparedWhiteboard.nodeId, expectedKind: preparedWhiteboard.kind, expectedTarget: target })
        : await window.studio.addCardContextReference({ cardId: card.id, kind, target }));
      setTarget(''); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setDesignNote('');
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function show(id: string) {
    if (busy) return;
    setBusy(true); setError('');
    try { setPreview(await window.studio.previewCardContextReference({ cardId: card.id, referenceId: id })); }
    catch (reason) { setPreview(null); setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (busy || card.archivedAt) return;
    setBusy(true); setError('');
    try {
      setItems(await window.studio.removeCardContextReference({ cardId: card.id, referenceId: id }));
      if (preview?.id === id) setPreview(null);
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={dragActive ? 'card-context card-context-drop-active' : 'card-context'} aria-label={t('Kartenkontext')}
    onDragOver={(event) => { if ((event.dataTransfer.types.includes(CARD_ATTACHMENT_DRAG_TYPE) || event.dataTransfer.types.includes(WHITEBOARD_CONTEXT_DRAG_TYPE) || event.dataTransfer.types.includes(DESIGN_CONTEXT_DRAG_TYPE)) && !card.archivedAt) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragActive(true); } }}
    onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragActive(false); }}
    onDrop={onDrop}>
    <div className="section-heading"><Link2 size={18} aria-hidden="true" /><h3>{t('Kontextbezüge')}</h3></div>
    <p className="section-copy">{t('Dateien, Ordner, öffentliche Doku-Adressen und Design-Belege zu dieser Karte. Beim Start bekommt der Agent Pfad, Link und Notiz, den Inhalt liest er bei Bedarf selbst. Branchloom liest eine Datei erst bei „Vorschau“ und ruft keine Webseiten ab.')}</p>
    {!card.archivedAt ? <details className="card-context-whiteboard" onToggle={(event) => setWhiteboardOpen(event.currentTarget.open)}><summary>{t('Whiteboard-Dateien und Ordner auswählen')}</summary>
      {whiteboardOpen ? <WhiteboardContextSources projectId={card.projectId} disabled={busy || preparing} onPrepare={(id) => void prepareWhiteboard(id)} /> : null}
    </details> : null}
    {!card.archivedAt ? <details className="card-context-whiteboard" onToggle={(event) => setDesignOpen(event.currentTarget.open)}><summary>{t('Gespeicherte Design-Belege auswählen')}</summary>
      {designOpen ? <DesignContextSources projectId={card.projectId} disabled={busy || preparing} onPrepare={(id) => void prepareDesign(id)} /> : null}
    </details> : null}
    {!card.archivedAt ? <form className="card-context-form" onSubmit={(event) => void add(event)}>
      <label>{t('Quelltyp')}<select value={kind} disabled={busy || preparing} onChange={(event) => { setKind(event.target.value as CardContextKind); setTarget(''); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); setDesignNote(''); }}><option value="file">{t('Projektdatei')}</option><option value="folder">{t('Projektordner')}</option><option value="url">{t('Öffentliche Doku-URL')}</option><option value="design">{t('Gespeicherter Design-Beleg')}</option></select></label>
      {kind === 'design' ? <><label>{t('Ausgewählter Beleg')}<input type="text" value={preparedDesign?.label ?? ''} readOnly placeholder={t('Oben einen gespeicherten Beleg wählen')} /></label>
        <label>{t('Auftrag für diese Karte (optional)')}<input ref={noteInput} type="text" value={designNote} maxLength={300} disabled={busy || preparing} onChange={(event) => setDesignNote(event.target.value)} placeholder={t('Was soll am Element geändert werden?')} /></label></>
        : <label>{kind === 'url' ? t('HTTPS-Adresse') : t('Relativer Projektpfad')}<input ref={targetInput} type={kind === 'url' ? 'url' : 'text'} value={target} required maxLength={kind === 'url' ? 2048 : 300} disabled={busy || preparing} onChange={(event) => { setTarget(event.target.value); setPrepared(''); setPreparedWhiteboard(null); setPreparedDesign(null); }} placeholder={kind === 'file' ? 'src/components/Button.tsx' : kind === 'folder' ? 'src/components' : 'https://docs.example.org/guide'} /></label>}
      {prepared ? <p className="card-context-prepared" role="status">{prepared}</p> : null}
      <button className="secondary-button" type="submit" disabled={busy || preparing || !target.trim() || (kind === 'design' && !preparedDesign) || items.length >= 20}>{t('Bezug hinzufügen')}</button>
    </form> : null}
    {loading ? <p className="section-copy" role="status">{t('Kontextbezüge werden geladen…')}</p> : items.length ? <ul className="card-context-list">{items.map((item) => <li key={item.id}>
      <div className="card-context-source">{item.kind === 'file' ? <FileText size={15} aria-hidden="true" /> : item.kind === 'folder' ? <Folder size={15} aria-hidden="true" /> : item.kind === 'design' ? <MousePointer2 size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}<span>{item.kind === 'design' ? item.label ?? t('Gespeicherter Design-Beleg fehlt') : item.target}</span></div>
      <small>{referenceNote(t, item)}{item.kind === 'design' && item.note ? ` · ${t('Auftrag: {0}', item.note)}` : ''}</small>
      <div className="card-context-actions"><button className="secondary-button small" type="button" disabled={busy || (item.kind !== 'url' && !item.available)} onClick={() => void show(item.id)}>{t('Vorschau')}</button>
        <button className="icon-button" type="button" disabled={busy || Boolean(card.archivedAt)} aria-label={t('Kontextbezug „{0}“ entfernen', item.kind === 'design' ? item.label ?? t('Design-Beleg') : item.target)} title={t('Nur Bezug entfernen')} onClick={() => void remove(item.id)}><Trash2 size={15} /></button></div>
      {preview?.id === item.id ? <div className="card-context-preview"><p>{t.message(preview.note)}</p>{preview.text !== null ? <pre>{preview.text}</pre> : null}{preview.truncated ? <small>{t('Vorschau nach 4 KB gekürzt.')}</small> : null}</div> : null}
    </li>)}</ul> : <p className="section-copy">{t('Noch keine Kontextbezüge an dieser Karte.')}</p>}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}
