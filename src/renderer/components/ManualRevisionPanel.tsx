import { useEffect, useState } from 'react';
import type { ManualMergePreview, ManualRevision } from '../../shared/manual-revision';
import { useCheckText } from './check-phrases-language';
import { useTypedText } from '../typed-text';
import './manual-revision.css';

export function ManualConflictChoices({ preview, busy, onChoose, editingConflictId, editedText, onEdit, onEditText, onCancelEdit }: {
  preview: ManualMergePreview; busy: boolean;
  onChoose: (conflictId: string, choice: 'manual' | 'agent' | 'custom', customText?: string) => void;
  editingConflictId?: string | null; editedText?: string; onEdit?: (conflictId: string) => void;
  onEditText?: (text: string) => void; onCancelEdit?: () => void }) {
  const t = useCheckText();
  if (!preview.conflicts.length) return null;
  return <div className="manual-revision-conflicts" aria-label={t('Überschneidungen')}>
    {preview.conflicts.map((conflict, index) => <fieldset key={conflict.id}
      disabled={busy || Boolean(preview.staleReason) || Boolean(editingConflictId && editingConflictId !== conflict.id)}>
      <legend>{t('Überschneidung {0} von {1}', index + 1, preview.conflicts.length)} · {conflict.choice ? t('entschieden') : t('Entscheidung offen')}</legend>
      <div className="manual-revision-variants"><div><h4>{t('Gemeinsame Basis')}</h4><pre>{conflict.base || '(leer)'}</pre></div><div><h4>{t('Manuelle Fassung')}</h4><pre>{conflict.manual || '(leer)'}</pre></div><div><h4>{t('Agentenfassung')}</h4><pre>{conflict.agent || '(leer)'}</pre></div></div>
      <div className="manual-revision-choices"><label><input type="radio" name={`manual-conflict-${conflict.id}`} checked={conflict.choice === 'manual'} disabled={Boolean(editingConflictId)} onChange={() => onChoose(conflict.id, 'manual')} />{t('Manuelle Fassung übernehmen')}</label>
        <label><input type="radio" name={`manual-conflict-${conflict.id}`} checked={conflict.choice === 'agent'} disabled={Boolean(editingConflictId)} onChange={() => onChoose(conflict.id, 'agent')} />{t('Agentenfassung übernehmen')}</label>
        <button type="button" className="text-button" disabled={busy || Boolean(preview.staleReason) || Boolean(editingConflictId)} onClick={() => onEdit?.(conflict.id)}>{conflict.choice === 'custom' ? t('Eigene Fassung ändern') : t('Eigene Fassung schreiben')}</button></div>
      {editingConflictId === conflict.id ? <div className="manual-revision-editor">
        <label htmlFor={`manual-conflict-edit-${conflict.id}`}>{t('Eigene Fassung für diesen Konfliktblock')}</label>
        <textarea id={`manual-conflict-edit-${conflict.id}`} value={editedText ?? ''} rows={7} maxLength={32 * 1024} spellCheck={false}
          disabled={busy || Boolean(preview.staleReason)} onChange={(event) => onEditText?.(event.target.value)} />
        <small>{t('Nur dieser Block wird ersetzt. Änderungen im Textfeld werden erst nach „Auswahl speichern“ verwendet. Höchstens 32 KiB UTF-8.')}</small>
        <div className="manual-revision-editor-actions"><button type="button" className="secondary-button" disabled={busy || Boolean(preview.staleReason)}
          onClick={() => onChoose(conflict.id, 'custom', editedText ?? '')}>{t('Auswahl speichern')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={onCancelEdit}>{t('Abbrechen')}</button></div>
      </div> : conflict.choice === 'custom' ? <div className="manual-revision-custom"><h4>{t('Gespeicherte eigene Fassung')}</h4><pre>{conflict.customText || '(leer)'}</pre></div> : null}
      {conflict.chosenAt ? <small>{t('Gespeichert: {0}', t.date(conflict.chosenAt))}</small> : null}
    </fieldset>)}
  </div>;
}

export function ManualRevisionPanel({ cardId }: { cardId: string }) {
  const t = useCheckText();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [revisions, setRevisions] = useState<ManualRevision[]>([]);
  const [path, setPath] = useState('');
  const [revisionId, setRevisionId] = useState('');
  const [preview, setPreview] = useState<ManualMergePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editingConflictId, setEditingConflictId] = useState<string | null>(null);
  const [editedText, setEditedText] = useState('');
  const edited = preview?.conflicts.find(conflict => conflict.id === editingConflictId);
  useTypedText(!!edited && editedText !== (edited.customText ?? edited.manual));

  useEffect(() => {
    if (editingConflictId && !preview?.conflicts.some((conflict) => conflict.id === editingConflictId)) setEditingConflictId(null);
  }, [editingConflictId, preview]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void Promise.all([window.studio.manualRevisionFiles(cardId), window.studio.manualRevisions(cardId)])
      .then(([nextFiles, nextRevisions]) => {
        if (!live) return;
        setFiles(nextFiles); setPath(nextFiles[0] ?? ''); setRevisions(nextRevisions);
        setRevisionId(nextRevisions[0]?.id ?? '');
      }).catch((reason) => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [cardId, open]);

  async function refresh() {
    if (busy || editingConflictId) return;
    setBusy(true); setError('');
    try {
      const [nextFiles, nextRevisions] = await Promise.all([window.studio.manualRevisionFiles(cardId), window.studio.manualRevisions(cardId)]);
      setFiles(nextFiles); setPath((current) => nextFiles.includes(current) ? current : nextFiles[0] ?? '');
      setRevisions(nextRevisions); setRevisionId((current) => nextRevisions.some((item) => item.id === current) ? current : nextRevisions[0]?.id ?? '');
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function capture() {
    if (!path || busy || editingConflictId) return;
    setBusy(true); setError(''); setPreview(null); setEditingConflictId(null);
    try {
      const saved = await window.studio.captureManualRevision({ cardId, path });
      setRevisions((old) => [saved, ...old]); setRevisionId(saved.id);
      setPreview(await window.studio.previewManualRevision(saved.id));
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function compare() {
    if (!revisionId || busy || editingConflictId) return;
    setBusy(true); setError(''); setPreview(null); setEditingConflictId(null);
    try { setPreview(await window.studio.previewManualRevision(revisionId)); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!preview || busy || editingConflictId || preview.resolvedCombined === null || preview.staleReason) return;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.applyManualRevision({ revisionId: preview.revision.id, previewToken: preview.previewToken, resolutionToken: preview.resolutionToken, confirm: true });
      setRevisions((old) => old.map((item) => item.id === saved.id ? saved : item));
      setPreview(await window.studio.previewManualRevision(saved.id));
      setFiles(await window.studio.manualRevisionFiles(cardId));
    } catch (reason) {
      setError(t.message(reason));
      setPreview(await window.studio.previewManualRevision(preview.revision.id).catch(() => null));
    } finally { setBusy(false); }
  }

  async function choose(conflictId: string, choice: 'manual' | 'agent' | 'custom', customText?: string) {
    if (!preview || busy || preview.staleReason) return;
    if (editingConflictId && (conflictId !== editingConflictId || choice !== 'custom')) return;
    setBusy(true); setError('');
    try {
      setPreview(await window.studio.setManualRevisionConflictChoice({ revisionId: preview.revision.id,
        previewToken: preview.previewToken, conflictId, choice, customText }));
      setEditingConflictId(null);
    } catch (reason) {
      setError(t.message(reason));
      setPreview(await window.studio.previewManualRevision(preview.revision.id).catch(() => null));
    } finally { setBusy(false); }
  }

  return <section className="manual-revision" aria-label={t('Manuelle Zwischenänderungen')}>
    <div className="manual-revision-heading"><h3>{t('Manuelle Zwischenänderungen')}</h3><button className="text-button" type="button" aria-expanded={open}
      disabled={Boolean(editingConflictId)} onClick={() => setOpen((value) => !value)}>{open ? t('Schließen') : t('Öffnen')}</button></div>
    {open ? <>
    <button className="text-button" type="button" disabled={busy || Boolean(editingConflictId)} onClick={() => void refresh()}>{t('Dateien aktualisieren')}</button>
    {editingConflictId ? <p role="status">{t('Speichere die eigene Fassung oder brich die Bearbeitung ab, bevor du Datei oder Revision wechselst.')}</p> : null}
    <p>{t('Vergleiche eine Textdatei mit dem Commit der Karte. Geschrieben wird dabei noch nichts.')}</p>
    <div className="manual-revision-row"><label>{t('Geänderte Zieldatei')}<select value={path} onChange={(event) => setPath(event.target.value)} disabled={busy || Boolean(editingConflictId) || files.length === 0}>
      {files.length ? files.map((file) => <option key={file} value={file}>{file}</option>) : <option value="">{t('Keine passende Datei')}</option>}
    </select></label><button className="secondary-button" type="button" disabled={busy || Boolean(editingConflictId) || !path} onClick={() => void capture()}>{t('Änderung festhalten')}</button></div>
    {revisions.length ? <div className="manual-revision-row"><label>{t('Gespeicherte Revision')}<select value={revisionId} onChange={(event) => { if (editingConflictId) return; setRevisionId(event.target.value); setPreview(null); }} disabled={busy || Boolean(editingConflictId)}>
      {revisions.map((item) => <option key={item.id} value={item.id}>{item.path} · {t.date(item.capturedAt)}{item.appliedAt ? ` · ${t('angewendet')}` : ''}</option>)}
    </select></label><button className="text-button" type="button" disabled={busy || Boolean(editingConflictId) || !revisionId} onClick={() => void compare()}>{t('Dreifachvergleich öffnen')}</button></div> : null}
    {preview ? <div className="manual-revision-result">
      <p><strong>{preview.hasConflicts ? t('Überschneidung') : t('Zusammenführbar')}</strong> · {t('Basis {0}', preview.revision.baseHead.slice(0, 8))} · {t('Agent {0}', preview.sourceHead.slice(0, 8))}</p>
      {preview.staleReason ? <p className="inline-error" role="alert">{t.message(preview.staleReason)}</p> : null}
      {preview.hasConflicts ? <p>{t('Beide Seiten haben dieselbe Stelle geändert. Wähle für jede Überschneidung eine Fassung oder bearbeite genau diesen Block. Gespeicherte Entscheidungen bleiben für diese Vorschau erhalten.')}</p> : <p>{t('Die Vorschau enthält beide Änderungen. Prüfe sie vor dem ausdrücklichen Schreiben in die Zieldatei.')}</p>}
      <ManualConflictChoices preview={preview} busy={busy} editingConflictId={editingConflictId} editedText={editedText}
        onEdit={(id) => { if (editingConflictId) return; const conflict = preview.conflicts.find((entry) => entry.id === id); if (!conflict) return;
          setEditedText(conflict.customText ?? conflict.manual); setEditingConflictId(id); }}
        onEditText={setEditedText} onCancelEdit={() => setEditingConflictId(null)}
        onChoose={(id, choice, customText) => void choose(id, choice, customText)} />
      <details><summary>{t('Vollständige Quelldateien')}</summary><div className="manual-revision-variants"><div><h4>{t('Gemeinsame Basis')}</h4><pre>{preview.base}</pre></div><div><h4>{t('Manuelle Revision')}</h4><pre>{preview.manual}</pre></div><div><h4>{t('Agenten-Commit')}</h4><pre>{preview.agent}</pre></div></div></details>
      <details open={preview.hasConflicts}><summary>{preview.resolvedCombined === null ? t('Unentschiedener Vergleich') : t('Ergebnis vor dem Schreiben')}</summary><pre>{preview.resolvedCombined ?? preview.combined}</pre></details>
      {preview.resolvedCombined !== null && !preview.staleReason ? <><p>{t('Es wird nur diese eine Zieldatei geschrieben. Der Ziel-Checkout bleibt danach absichtlich uncommittet; die Integrationswarteschlange übernimmt ihn nicht automatisch.')}</p>
        <button className="secondary-button" type="button" disabled={busy || Boolean(editingConflictId)} onClick={() => void apply()}>{t('Diese Datei zusammengeführt schreiben')}</button></> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </> : null}
  </section>;
}
