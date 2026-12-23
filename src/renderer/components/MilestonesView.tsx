import { useWorkspaceText } from '../workspace-language';
import { useUiLanguage } from '../ui-language';
import { viewName } from '../project-views';
import { languageLocale } from '../language';
import { failureText } from '../failure-text';
import { useEffect, useRef, useState } from 'react';
import { GitCommitHorizontal, GitCompare, FolderOpen, Plus } from 'lucide-react';
import type { MilestoneCheckout, MilestoneComparison, ProjectMilestone } from '../../shared/milestones';
import { MilestoneImageCompare } from './milestone-image-compare';
import { useTaskToolText, type TaskToolText } from './task-tool-phrases-language';
import './milestones.css';

const PREVIEW_FAILED = 'Die Vorschau der Zeitmaschine konnte nicht geladen werden.';
/** A failed capture arrives as this sentence followed by its cause. */
const shownError = (t: TaskToolText, error: string) => error.startsWith(`${PREVIEW_FAILED} `)
  ? `${t(PREVIEW_FAILED)} ${t.message(error.slice(PREVIEW_FAILED.length + 1))}` : t.message(error);

export function MilestonesView({ projectId }: { projectId: string }) {
  const tx = useWorkspaceText();
  const t = useTaskToolText();
  const language = useUiLanguage();
  const locale = languageLocale(language);
  const comparisonRef = useRef<HTMLElement>(null);
  const [items, setItems] = useState<ProjectMilestone[]>([]);
  const [label, setLabel] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [comparison, setComparison] = useState<MilestoneComparison | null>(null);
  const [checkout, setCheckout] = useState<MilestoneCheckout | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true); setSelected(null); setComparison(null); setCheckout(null); setPreviewImage(null); setPreviewError('');
    window.studio.listMilestones(projectId).then((result) => { if (active) setItems(result); })
      .catch((reason: unknown) => { if (active) setError(failureText(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || previewBusy || loading || !label.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const item = previewUrl.trim()
        ? await window.studio.createMilestoneWithPreview({ projectId, label, url: previewUrl.trim() })
        : await window.studio.createMilestone({ projectId, label });
      setItems(await window.studio.listMilestones(projectId));
      setSelected(null); setComparison(null); setCheckout(null); setPreviewImage(null); setPreviewError(''); setLabel(''); setPreviewUrl('');
      setNotice(item.previewAvailable ? t('Git-Stand und Vorschau lokal gespeichert.') : t('Git-Stand lokal gespeichert.'));
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!comparison) return;
    const panel = comparisonRef.current;
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView?.({ block: 'nearest' });
  }, [comparison]);

  async function compare(id: string) {
    if (busy) return;
    setSelected(id); setComparison(null); setCheckout(null); setPreviewImage(null); setPreviewError(''); setBusy(true); setError(''); setNotice('');
    try { setComparison(await window.studio.compareMilestone({ projectId, milestoneId: id })); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function openIsolated() {
    if (!selected || busy) return;
    if (!window.confirm(tx('Diesen Stand in einem separaten Ordner bereitstellen? Dein aktueller Projektordner bleibt unverändert. Einen vorhandenen Ordner prüft Branchloom vor der Wiederverwendung.'))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.checkoutMilestone({ projectId, milestoneId: selected, confirm: true });
      setCheckout(result);
      setNotice(result.reused ? tx('Vorhandenen Ordner geprüft.') : tx('Stand im separaten Ordner wiederhergestellt.'));
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function showPreview() {
    if (!comparison?.milestone.previewAvailable || !selected || busy || previewBusy) return;
    setPreviewBusy(true); setPreviewError('');
    try { setPreviewImage(await window.studio.milestonePreviewImage({ projectId, milestoneId: selected })); }
    catch (reason) { setPreviewError(failureText(reason)); }
    finally { setPreviewBusy(false); }
  }

  return <section className="milestones-page" aria-label={viewName('milestones', language)}>
    <header className="milestones-heading"><h2>{viewName('milestones', language)}</h2>
      <p>{tx('Gib dem aktuellen Git-Commit einen Namen. So kannst du später die Änderungen vergleichen oder den Stand in einem eigenen Ordner wiederherstellen.')}</p>
    </header>
    <div className="milestones-layout">
    <form className="milestones-create" onSubmit={(event) => void create(event)}>
      <label>{tx('Name für diesen Stand')}<input disabled={busy} value={label} maxLength={80} onChange={(event) => setLabel(event.target.value)} placeholder={tx('z. B. Vor dem Layoutwechsel')} /></label>
      <button type="submit" className="primary-button" disabled={busy || loading || previewBusy || !label.trim()}><Plus size={16} /> {tx('Stand speichern')}</button>
      <details className="milestones-preview-option"><summary>{previewUrl.trim() ? tx('Mit lokaler Vorschau') : tx('Vorschau hinzufügen')}</summary><label>{tx('Lokale Webadresse')}<input disabled={busy} type="url" value={previewUrl} maxLength={2048} onChange={(event) => setPreviewUrl(event.target.value)} placeholder="http://127.0.0.1:5173/" /></label><p>{tx('Starte zuerst den lokalen Webserver. Das Bild bleibt auf diesem Gerät.')}</p></details>
      <small>{tx('Der Stand verweist auf den letzten Commit. Schließe offene Änderungen zuerst in Git ab.')}</small>
    </form>
    <div className="milestones-history">
    <h3>{tx('Gespeicherte Stände')}</h3>
    {error ? <p className="milestones-feedback error" role="alert">{shownError(t, error)}</p> : null}
    {notice ? <p className="milestones-feedback" role="status">{notice}</p> : null}
    <div className="milestones-list" role="group" aria-label={tx('Gespeicherte Stände')}>
      {loading ? <p className="milestones-empty">{tx('Stände werden geladen…')}</p> : items.length === 0 ? <p className="milestones-empty">{tx('Hier erscheint dein erster gespeicherter Stand.')}</p> : items.map((item) =>
        <button key={item.id} type="button" aria-pressed={selected === item.id} className={selected === item.id ? 'milestones-item selected' : 'milestones-item'} onClick={() => void compare(item.id)} disabled={busy || previewBusy}>
          <GitCommitHorizontal size={18} aria-hidden="true" /><span><strong>{item.label}</strong><small>{new Date(item.createdAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })} · {item.branch ?? t('ohne Branch')} · {item.commit.slice(0, 12)}{item.previewAvailable ? ` · ${t('Vorschau')}` : ''}</small></span>
          <span className="milestones-item-action"><GitCompare size={15} aria-hidden="true" /> {tx('Vergleichen')}</span>
        </button>)}
    </div>
    {items.length > 0 && !comparison && <p className="milestones-hint">{tx('Wähle einen Stand aus, um die Änderungen seit diesem Commit zu sehen.')}</p>}
    {comparison ? <section ref={comparisonRef} tabIndex={-1} className="milestones-comparison" aria-label={tx('Git-Vergleich')}>
      <div className="milestones-comparison-head">
        <h3>{comparison.milestone.label}</h3>
        <p><GitCommitHorizontal size={16} aria-hidden="true" /> {comparison.milestone.commit.slice(0, 10)} → {t('aktuell')} · {comparison.currentCommit.slice(0, 10)}</p>
      </div>
      {!comparison.isAncestor && <p className="milestones-condition">{tx('Der gespeicherte Stand liegt außerhalb der aktuellen Git-Historie.')}</p>}
      {!comparison.workingTreeClean && <p className="milestones-condition">{tx('Offene Änderungen im Projekt fehlen in diesem Vergleich.')}</p>}
      <div className="milestones-preview-result">
        {comparison.milestone.previewAvailable ? <><p>{tx('Lokale Vorschau von')} {comparison.milestone.previewSource} · {comparison.milestone.previewCapturedAt ? new Date(comparison.milestone.previewCapturedAt).toLocaleString(locale) : tx('Zeit unbekannt')}</p><button type="button" className="secondary-button small" disabled={busy || previewBusy} onClick={() => void showPreview()}>{previewBusy ? tx('Lädt…') : previewImage ? tx('Bild erneut laden') : tx('Vorschau ansehen')}</button></> : <p>{tx('Für diesen Stand gibt es keine Vorschau.')}</p>}
        {previewError ? <p className="milestones-feedback error" role="alert">{t.message(previewError)}</p> : null}
        {previewImage ? <img src={previewImage} alt={tx('Lokale Vorschau von') + ' ' + comparison.milestone.label} /> : null}
        {comparison.milestone.previewAvailable ? <p>{tx('Das Bild zeigt den damaligen lokalen Server. Er kann vom gespeicherten Commit abweichen.')}</p> : null}
      </div>
      {comparison.changedFiles.length === 0 ? <p className="milestones-empty">{tx('Zwischen den beiden Commits gibt es keine Dateiänderungen.')}</p> : <ul className="milestones-files">{comparison.changedFiles.map((file, index) => <li key={`${file.path}-${index}`}><span>{file.status}</span><code>{file.path}</code></li>)}</ul>}
      {comparison.truncated ? <p className="milestones-condition">{tx('Es werden höchstens 200 geänderte Dateien angezeigt.')}</p> : null}
      <div className="milestones-restore">
        <div><h4>{tx('Separat wiederherstellen')}</h4><p>{tx('Dein aktueller Projektordner bleibt unverändert.')}</p></div>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void openIsolated()}>
          <FolderOpen size={16} aria-hidden="true" /> {checkout ? tx('Ordner prüfen') : tx('Stand bereitstellen')}
        </button>
      </div>
      {checkout ? <p className="milestones-checkout" role="status">{tx('Ordner')} · <code>{checkout.path}</code>{checkout.workingTreeClean ? '' : tx(' · Enthält eigene Änderungen. Die Dateien blieben unverändert.')}</p> : null}
    </section> : null}
    {items.some((item) => item.previewAvailable) && <MilestoneImageCompare key={projectId} projectId={projectId} milestones={items} />}
    </div>
    </div>
  </section>;
}
