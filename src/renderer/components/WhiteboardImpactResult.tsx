import type { WhiteboardDirectImporter, WhiteboardImpact } from '../../shared/whiteboard-impact';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';

export function WhiteboardImpactResult({ impact, onDraft }: { impact: WhiteboardImpact; onDraft?: (site: WhiteboardDirectImporter, button: HTMLButtonElement) => void }) {
  const t = useWhiteboardPhrases();
  return <div className="wb-impact-result"><strong role="status">{t('{0} direkte {0|Importstelle|Importstellen} gefunden', impact.importers.length)}</strong>
    <small>{t('Bezug: {0}', impact.referenceKind === 'file' ? t('Datei') : t('Ordner'))} <code>{impact.referencePath}</code></small>
    <small>{t('{0} Dateien geprüft', impact.scannedFiles)} · {impact.partial ? t('Unvollständige Prüfung') : t('Prüfung innerhalb der Grenzen abgeschlossen')}</small>
    {impact.importers.length ? <ol>{impact.importers.map((item, index) => <li key={`${item.path}-${item.line}-${index}`}><code>{item.path}:{item.line}</code><span>→ {item.targetPath}</span>{onDraft ? <button className="secondary-button" type="button" aria-label={t('Kartenentwurf aus Import {0} Zeile {1}', item.path, item.line)} onClick={(event) => onDraft(item, event.currentTarget)}>{t('Kartenentwurf')}</button> : null}</li>)}</ol> : <p>{t('Keine direkte relative Importstelle im untersuchten Teil gefunden.')}</p>}
    <strong>{t('Indirekte Importpfade (bis 3 Schritte): {0}', impact.transitiveImporters.length)}</strong>
    {impact.transitiveImporters.length ? <ol>{impact.transitiveImporters.map((item) => <li key={item.path}>
      <span>{t('{0} Schritte:', item.depth)} </span>{item.chain.map((edge, index) => <span key={`${edge.path}-${edge.line}`}><code>{edge.path}:{edge.line}</code> → {index === item.chain.length - 1 ? <code>{edge.targetPath}</code> : null}</span>)}
    </li>)}</ol> : <p>{t('Keine indirekte relative Importkette im untersuchten Teil gefunden.')}</p>}
    {impact.notes.map((note) => <p className="wb-impact-note" key={note}>{t.message(note)}</p>)}
  </div>;
}
