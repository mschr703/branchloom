import { X } from 'lucide-react';
import type { MemoryVaultImportPreview } from '../../shared/types';
import { useEscape } from '../use-escape';
import { useMemoryText } from './memory-phrases-language';

export function MemoryVaultImportDialog({ preview, selected, busy, onToggle, onAll, onClose, onImport }: {
  preview: MemoryVaultImportPreview;
  selected: ReadonlySet<string>;
  busy: boolean;
  onToggle: (key: string) => void;
  onAll: (all: boolean) => void;
  onClose: () => void;
  onImport: () => void;
}) {
  const t = useMemoryText();
  const rejected = preview.files.length - preview.eligible;
  useEscape(!busy, onClose);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section className="dialog memory-vault-dialog" role="dialog" aria-modal="true" aria-labelledby="vault-dialog-title">
      <div className="dialog-heading"><h2 id="vault-dialog-title">{t('Import prüfen')}</h2><button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label={t('Schließen')}><X size={18} aria-hidden /></button></div>
      <p className="field-help">{t('Ordner: {0}', preview.directoryName)} · {t('{0} neue Notizen', preview.eligible)} · {t('{0} ausgelassen', rejected)}</p>
      <p className="field-help">{t('Nur ausgewählte neue Notizen werden lokal gespeichert. Vorhandene Titel werden nicht überschrieben. Es gibt keinen automatischen Abgleich.')}</p>
      <div className="memory-vault-selection"><button type="button" className="text-button" disabled={busy || !preview.eligible} onClick={() => onAll(true)}>{t('Alle neuen wählen')}</button><button type="button" className="text-button" disabled={busy || !selected.size} onClick={() => onAll(false)}>{t('Auswahl leeren')}</button></div>
      <div className="memory-vault-files" role="group" aria-label={t('Markdown-Dateien auswählen')}>
        {preview.files.length ? preview.files.map((file) => <label className="memory-vault-file" key={file.key}>
          <input type="checkbox" disabled={busy || !file.eligible} checked={selected.has(file.key)} onChange={() => onToggle(file.key)} />
          <span><strong>{file.title}</strong><small>{file.key}</small>{file.reason ? <small className="memory-vault-reason">{t.message(file.reason)}</small> : null}</span>
        </label>) : <p>{t('Keine Markdown-Dateien in diesem Ordner gefunden.')}</p>}
      </div>
      <div className="dialog-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>{t('Abbrechen')}</button><button className="primary-button" type="button" disabled={busy || selected.size === 0} onClick={onImport}>{busy ? t('Import läuft…') : t('{0} Notizen importieren', selected.size)}</button></div>
    </section>
  </div>;
}
