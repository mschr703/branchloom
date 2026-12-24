import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import type { AgentPreset, Card, CardQaReport } from '../../shared/types';
import type { ReviewComment } from '../../shared/diff-review';
import type { CardCriterion, CardCriterionEvidenceKind } from '../../shared/card-acceptance';
import type { CardWatchCheck } from '../../shared/manager-watch';
import { CriteriaProposals } from './CriteriaProposals';
import { pointLabel, watchTime } from './ManagerReport';
import { managerWatchText } from './manager-watch-language';
import { useCardText } from './card-phrases-language';
import './card-acceptance.css';

export function CardAcceptancePanel({ card, agents, onOpenAgents, onOpenEvidence, onChanged }: { card: Card; agents: AgentPreset[]; onOpenAgents?: () => void; onOpenEvidence: (kind: CardCriterionEvidenceKind, sourceId: string) => void; onChanged?: () => void }) {
  const t = useCardText();
  const [criteria, setCriteria] = useState<CardCriterion[]>([]);
  const [reports, setReports] = useState<CardQaReport[]>([]);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [check, setCheck] = useState<CardWatchCheck | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sourcesError, setSourcesError] = useState('');

  async function refresh() {
    const [criteriaResult, reportsResult, commentsResult] = await Promise.allSettled([
      window.studio.cardCriteria(card.id), window.studio.cardQaReports(card.id), window.studio.listReviewComments(card.id),
    ]);
    if (criteriaResult.status === 'rejected') throw criteriaResult.reason;
    setCriteria(criteriaResult.value);
    setReports(reportsResult.status === 'fulfilled' ? reportsResult.value : []);
    setComments(commentsResult.status === 'fulfilled' ? commentsResult.value : []);
    setSourcesError(reportsResult.status === 'rejected' || commentsResult.status === 'rejected' ? t('Einige Prüfquellen konnten nicht geladen werden. Bitte erneut laden.') : '');
  }

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setSourcesError(''); setCriteria([]); setReports([]); setComments([]); setDraft('');
    void Promise.allSettled([window.studio.cardCriteria(card.id), window.studio.cardQaReports(card.id), window.studio.listReviewComments(card.id)]).then(([criteriaResult, reportsResult, commentsResult]) => {
      if (!active) return;
      if (criteriaResult.status === 'fulfilled') setCriteria(criteriaResult.value);
      else setError(t.message(criteriaResult.reason));
      setReports(reportsResult.status === 'fulfilled' ? reportsResult.value : []);
      setComments(commentsResult.status === 'fulfilled' ? commentsResult.value : []);
      if (reportsResult.status === 'rejected' || commentsResult.status === 'rejected') setSourcesError(t('Einige Prüfquellen konnten nicht geladen werden. Bitte erneut laden.'));
      setLoading(false);
    });
    return () => { active = false; };
  }, [card.id]);

  useEffect(() => onChanged?.(), [criteria]);
  // What the manager found is an extra. Without it the criteria are complete, too.
  useEffect(() => {
    let active = true;
    setCheck(null);
    window.studio.cardWatchCheck?.(card.id).then(found => { if (active) setCheck(found); }, () => undefined);
    return () => { active = false; };
  }, [card.id]);

  async function apply(action: () => Promise<CardCriterion[]>) {
    if (busy) return;
    setBusy(true); setError('');
    try { setCriteria(await action()); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function reload() {
    setBusy(true); setError('');
    try { await refresh(); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  const gaps = criteria.filter((item) => !item.evidence.some((link) => link.sourceAvailable && link.currentForCriterion)).length;
  const disabled = busy || Boolean(card.archivedAt);

  return <section className="card-acceptance" aria-label={t('Abnahmekriterien')}>
    <div className="section-heading"><ClipboardCheck size={19} aria-hidden="true" /><h3>{t('Abnahmekriterien')}</h3></div>
    <p className="section-copy">{t('Beschreibe überprüfbare Ergebnisse. Ordne gespeicherte Browser-QA-Berichte oder Diff-Kommentare bewusst zu; ein Verweis bestätigt die Erfüllung nicht automatisch.')}</p>
    {loading ? <p className="section-copy" role="status">{t('Kriterien werden geladen…')}</p> : <>
      <div className="card-acceptance-status" role="status"><span>{t('{0} {0|Kriterium|Kriterien}', criteria.length)}</span><strong>{gaps ? t('{0} ohne gültigen Prüfverweis', gaps) : criteria.length ? t('Alle mit Prüfverweis') : t('Noch keine Kriterien')}</strong><button type="button" className="text-button" disabled={busy} onClick={() => void reload()}>{t('Quellen aktualisieren')}</button></div>
      {criteria.length ? <ol className="card-acceptance-list">{criteria.map((criterion) => <CriterionRow key={criterion.id} criterion={criterion} check={check} reports={reports} comments={comments} disabled={disabled} archived={Boolean(card.archivedAt)} onApply={apply} onOpenEvidence={onOpenEvidence} />)}</ol>
        : card.archivedAt ? null : <CriteriaProposals projectId={card.projectId} agents={agents} cardIds={[card.id]} onOpenAgents={onOpenAgents} onTaken={() => void reload()} />}
      {card.archivedAt ? <p className="inline-note">{t('Archivierte Karten bleiben lesbar; stelle die Karte zum Bearbeiten wieder her.')}</p> : <form className="card-acceptance-create" onSubmit={(event) => { event.preventDefault(); if (!draft.trim()) return; void apply(async () => { const saved = await window.studio.createCardCriterion({ cardId: card.id, text: draft }); setDraft(''); return saved; }); }}>
        <label>{t('Neues Kriterium')}<input value={draft} maxLength={500} disabled={busy} onChange={(event) => setDraft(event.target.value)} placeholder={t('Was muss nachweisbar funktionieren?')} /></label>
        <button type="submit" className="secondary-button" disabled={busy || !draft.trim()}>{t('Kriterium hinzufügen')}</button>
      </form>}
      {sourcesError ? <p className="inline-note" role="status">{sourcesError}</p> : null}
    </>}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}

function CriterionRow({ criterion, check, reports, comments, disabled, archived, onApply, onOpenEvidence }: {
  criterion: CardCriterion; check: CardWatchCheck | null; reports: CardQaReport[]; comments: ReviewComment[]; disabled: boolean; archived: boolean;
  onApply: (action: () => Promise<CardCriterion[]>) => Promise<void>;
  onOpenEvidence: (kind: CardCriterionEvidenceKind, sourceId: string) => void;
}) {
  const t = useCardText();
  const [text, setText] = useState(criterion.text);
  const [sourceKey, setSourceKey] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { setText(criterion.text); }, [criterion.text]);
  const watched = managerWatchText.useText(), point = check?.points.find(item => item.criterionId === criterion.id && item.text === criterion.text);
  const live = criterion.evidence.some((item) => item.sourceAvailable && item.currentForCriterion);
  const options = [
    ...reports.map((report) => ({ key: `qa:${report.id}`, label: `QA ${t.date(report.endedAt)} · ${report.status} · ${report.requestedUrl}` })),
    ...comments.map((comment) => ({ key: `review:${comment.id}`, label: `${t('Review {0}:{1}', comment.filePath, comment.line)} · ${comment.body.slice(0, 90)}` })),
  ];
  return <li className="card-acceptance-item"><div className="card-acceptance-item-head"><strong>{criterion.text}</strong><span className={live ? 'card-acceptance-linked' : 'card-acceptance-gap'}>{live ? t('Prüfverweis vorhanden') : t('Prüfverweis fehlt')}</span></div>
    {check && point ? <div className="manager-check"><p>{watched('Manager, {0}', watchTime(watched, check.checkedAt))}{check.outdated ? <> ({watched('vor der letzten Arbeit')})</> : null}: <strong>{pointLabel(watched, point)}</strong></p>
      {point.quote ? <code>{point.quote}</code> : null}</div> : null}
    {criterion.evidence.length ? <ul className="card-acceptance-evidence">{criterion.evidence.map((link) => <li key={link.id}><div><strong>{t.message(link.sourceLabel)}</strong><span>{!link.currentForCriterion ? t('Frühere Formulierung') : link.sourceStatus === 'passed' ? t('QA ohne erfasste Fehler') : link.sourceStatus === 'failed' ? t('QA mit Fehlern') : link.sourceStatus === 'error' ? t('QA nicht abgeschlossen') : link.sourceStatus === 'review' ? t('Review-Kommentar') : t('Quelle fehlt')}</span></div><p>{link.note}</p><div className="card-acceptance-evidence-actions">{link.sourceAvailable ? <button type="button" className="text-button" onClick={() => onOpenEvidence(link.kind, link.sourceId)}>{t('Quelle öffnen')}</button> : null}<button type="button" className="text-button" disabled={disabled} onClick={() => void onApply(() => window.studio.unlinkCardCriterionEvidence({ cardId: criterion.cardId, criterionId: criterion.id, evidenceId: link.id }))}>{t('Verweis lösen')}</button></div></li>)}</ul> : null}
    {!archived ? <details className="card-acceptance-edit"><summary>{t('Kriterium und Verweise bearbeiten')}</summary>
      <form onSubmit={(event) => { event.preventDefault(); if (text.trim() === criterion.text) return; void onApply(() => window.studio.updateCardCriterion({ cardId: criterion.cardId, criterionId: criterion.id, text })); }}><label>{t('Formulierung')}<input value={text} maxLength={500} disabled={disabled} onChange={(event) => setText(event.target.value)} /></label><button type="submit" className="secondary-button small" disabled={disabled || !text.trim() || text.trim() === criterion.text}>{t('Text speichern')}</button></form>
      <form onSubmit={(event) => { event.preventDefault(); if (!sourceKey || !note.trim()) return; const at = sourceKey.indexOf(':'); const kind = sourceKey.slice(0, at) as CardCriterionEvidenceKind; const sourceId = sourceKey.slice(at + 1); void onApply(async () => { const saved = await window.studio.linkCardCriterionEvidence({ cardId: criterion.cardId, criterionId: criterion.id, kind, sourceId, note }); setSourceKey(''); setNote(''); return saved; }); }}>
        <label>{t('Gespeicherte Prüfquelle')}<select value={sourceKey} disabled={disabled} onChange={(event) => setSourceKey(event.target.value)}><option value="">{t('Quelle wählen')}</option>{options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
        <label>{t('Was deckt diese Quelle ab?')}<input value={note} maxLength={500} disabled={disabled} onChange={(event) => setNote(event.target.value)} placeholder={t('Konkrete Beobachtung oder offene Frage')} /></label>
        <button type="submit" className="secondary-button small" disabled={disabled || !sourceKey || !note.trim()}>{t('Verweis speichern')}</button>
        {!options.length ? <small>{t('Für diese Karte gibt es noch keinen QA-Bericht oder Diff-Kommentar. Prüfe die Quellen unten und lade sie dann hier neu.')}</small> : null}
      </form>
      <button type="button" className="text-button card-acceptance-delete" disabled={disabled} onClick={() => { if (window.confirm(t('Kriterium und seine Verweise entfernen?'))) void onApply(() => window.studio.deleteCardCriterion({ cardId: criterion.cardId, criterionId: criterion.id })); }}>{t('Kriterium entfernen')}</button>
    </details> : null}
  </li>;
}
