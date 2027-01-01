import { useEffect, useRef, useState } from 'react';
import { ListTree } from 'lucide-react';
import type { Card, Column, ProjectQueue } from '../../shared/types';
import type { CardSplitDraftItem, CardSplitLinks, CardSplitPreview, CardSplitResult } from '../../shared/card-split';
import type { Mutate } from './shared';
import { useCardText } from './card-phrases-language';
import { useTypedText } from '../typed-text';
import './card-split.css';

const blank = (): CardSplitDraftItem => ({ title: '', description: '', dependsOnIndex: null });

interface Proposal {
  items: CardSplitDraftItem[];
  updatedAt: string;
  disabled: boolean;
  onEdit: (items: CardSplitDraftItem[]) => void;
  onCreated: (ids: string[]) => void;
  onDiscard: () => void;
}

export function CardSplitPanel({ card, columns, queue, mutate, onOpenCard, proposal }: {
  card: Card; columns: Column[]; queue?: ProjectQueue; mutate: Mutate; onOpenCard: (id: string) => void;
  proposal?: Proposal;
}) {
  const t = useCardText();
  const [links, setLinks] = useState<CardSplitLinks | null>(null);
  const [editing, setEditing] = useState(false);
  const [columnId, setColumnId] = useState('');
  const [manual, setItems] = useState<CardSplitDraftItem[]>([blank(), blank()]);
  const items = proposal?.items ?? manual;
  const [preview, setPreview] = useState<CardSplitPreview | null>(null);
  const [working, setBusy] = useState(false);
  const busy = working || proposal?.disabled;
  const [error, setError] = useState('');
  const request = useRef(0);
  const safeColumns = columns.filter((column) => !column.autoStart && !(column.name.trim().toLocaleLowerCase('de-DE') === 'to do' && (queue?.state ?? 'off') !== 'off'));
  const initialColumn = safeColumns.find(column => column.name === 'Planning')?.id ?? safeColumns[0]?.id ?? '';
  const input = { cardId: card.id, columnId, items, ...(proposal && { expectedUpdatedAt: proposal.updatedAt }) };

  useTypedText(!proposal && editing && items.some(item => !!item.title.trim() || !!item.description.trim()));

  useEffect(() => {
    let active = true;
    request.current += 1;
    setLinks(null); setEditing(!!proposal); setColumnId(proposal ? initialColumn : ''); setItems([blank(), blank()]); setPreview(null); setError(''); setBusy(false);
    if (proposal) return () => { request.current += 1; };
    void window.studio.cardSplitLinks(card.id).then((value) => { if (active) setLinks(value); })
      .catch((reason: unknown) => { if (active) setError(t.message(reason)); });
    return () => { active = false; request.current += 1; };
  }, [card.id]);

  function edit(next: CardSplitDraftItem[]) {
    request.current += 1; setPreview(null); setError('');
    if (proposal) proposal.onEdit(next);
    else setItems(next);
  }

  function changeItem(index: number, change: Partial<CardSplitDraftItem>) {
    edit(items.map((item, at) => at === index ? { ...item, ...change } : item));
  }

  function removeItem(index: number) {
    if (items.length <= 2) return;
    edit(items.filter((_, at) => at !== index).map((item) => ({
      ...item, dependsOnIndex: item.dependsOnIndex === index ? null : item.dependsOnIndex !== null && item.dependsOnIndex > index ? item.dependsOnIndex - 1 : item.dependsOnIndex,
    })));
  }

  async function checkPreview() {
    const current = ++request.current;
    setBusy(true); setError(''); setPreview(null);
    try {
      const result = await window.studio.previewCardSplit(input);
      if (current === request.current) setPreview(result);
    } catch (reason) { if (current === request.current) setError(t.message(reason)); }
    finally { if (current === request.current) setBusy(false); }
  }

  async function confirm() {
    if (!preview || busy) return;
    const current = ++request.current;
    setBusy(true); setError('');
    let created: CardSplitResult | null;
    try { created = await mutate(() => window.studio.createCardSplit({ ...input, token: preview.token, confirm: true })); }
    catch (reason) {
      if (current === request.current) { setBusy(false); setPreview(null); setError(t.message(reason)); }
      return;
    }
    if (current !== request.current) return;
    setBusy(false);
    if (!created) { setPreview(null); setError(t('Übernahme fehlgeschlagen. Prüfe die Meldung oben und erstelle eine neue Vorschau.')); return; }
    proposal?.onCreated(created.cards.map(card => card.id));
    setLinks(created.links); setItems([blank(), blank()]); setPreview(null); setEditing(false);
  }

  return <section className="card-split" aria-label={t('Teilkarten')}>
    {!proposal && <div className="section-heading"><ListTree size={19} aria-hidden="true" /><h3>{t('Teilkarten')}</h3></div>}
    <p className="section-copy">{t('Hier legst du die Reihenfolge der Teilkarten fest. Die Voraussetzungen der Ausgangskarte gelten weiter. Die Teilkarten entstehen erst, wenn du die Vorschau bestätigst.')}</p>
    {links?.parent ? <div className="card-split-parent"><span>{t('Teil von')}</span><button className="text-button" type="button" onClick={() => onOpenCard(links.parent!.cardId)}>{links.parent.title}</button>{links.parent.dependsOnCardId ? <><span>{t('nach')}</span><button className="text-button" type="button" onClick={() => onOpenCard(links.parent!.dependsOnCardId!)}>{links.parent.dependsOnTitle}</button></> : null}</div> : null}
    {links?.children.length ? <ol className="card-split-children">{links.children.map((child) => <li key={child.cardId}>
      <span className="card-split-order">{child.position + 1}</span>
      <div><button type="button" className="text-button" onClick={() => onOpenCard(child.cardId)}>{child.title}</button>
        <small>{child.dependsOnTitle ? t('Nach „{0}“', child.dependsOnTitle) : t('Keine andere Teilkarte nötig')}{child.archivedAt ? ` · ${t('archiviert')}` : ''}</small></div>
    </li>)}</ol> : null}
    {!proposal && !links && !error ? <p className="section-copy" role="status">{t('Teilkarten werden geladen…')}</p> : null}
    {card.archivedAt ? <p className="inline-note">{t('Archivierte Karten bleiben lesbar; stelle sie zum Aufteilen wieder her.')}</p> : null}
    {!proposal && !card.archivedAt && !editing ? <button type="button" className="secondary-button" onClick={() => { setEditing(true); setColumnId(initialColumn); }}>{t('Teilkarten planen')}</button> : null}
    {!card.archivedAt && editing ? <div className="card-split-editor">
      <label>{t('Zielspalte')}<select value={columnId} disabled={busy} onChange={(event) => { request.current += 1; setColumnId(event.target.value); setPreview(null); setError(''); }}><option value="">{t('Spalte wählen')}</option>{safeColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
      {!safeColumns.length ? <p className="inline-note">{t('Keine manuelle Zielspalte verfügbar. Lege eine manuelle Spalte an oder schalte automatische Starts aus.')}</p> : null}
      <ol className="card-split-drafts">{items.map((item, index) => <li key={index}>
        <div className="card-split-draft-title"><strong>{t('{0}. Teilkarte', index + 1)}</strong>{items.length > 2 ? <button className="text-button" type="button" disabled={busy} onClick={() => removeItem(index)}>{t('Entfernen')}</button> : null}</div>
        <label>{t('Titel')}<input value={item.title} maxLength={160} disabled={busy} onChange={(event) => changeItem(index, { title: event.target.value })} placeholder={t('Konkretes Ergebnis')} /></label>
        <label>{t('Beschreibung')}<textarea rows={2} value={item.description} maxLength={3000} disabled={busy} onChange={(event) => changeItem(index, { description: event.target.value })} placeholder={t('Was gehört dazu?')} /></label>
        <label>{t('Wartet auf Teilkarte')}<select value={item.dependsOnIndex ?? ''} disabled={busy || index === 0} onChange={(event) => changeItem(index, { dependsOnIndex: event.target.value === '' ? null : Number(event.target.value) })}><option value="">{t('Keine andere Teilkarte nötig')}</option>{items.slice(0, index).map((earlier, at) => <option key={at} value={at}>{at + 1}. {earlier.title.trim() || t('Ohne Titel')}</option>)}</select></label>
      </li>)}</ol>
      <div className="card-split-actions"><button type="button" className="text-button" disabled={busy || items.length >= 8} onClick={() => edit([...items, blank()])}>{t('Teilkarte hinzufügen')}</button>
        {!preview && <button type="button" className="secondary-button" disabled={busy || !safeColumns.some(column => column.id === columnId) || items.some((item) => !item.title.trim())} onClick={() => void checkPreview()}>{working ? t('Prüfe…') : t('Vorschau prüfen')}</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => { request.current += 1; setEditing(false); setPreview(null); setError(''); proposal?.onDiscard(); }}>{t('Abbrechen')}</button></div>
      {preview ? <div className="card-split-preview" aria-label={t('Teilkarten-Vorschau')}><strong>{t('{0} Karten in „{1}“ für „{2}“', preview.items.length, preview.destination.name, preview.parent.title)}</strong>
        <ol>{preview.items.map((item, index) => <li key={index}><div><span>{item.title}</span>{item.description ? <p>{item.description}</p> : null}</div><small>{item.dependsOnIndex !== null ? t('Nach „{0}“', preview.items[item.dependsOnIndex]!.title) : t('Keine andere Teilkarte nötig')}</small></li>)}</ol>
        <p>{t('Erst der nächste Klick speichert alle Karten gemeinsam. Es startet kein Agent.')}</p>
        <button type="button" className="primary-button" disabled={busy} onClick={() => void confirm()}>{t('Diese {0} Teilkarten anlegen', preview.items.length)}</button>
      </div> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}
