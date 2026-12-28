import { useEffect, useRef, useState } from 'react';
import type { TaskRevisionCleanupPreview, TaskRevisionHistory } from '../../shared/task-revisions';
import type { Card, Session } from '../../shared/types';
import type { SessionInputMode } from '../session-input-mode';
import type { Mutate } from './shared';
import { useCardText, type CardText } from './card-phrases-language';
import { TrialRecord } from './ResultTrialFeedback';
import { useUiLanguage } from '../ui-language';
import './task-revisions.css';

function deliveryLabel(t: CardText, delivery: string): string {
  switch (delivery) {
    case 'prepared': return t('Bereitgestellt');
    case 'submitting': return t('Zustellung ungeklärt');
    case 'submitted': return t('An Terminal geschrieben');
    case 'included': return t('In neuen Startkontext aufgenommen');
    default: return t('Zustellung ungeklärt');
  }
}

export function TaskCleanupPreview({ preview }: { preview: TaskRevisionCleanupPreview }) {
  const t = useCardText();
  return <section className="task-cleanup-preview" aria-label={t('Bereinigungsprüfung')}>
    <p className="section-copy">{t('Bis zu zwölf Stichworte je Gruppe aus altem und neuem Aufgabentext, geprüft am {0}. Sie belegen keine obsolete Implementierung. Branchloom löscht nichts.', t.date(preview.checkedAt))}</p>
    <div className="task-cleanup-terms"><p><strong>{t('Im neuen Text weiter genannt:')}</strong> {preview.retained.join(', ') || t('keine eindeutigen Stichworte')}</p>
      <p><strong>{t('Nur im alten Text:')}</strong> {preview.oldOnly.map((cue) => cue.term).join(', ') || t('keine eindeutigen Stichworte')}</p>
      <p><strong>{t('Neu genannt:')}</strong> {preview.newOnly.join(', ') || t('keine eindeutigen Stichworte')}</p></div>
    {preview.oldOnly.length ? <details><summary>{t('Alte Textstellen zu den Suchhinweisen')}</summary><ul>{preview.oldOnly.map((cue) => <li key={`${cue.source}-${cue.term}`}><strong>{cue.term}</strong> · {cue.source === 'title' ? t('Titel') : t('Beschreibung')}: {cue.excerpt}</li>)}</ul></details> : null}
    {preview.source ? <p className="section-copy">{t.rich('Karten-Worktree: {0} · Ziel {1} · gemeinsame Basis {2} · {3} geänderte Pfade, {4} lesbare Quelldateien geprüft', <code>{preview.source.head.slice(0, 10)}</code>,
      <code>{preview.source.targetHead.slice(0, 10)}</code>, <code>{preview.source.baseHead.slice(0, 10)}</code>, preview.source.changedFileCount, preview.source.inspectedFileCount)}{preview.source.worktreeDirty ? ` · ${t('nicht committierte Änderungen vorhanden')}` : ''}{preview.source.truncated ? ` · ${t('Auswertung begrenzt')}` : ''}.</p>
      : <p className="section-copy">{t('Für diese Karte ist kein Worktree gespeichert. Es gibt keinen Codebeleg für eine konkrete Bereinigung.')}</p>}
    {preview.matches.length ? <div className="task-cleanup-matches"><strong>{t('Quellstellen zur manuellen Prüfung')}</strong><p className="section-copy">{t('Prüfe, ob die Stelle tatsächlich zum entfallenen Umfang gehört. Eine Stichwortübereinstimmung allein rechtfertigt keine Löschung.')}</p><ul>{preview.matches.map((match) => <li key={`${match.term}-${match.path}-${match.line}`}>
      <span><code>{match.path}:{match.line}</code> · {t('Stichwort „{0}“', match.term)} · {t.rich('SHA-256-Anfang {0}', <code title={match.fileHash}>{match.fileHash.slice(0, 12)}</code>)}</span>
      <pre>{match.excerpt}</pre>
    </li>)}</ul></div> : <p className="section-copy">{t('Keine direkte Stichwortstelle in den begrenzt geprüften, geänderten Quelldateien gefunden. Das ist kein Nachweis, dass kein alter Code mehr existiert.')}</p>}
  </section>;
}

