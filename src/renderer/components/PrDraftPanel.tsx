import { useEffect, useState } from 'react';
import type { PrDraftPreview } from '../../shared/types';
import { usePrDraftText } from './pr-draft-phrases-language';
import { CardPullRequest } from './CardPullRequest';
import { useTypedText } from '../typed-text';

export function PrDraftPanel({ cardId }: { cardId: string }) {
  const t = usePrDraftText();
  const [preview, setPreview] = useState<PrDraftPreview | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [copied, setCopied] = useState(false);
  useTypedText(!!preview && text !== preview.text && !copied);

  useEffect(() => { setPreview(null); setText(''); setError(undefined); setCopied(false); }, [cardId]);

  async function load() {
    setBusy(true); setError(undefined); setCopied(false);
    try {
      const next = await window.studio.previewPrDraft(cardId, t.language);
      setPreview(next); setText(next?.text ?? '');
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!preview || !text.trim()) return;
    setBusy(true); setError(undefined); setCopied(false);
    try {
      const current = await window.studio.previewPrDraft(cardId, t.language);
      if (!current || current.sourceHead !== preview.sourceHead || current.targetHead !== preview.targetHead) {
        throw new Error('Git-Stand hat sich geändert. Entwurf neu laden und Änderungen erneut prüfen.');
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  return <><CardPullRequest key={cardId} cardId={cardId} />
  <details className="card-detail-group"><summary>{t('PR-Entwurf')}</summary><section className="card-detail-group-content" aria-label={t('PR-Entwurf')}>
    <p className="section-copy">{t('Liest Kartenauftrag, Git-Commits, Dateinamen und gespeicherte Browser-QA. Der Text ist editierbar. Er erstellt keinen Pull Request und belegt keine Tests oder Reviews.')}</p>
    <button className="secondary-button" type="button" disabled={busy} onClick={() => void load()}>{t(busy ? 'Lese Git-Stand…' : preview ? 'Entwurf neu laden' : 'Entwurf erstellen')}</button>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {preview ? <>
      <p className="run-meta">{t('Quelle {0} · Ziel {1} · {2} lokale QA-Berichte. Änderungen am Text bleiben bis zum erneuten Laden hier sichtbar.', preview.sourceHead.slice(0, 12), preview.targetHead.slice(0, 12), preview.reportCount)}</p>
      <label className="field-label">{t('Markdown-Entwurf')}<textarea rows={16} value={text} onChange={(event) => { setText(event.target.value); setCopied(false); }} /></label>
      <button className="secondary-button" type="button" disabled={busy || !text.trim()} onClick={() => void copy()}>{t(copied ? 'Markdown kopiert' : 'Markdown kopieren')}</button>
    </> : null}
  </section></details></>;
}
