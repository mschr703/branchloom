import { useEffect, useState } from 'react';
import { ExternalLink, Paperclip, Trash2 } from 'lucide-react';
import type { Card, CardAttachment } from '../../shared/types';
import { CARD_ATTACHMENT_DRAG_TYPE } from '../attachment-drag';
import { languageLocale } from '../language';
import { useCardText } from './card-phrases-language';
import '../card-attachments.css';

export function AttachmentList({ items, archived, busy, onOpen, onRemove, onPrepareContext }: {
  items: CardAttachment[]; archived: boolean; busy: boolean;
  onOpen: (id: string) => void; onRemove: (id: string) => void;
  onPrepareContext?: (id: string) => void;
}) {
  const t = useCardText();
  if (!items.length) return <p className="section-copy">{t('Noch keine Dateien verknüpft.')}</p>;
  return <ul className="card-attachment-list">{items.map((item) => <li key={item.id}>
    <div className="card-attachment-name" draggable={Boolean(onPrepareContext) && item.available && !archived && !busy} onDragStart={(event) => {
      if (!onPrepareContext || !item.available || archived || busy) { event.preventDefault(); return; }
      event.dataTransfer.setData(CARD_ATTACHMENT_DRAG_TYPE, item.id);
      event.dataTransfer.effectAllowed = 'copy';
    }}><Paperclip size={15} aria-hidden="true" /><span>{item.name}</span><small>{t('{0} Bytes', new Intl.NumberFormat(languageLocale(t.language)).format(item.size))}</small></div>
    <div className="card-attachment-actions">
      {onPrepareContext ? <button type="button" className="secondary-button small" disabled={busy || archived || !item.available} onClick={() => onPrepareContext(item.id)}>{t('Als Kontext vorbereiten')}</button> : null}
      <button type="button" className="secondary-button small" disabled={busy || !item.available || !item.canOpen} title={!item.available ? t('Verknüpfte Datei fehlt oder wurde verschoben') : !item.canOpen ? t('Dieser Dateityp wird nicht geöffnet') : undefined} onClick={() => onOpen(item.id)}><ExternalLink size={14} /> {t('Öffnen')}</button>
      <button type="button" className="icon-button" disabled={busy || archived} aria-label={t('Verknüpfung „{0}“ entfernen', item.name)} title={t('Nur Verknüpfung entfernen; Datei bleibt erhalten')} onClick={() => onRemove(item.id)}><Trash2 size={15} /></button>
    </div>
    {!item.available ? <small className="card-attachment-warning">{t('Datei fehlt oder Pfad geändert')}</small> : !item.canOpen ? <small className="card-attachment-warning">{t('Öffnen für diesen Dateityp gesperrt')}</small> : null}
  </li>)}</ul>;
}

export function CardAttachments({ card, onPrepareContext, onChanged }: { card: Card; onPrepareContext: (id: string) => void; onChanged?: () => void }) {
  const t = useCardText();
  const [items, setItems] = useState<CardAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setItems([]); setError('');
    void window.studio.cardAttachments(card.id).then((value) => { if (live) setItems(value); }).catch((reason) => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [card.id]);
  useEffect(() => onChanged?.(), [items]);

  async function choose() {
    setBusy(true); setError('');
    try { const result = await window.studio.chooseCardAttachments(card.id); if (result) setItems(result); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }
  async function open(id: string) {
    setBusy(true); setError('');
    try { await window.studio.openCardAttachment({ cardId: card.id, attachmentId: id }); }
    catch (reason) { setError(t.message(reason)); setItems(await window.studio.cardAttachments(card.id).catch(() => items)); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    setBusy(true); setError('');
    try { await window.studio.removeCardAttachment({ cardId: card.id, attachmentId: id }); setItems(await window.studio.cardAttachments(card.id)); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  return <section className="card-attachments" aria-label={t('Kartenanhänge')}>
    <div className="section-heading"><Paperclip size={18} /><h3>{t('Dateien')}</h3></div>
    <p className="section-copy">{t('Lokale Dateiverknüpfungen. Eine Projektdatei kann in „Kontextbezüge“ gezogen oder per Knopf vorbereitet werden; gespeichert wird sie erst nach Bestätigung. Dateiinhalte werden nicht kopiert oder automatisch an Agenten übergeben.')}</p>
    <AttachmentList items={items} archived={Boolean(card.archivedAt)} busy={busy} onOpen={(id) => void open(id)} onRemove={(id) => void remove(id)} onPrepareContext={onPrepareContext} />
    {!card.archivedAt ? <button type="button" className="secondary-button" disabled={busy || items.length >= 20} onClick={() => void choose()}><Paperclip size={15} /> {t('Datei verknüpfen')}</button> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}