export function TaskRevisionPanel({ card, session, inputMode, mutate }: { card: Card; session: Session | null; inputMode: SessionInputMode; mutate: Mutate }) {
  const t = useCardText();
  const language = useUiLanguage();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<TaskRevisionHistory | null>(null);
  const [cleanup, setCleanup] = useState<TaskRevisionCleanupPreview | null>(null);
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    generation.current += 1;
    setOpen(false); setHistory(null); setCleanup(null); setTitle(card.title); setDescription(card.description);
    setReason(''); setError(''); setBusy(false); setCleanupBusy(false);
  }, [card.id]);

  useEffect(() => {
    if (!open) return;
    titleRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const request = ++generation.current;
    setCleanup(null); setCleanupBusy(false);
    void window.studio.taskRevisionHistory({ projectId: card.projectId, cardId: card.id })
      .then((value) => { if (request === generation.current) setHistory(value); })
      .catch((error) => { if (request === generation.current) setError(t.message(error)); });
  }, [open, card.id, card.projectId, card.updatedAt, session?.id, session?.state]);

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!history || busy || cleanupBusy || card.archivedAt) return;
    setBusy(true); setError('');
    const result = await mutate(() => window.studio.confirmTaskRevision({ projectId: card.projectId, cardId: card.id,
      expectedContentRevision: history.contentRevision, title, description, reason }));
    if (result) { setHistory(result); setCleanup(null); setReason(''); }
    else {
      setError(t('Die neue Revision wurde nicht bestätigt. Prüfe den aktuellen Kartenstand und lade den Entwurf neu.'));
      try { setHistory(await window.studio.taskRevisionHistory({ projectId: card.projectId, cardId: card.id })); }
      catch { /* The app-level error remains visible. */ }
    }
    setBusy(false);
  }

  async function inspectCleanup(revisionId: string) {
    if (busy || cleanupBusy) return;
    const request = generation.current;
    setCleanupBusy(true); setError(''); setCleanup(null);
    try {
      const result = await window.studio.previewTaskRevisionCleanup({ projectId: card.projectId, cardId: card.id, revisionId });
      if (request === generation.current) setCleanup(result);
    } catch (error) { if (request === generation.current) setError(t.message(error)); }
    finally { if (request === generation.current) setCleanupBusy(false); }
  }

  async function submit(revisionId: string) {
    if (!session || busy || cleanupBusy) return;
    setBusy(true); setError('');
    const result = await mutate(() => window.studio.submitTaskRevision({ projectId: card.projectId,
      cardId: card.id, revisionId, sessionId: session.id }));
    if (result) setHistory(result);
    else {
      setError(t('Die Zustellung wurde nicht bestätigt. Den gespeicherten Status prüfen; nicht blind erneut senden.'));
      try { setHistory(await window.studio.taskRevisionHistory({ projectId: card.projectId, cardId: card.id })); }
      catch { /* The app-level error remains visible. */ }
    }
    setBusy(false);
  }

  const current = history?.revisions[0];
  const canSubmit = Boolean(inputMode === 'interactive' && current && current.delivery === 'prepared' && current.committedContentRevision === history?.contentRevision
    && current.sourceSessionId && current.sourceSessionId === session?.id && session?.state === 'running');

  return <details className="task-revisions" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('Auftrag ändern')} {history?.total ? `· ${t('{0} {0|Revision|Revisionen}', history.total)}` : ''}</summary>
    <div className="task-revisions-content">
      <p className="section-copy">{t('Eine bestätigte Änderung ersetzt den Kartentext und bleibt mit altem Umfang und Grund erhalten. Bestehender Code wird nicht automatisch entfernt.')}</p>
      {session?.state === 'running' ? <p className="section-copy">{[t('Bestätigen pausiert weitere Workflow- und Queue-Schritte.'), inputMode === 'interactive'
        ? t('Danach kannst du die Revision ausdrücklich an diese interaktive PTY-Sitzung senden. Die Eingabe belegt keine inhaltliche Übernahme.')
        : inputMode === 'one-shot'
          ? t('Dieser laufende One-Shot nimmt keine Eingabe an. Die Revision wird beim nächsten geeigneten Agentenstart als Kontext angeboten.')
          : t('Direkte Eingabe für diesen Lauf ist nicht belegt. Die Revision wird beim nächsten geeigneten Agentenstart als Kontext angeboten.'),
      t('Laufende Team-Worker lassen sich hier nicht live umsteuern.')].join(' ')}</p> : null}
      <form className="stacked-form" onSubmit={(event) => void confirm(event)}>
        <label>{t('Neuer Titel')}<input ref={titleRef} value={title} maxLength={160} required disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>{t('Neuer Umfang')}<textarea value={description} maxLength={6000} rows={4} disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setDescription(event.target.value)} /></label>
        <label>{t('Warum ändert sich der Auftrag?')}<textarea value={reason} maxLength={1000} rows={2} required disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setReason(event.target.value)} /></label>
        <div className="task-revisions-actions"><button className="secondary-button small" type="submit" disabled={!history || busy || cleanupBusy || Boolean(card.archivedAt) || !reason.trim() || title.trim() === card.title && description === card.description}>{t('Neue Revision bestätigen')}</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => { setTitle(card.title); setDescription(card.description); setReason(''); setError(''); }}>{t('Entwurf zurücksetzen')}</button></div>
      </form>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {history?.revisions.map((item) => <article className="task-revision" key={item.id}>
        <div className="task-revision-heading"><strong>{t('Revision {0}', item.number)}</strong><span>{t.date(item.createdAt)}</span><span>{deliveryLabel(t, item.delivery)}</span></div>
        <p><strong>{t('Grund:')}</strong> {item.reason}</p>
        {item.trial?.cardId === card.id && item.trial.projectId === card.projectId && <TrialRecord record={item.trial} language={language} />}
        <details><summary>{t('Alter und neuer Umfang')}</summary><div className="task-revision-compare"><div><small>{t('Vorher')}</small><strong>{item.fromTitle}</strong><p>{item.fromDescription || t('Keine Beschreibung')}</p></div><div><small>{t('Jetzt')}</small><strong>{item.toTitle}</strong><p>{item.toDescription || t('Keine Beschreibung')}</p></div></div></details>
        {item.targetSessionId ? <small>{t('Sitzung:')} <code>{item.targetSessionId}</code></small> : null}
        {item.delivery === 'prepared' && item.committedContentRevision !== history.contentRevision ? <p className="inline-note">{t('Diese Revision ist durch eine spätere Kartenänderung überholt.')}</p> : null}
        {item.delivery === 'prepared' && item.sourceSessionId && (session?.id !== item.sourceSessionId || session.state !== 'running') ? <p className="inline-note">{t('Der ursprüngliche Lauf ist nicht mehr aktiv. Der neue Umfang wird beim nächsten geeigneten Agentenstart als Kontext angeboten.')}</p> : null}
        {item.id === current?.id && canSubmit ? <button className="secondary-button small" type="button" disabled={busy || cleanupBusy} onClick={() => void submit(item.id)}>{t('An diesen laufenden Agenten senden')}</button> : null}
        {item.id === current?.id && item.committedContentRevision === history.contentRevision ? <button className="text-button" type="button" disabled={busy || cleanupBusy} onClick={() => void inspectCleanup(item.id)}>{cleanupBusy ? t('Prüfe Quellen…') : t('Bereinigung prüfen')}</button> : null}
        {cleanup?.revisionId === item.id ? <TaskCleanupPreview preview={cleanup} /> : null}
      </article>)}
      {history && history.total > history.revisions.length ? <p className="inline-note">{t('Die neuesten {0} von {1} Revisionen werden gezeigt.', history.revisions.length, history.total)}</p> : null}
      {history?.revisions.some((item) => item.delivery === 'submitted' || item.delivery === 'included') ? <p className="inline-note">{t('Die Zustellung belegt nur PTY-Eingabe oder Startkontext, keine inhaltliche Übernahme durch den Agenten.')}</p> : null}
    </div>
  </details>;
}
