import { useEffect, useMemo, useState } from 'react';
import type { ComponentCatalog } from '../../shared/component-catalog';
import { failureText } from '../failure-text';
import { useDesignToolText } from './design-tool-phrases-language';
import './component-catalog.css';

export function ComponentCatalogPanel({ projectId }: { projectId: string }) {
  const t = useDesignToolText();
  const [catalog, setCatalog] = useState<ComponentCatalog | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => { setCatalog(null); setQuery(''); setError(''); setCopied(''); }, [projectId]);

  async function scan() {
    setLoading(true); setError(''); setCopied('');
    try { setCatalog(await window.studio.componentCatalog(projectId)); }
    catch (reason) { setCatalog(null); setError(failureText(reason)); }
    finally { setLoading(false); }
  }

  async function copy(path: string, line: number) {
    try { await navigator.clipboard.writeText(`${path}:${line}`); setCopied(`${path}:${line}`); setError(''); }
    catch { setError('Dateipfad konnte nicht kopiert werden.'); }
  }

  const filtered = useMemo(() => catalog?.candidates.filter((candidate) => `${candidate.name} ${candidate.path}`.toLocaleLowerCase('de-DE').includes(query.trim().toLocaleLowerCase('de-DE'))) ?? [], [catalog, query]);

  return <section className="component-catalog" aria-label={t('Komponenten-Quellen')}>
    <div className="component-catalog-head"><div><h3>{t('Komponenten-Quellen')}</h3><p>{t('Versionierte TSX-/JSX-Dateien nach exportierten JSX-Kandidaten durchsuchen. Branchloom führt ihren Code dabei nicht aus.')}</p></div><button className="secondary-button" type="button" disabled={loading} onClick={() => void scan()}>{loading ? t('Suche…') : catalog ? t('Erneut suchen') : t('Komponenten suchen')}</button></div>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {catalog ? <>
      <p className="component-catalog-summary" role="status">{t('{0} Kandidaten', catalog.candidates.length)} · {t('{0} {0|Datei|Dateien} gelesen{1}. Dateinamen und Zeilen sind Quellenhinweise, keine gerenderte Komponentenbibliothek.', catalog.scannedFiles, catalog.partial ? ` · ${t('unvollständig')}` : '')}</p>
      {catalog.notes.length ? <ul className="component-catalog-notes">{catalog.notes.map((note) => <li key={note}>{t.message(note)}</li>)}</ul> : null}
      {catalog.candidates.length ? <label className="component-catalog-search">{t('Kandidaten filtern')}<input type="search" maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Name oder Dateipfad')} /></label> : null}
      {filtered.length ? <ol className="component-catalog-list">{filtered.map((candidate) => <li key={`${candidate.path}:${candidate.line}:${candidate.name}`}><div><strong>{candidate.name}</strong><small>{candidate.kind === 'function' ? t('Exportierte Funktion') : t('Exportierte Konstante')}</small><code>{candidate.path}:{candidate.line}</code></div><button className="secondary-button" type="button" onClick={() => void copy(candidate.path, candidate.line)}>{copied === `${candidate.path}:${candidate.line}` ? t('Pfad kopiert') : t('Pfad kopieren')}</button></li>)}</ol> : <p className="component-catalog-empty">{query ? t('Keine Treffer für diesen Filter.') : t('Keine passenden exportierten JSX-Kandidaten gefunden.')}</p>}
    </> : null}
    <p className="component-catalog-limit">{t('Die Suche erkennt nur einfache Exportformen. Re-Exports, dynamische Komponenten, Framework-Metadaten und tatsächliche Renderzustände bleiben offen.')}</p>
  </section>;
}
