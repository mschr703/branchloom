import { useEffect, useMemo, useRef, useState } from 'react';
import type { DesignInspectionState } from '../../shared/design-inspection';
import type { ThemeTokenDefinition, ThemeTokenEditPreview, ThemeTokenEditResult, ThemeTokenInventory } from '../../shared/theme-tokens';
import { failureText } from '../failure-text';
import { useDesignToolText, type DesignToolPhrase } from './design-tool-phrases-language';
import './theme-tokens.css';

export function ThemeTokensPanel({ projectId, previewState, onPreviewState }: { projectId: string; previewState: DesignInspectionState; onPreviewState: (state: DesignInspectionState) => void }) {
  const t = useDesignToolText();
  const [inventory, setInventory] = useState<ThemeTokenInventory | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [selected, setSelected] = useState<ThemeTokenDefinition | null>(null);
  const [previewValue, setPreviewValue] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [editReview, setEditReview] = useState<{ kind: 'apply' | 'undo'; preview: ThemeTokenEditPreview } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [editNotice, setEditNotice] = useState<DesignToolPhrase | ''>('');
  const [lastApplied, setLastApplied] = useState<ThemeTokenEditResult | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    generation.current++;
    setInventory(null); setQuery(''); setLoading(false); setError(''); setCopied(''); setSelected(null); setPreviewValue(''); setPreviewBusy(false); setPreviewError(''); setEditReview(null); setEditBusy(false); setEditError(''); setEditNotice(''); setLastApplied(null);
    return () => { generation.current++; };
  }, [projectId]);

  async function scan() {
    if (editBusy) return;
    const current = ++generation.current;
    setLoading(true); setError(''); setCopied(''); setEditReview(null);
    try {
      const result = await window.studio.themeTokens(projectId);
      if (generation.current === current && result.projectId === projectId) setInventory(result);
    } catch (reason) {
      if (generation.current === current) { setInventory(null); setError(failureText(reason)); }
    } finally { if (generation.current === current) setLoading(false); }
  }

  async function copy(path: string, line: number) {
    const current = generation.current;
    try { await navigator.clipboard.writeText(`${path}:${line}`); if (generation.current === current) { setCopied(`${path}:${line}`); setError(''); } }
    catch { if (generation.current === current) setError('Dateipfad konnte nicht kopiert werden.'); }
  }

  async function applyPreview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || previewBusy || editBusy || !previewReady) return;
    setPreviewBusy(true); setPreviewError('');
    try { onPreviewState(await window.studio.designInspectionApplyThemePreview({ projectId, token: selected, value: previewValue })); }
    catch (reason) { setPreviewError(failureText(reason)); }
    finally { setPreviewBusy(false); }
  }

  async function resetPreview() {
    if (previewBusy || editBusy || !previewReady) return;
    setPreviewBusy(true); setPreviewError('');
    try { onPreviewState(await window.studio.designInspectionResetThemePreview(projectId)); setEditReview(null); }
    catch (reason) { setPreviewError(failureText(reason)); }
    finally { setPreviewBusy(false); }
  }

  function chooseToken(item: ThemeTokenDefinition) {
    setSelected(item);
    setPreviewValue(/^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:0|[1-9][0-9]?)(?:\.[0-9]{1,2})?px)$/.test(item.value) ? item.value : '');
    setPreviewError(''); setEditError(''); setEditReview(null);
  }

  async function reviewEdit(kind: 'apply' | 'undo') {
    const input = kind === 'undo' && lastApplied ? { projectId, token: lastApplied.token, value: lastApplied.previousValue } : selected ? { projectId, token: selected, value: previewValue } : null;
    if (!input || editBusy) return;
    const current = generation.current;
    setEditBusy(true); setEditError(''); setEditNotice(''); setEditReview(null);
    try { const preview = await window.studio.previewThemeTokenEdit(input); if (generation.current === current) setEditReview({ kind, preview }); }
    catch (reason) { if (generation.current === current) setEditError(failureText(reason)); }
    finally { if (generation.current === current) setEditBusy(false); }
  }

  async function confirmEdit() {
    if (!editReview || editBusy) return;
    const { kind, preview } = editReview;
    const current = generation.current;
    setEditBusy(true); setEditError('');
    try {
      const result = await window.studio.applyThemeTokenEdit({ projectId, token: preview.token, value: preview.value, reviewToken: preview.reviewToken, confirm: true });
      if (generation.current !== current) return;
      setSelected(result.token); setPreviewValue(result.token.value);
      setLastApplied(kind === 'apply' ? result : null);
      setEditReview(null);
      setEditNotice(kind === 'undo' ? 'Die letzte Token-Änderung wurde in der CSS-Datei zurückgenommen.' : 'CSS-Datei geändert. Der lokale Dev-Server kann die Vorschau neu laden.');
      try { const latest = await window.studio.themeTokens(projectId); if (generation.current === current) setInventory(latest); }
      catch { if (generation.current === current) setError('Die CSS-Datei wurde geändert; die Token-Liste konnte nicht neu geladen werden. Suche erneut.'); }
      try { const state = await window.studio.designInspectionResetThemePreview(projectId); if (generation.current === current) onPreviewState(state); }
      catch { try { const state = await window.studio.designInspectionState(); if (generation.current === current) onPreviewState(state); } catch { /* Source edit already succeeded. */ } }
    } catch (reason) { if (generation.current === current) setEditError(failureText(reason)); }
    finally { if (generation.current === current) setEditBusy(false); }
  }

  const currentInventory = inventory?.projectId === projectId ? inventory : null;
  const previewReady = previewState.ready && previewState.projectId === projectId;
  const activePreview = previewReady ? previewState.themePreview : null;
  const selectedPreviewActive = !!selected && activePreview?.name === selected.name && activePreview.path === selected.path && activePreview.line === selected.line && activePreview.value === previewValue;
  const filtered = useMemo(() => currentInventory?.definitions.filter((item) => `${item.name} ${item.path}`.toLocaleLowerCase('de-DE').includes(query.trim().toLocaleLowerCase('de-DE'))) ?? [], [currentInventory, query]);

  return <section className="theme-tokens" aria-label={t('CSS-Variablen im Projekt')}>
    <div className="theme-tokens-head"><div><h3>{t('Projekt-Tokens')}</h3><p>{t('Versionierte CSS-Variablen mit echter Fundstelle. Die Suche liest nur und führt keinen Projektcode aus.')}</p></div><button className="secondary-button" type="button" disabled={loading || editBusy} onClick={() => void scan()}>{loading ? t('Suche…') : currentInventory ? t('Erneut suchen') : t('Tokens suchen')}</button></div>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {currentInventory ? <>
      <p className="theme-tokens-summary" role="status">{t('{0} Definitionen aus {1} {1|CSS-Datei|CSS-Dateien}{2}.', currentInventory.definitions.length, currentInventory.scannedFiles, currentInventory.partial ? ` · ${t('unvollständig')}` : '')}</p>
      {currentInventory.notes.length ? <ul className="theme-tokens-notes">{currentInventory.notes.map((note) => <li key={note}>{t.message(note)}</li>)}</ul> : null}
      {currentInventory.definitions.length ? <label className="theme-tokens-search">{t('Nach Name oder Datei filtern')}<input type="search" maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('--surface oder src/theme.css')} /></label> : null}
      {filtered.length ? <ol className="theme-tokens-list">{filtered.map((item) => <li key={`${item.path}:${item.line}:${item.name}`}>
        <div><strong><code>{item.name}</code></strong><code>{item.value}{item.valueTruncated ? '…' : ''}</code><small>{item.path}:{item.line}</small></div>
        <div className="theme-tokens-actions">
          <button className="secondary-button" type="button" onClick={() => void copy(item.path, item.line)}>{copied === `${item.path}:${item.line}` ? t('Pfad kopiert') : t('Pfad kopieren')}</button>
          <button className="secondary-button" type="button" disabled={!previewReady || previewBusy || editBusy} onClick={() => chooseToken(item)}>{t('Testen')}</button>
        </div>
      </li>)}</ol> : <p className="theme-tokens-empty">{query ? t('Keine Treffer für diesen Filter.') : t('Keine passenden CSS-Variablen gefunden.')}</p>}
      {selected ? <form className="theme-tokens-preview" onSubmit={(event) => void applyPreview(event)}>
        <div><strong>{t.rich('{0} testen', <code>{selected.name}</code>)}</strong><small>{selected.path}:{selected.line} · {t('Nur in der offenen lokalen Vorschau')}</small></div>
        <label>{t('Neuer Wert')}<input type="text" maxLength={32} value={previewValue} onChange={(event) => { setPreviewValue(event.target.value); setEditReview(null); }} placeholder={t('#b89976 oder 12px')} disabled={!previewReady || previewBusy || editBusy || !!activePreview} /></label>
        <div className="theme-tokens-actions">
          <button className="primary-button" type="submit" disabled={!previewReady || previewBusy || editBusy || !previewValue.trim() || !!activePreview}>{t('Vorschau anwenden')}</button>
          <button className="secondary-button" type="button" disabled={!previewReady || previewBusy || editBusy || !activePreview} onClick={() => void resetPreview()}>{t('Zurücksetzen')}</button>
          <button className="secondary-button" type="button" disabled={!selectedPreviewActive || editBusy || previewBusy} onClick={() => void reviewEdit('apply')}>{t('Dateiänderung prüfen')}</button>
        </div>
        {activePreview ? <p role="status">{t.rich('Aktiv: {0}. Beim Schließen der Vorschau verfällt die Änderung.', <code>{activePreview.name}: {activePreview.value}</code>)}</p> : null}
        {previewError ? <p className="inline-error" role="alert">{t.message(previewError)}</p> : null}
      </form> : activePreview ? <div className="theme-tokens-preview">
        <p role="status">{t.rich('Aktiv: {0}', <code>{activePreview.name}: {activePreview.value}</code>)}</p>
        <button className="secondary-button" type="button" disabled={!previewReady || previewBusy} onClick={() => void resetPreview()}>{t('Zurücksetzen')}</button>
        {previewError ? <p className="inline-error" role="alert">{t.message(previewError)}</p> : null}
      </div> : null}
      {lastApplied ? <div className="theme-tokens-edit-result" role="status"><span>{t.rich('Zuletzt geändert: {0}', <code>{lastApplied.token.path}:{lastApplied.token.line}</code>)} · <code>{lastApplied.token.name}: {lastApplied.token.value}</code></span><button className="secondary-button" type="button" disabled={editBusy} onClick={() => void reviewEdit('undo')}>{t('Rücknahme prüfen')}</button></div> : null}
      {editReview ? <div className="theme-tokens-edit-review" aria-label={t('Geprüfte CSS-Änderung')}><strong>{editReview.kind === 'undo' ? t('Rücknahme prüfen') : t('Änderung vor dem Schreiben prüfen')}</strong><small>{editReview.preview.token.path}:{editReview.preview.token.line} · {t('nur diese Quelldefinition')}</small><pre><code>- {editReview.preview.before}{'\n'}+ {editReview.preview.after}</code></pre><button className="primary-button" type="button" disabled={editBusy} onClick={() => void confirmEdit()}>{editBusy ? t('Schreibe…') : editReview.kind === 'undo' ? t('Rücknahme bestätigen') : t('In CSS übernehmen')}</button></div> : null}
      {editNotice ? <p className="inline-note" role="status">{t(editNotice)}</p> : null}
      {editError ? <p className="inline-error" role="alert">{t.message(editError)}</p> : null}
    </> : null}
    <p className="theme-tokens-limit">{t('Dies sind Quelldefinitionen, keine berechneten Browserwerte. Die Vorschau akzeptiert nur Hex-Farben und Radien in px. Eine einzelne, unveränderte Git-CSS-Definition kann nach gesonderter Diff-Prüfung in die Datei übernommen werden. Ob ein Element sichtbar reagiert, hängt von der CSS-Kaskade ab.')}</p>
  </section>;
}
