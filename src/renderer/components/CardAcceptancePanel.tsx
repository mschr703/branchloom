import { useEffect, useState, type ReactNode } from 'react';
import { Check, Circle, CircleAlert, CircleHelp, Pencil } from 'lucide-react';
import type { AgentPreset, Card, CardQaReport } from '../../shared/types';
import type { ReviewComment } from '../../shared/diff-review';
import type { CardCriterion, CardCriterionEvidenceKind } from '../../shared/card-acceptance';
import type { CardWatchCheck } from '../../shared/manager-watch';
import { currentProof, type CardProof, type ProofCount } from '../../shared/run-proof';
import { CriteriaProposals } from './CriteriaProposals';
import { pointLabel, watchTime } from './ManagerReport';
import { managerWatchText } from './manager-watch-language';
import { PointProof, ProofHead, ProofList, proofMarks } from './PointProof';
import { pointProofText } from './point-proof-language';
import { useCardText } from './card-phrases-language';
import { useTypedText } from '../typed-text';
import './card-acceptance.css';

/** The saved checks and comments of a card that can prove a point. */
interface Sources { reports: CardQaReport[]; comments: ReviewComment[]; failed: boolean }

interface Props {
  card: Card; agents: AgentPreset[];
  /** As the board knows it, until the points themselves are loaded. */
  count?: number;
  /** What the latest run could show of them, as the board knows it. */
  proofCount?: ProofCount;
  /** Changes when a run of the card starts or ends. */
  run?: string;
  onOpenAgents?: () => void; onOpenEvidence: (kind: CardCriterionEvidenceKind, sourceId: string) => void;
  onChanged?: () => void;
  /** Something was saved, so the board shows another number. */
  onSaved?: () => unknown;
  children?: ReactNode;
}

/** The points that say when a card is done. */
export function CardAcceptancePanel({ card, agents, count = 0, proofCount, run, onOpenAgents, onOpenEvidence, onChanged, onSaved, children }: Props) {
  const t = useCardText(), p = pointProofText.useText();
  const [criteria, setCriteria] = useState<CardCriterion[]>([]);
  const [sources, setSources] = useState<Sources | null>(null);
  const [check, setCheck] = useState<CardWatchCheck | null>(null);
  const [proof, setProof] = useState<CardProof | null>(null);
  const [draft, setDraft] = useState('');
  useTypedText(!!draft.trim());
  const [open, setOpen] = useState(count > 0 || !!proofCount);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  /** Asked each time somebody wants to prove a point, because new checks and comments may have come. */
  async function loadSources() {
    const [reports, comments] = await Promise.allSettled([window.studio.cardQaReports(card.id), window.studio.listReviewComments(card.id)]);
    setSources({ reports: reports.status === 'fulfilled' ? reports.value : [], comments: comments.status === 'fulfilled' ? comments.value : [], failed: reports.status === 'rejected' || comments.status === 'rejected' });
  }

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setCriteria([]); setSources(null); setDraft('');
    window.studio.cardCriteria(card.id).then(found => { if (active) setCriteria(found); }, reason => { if (active) setError(t.message(reason)); }).finally(() => { if (active) setLoading(false); });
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
  useEffect(() => {
    let active = true;
    setProof(null);
    window.studio.cardProof?.(card.id).then(found => { if (active) setProof(found); }, () => undefined);
    return () => { active = false; };
  }, [card.id, run, proofCount?.sessionId, proofCount?.shown, proofCount?.of]);
  // A run that ends while the card is open has something to show.
  useEffect(() => { if (proofCount) setOpen(true); }, [!proofCount]);

  async function apply(action: () => Promise<CardCriterion[]>) {
    if (busy) return;
    setBusy(true); setError('');
    try { setCriteria(await action()); void onSaved?.(); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  const disabled = busy || Boolean(card.archivedAt), known = loading ? count : criteria.length;
  // Only what the run was asked in these words. A point that somebody changed since has not been shown yet.
  const { points, count: matched } = currentProof(proof?.points ?? [], criteria);
  const own = !loading && !criteria.length ? points : [];
  const summary = loading || !proof ? proofCount : !proof.outdated && points.length ? matched : undefined;

  return <details className="card-detail-group card-acceptance" open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary>{summary && (!open || loading || !proof) ? `${t('Fertig, wenn …')} (${p('Fundstellen für {0} von {1}', summary.shown, summary.of)})` : known ? t('Fertig, wenn … ({0})', known) : t('Fertig, wenn …')}</summary>
    <div className="card-detail-group-content">
      {loading ? <p className="section-copy" role="status">{t('Kriterien werden geladen…')}</p> : <>
        {proof && criteria.length && points.length ? <ProofHead proof={proof} count={matched} /> : null}
        {criteria.length ? <ul className="card-acceptance-list">{criteria.map((criterion) => <CriterionRow key={criterion.id} criterion={criterion} check={check} proof={proof} sources={sources} disabled={disabled} archived={Boolean(card.archivedAt)} onApply={apply} onLoadSources={() => void loadSources()} onOpenEvidence={onOpenEvidence} />)}</ul>
          : proof && own.length ? <><p className="section-copy">{p('Das hat sich der Agent vorgenommen:')}</p><ProofHead proof={proof} count={matched} /><ProofList points={own} />
            {card.archivedAt ? null : <button type="button" className="secondary-button small card-acceptance-take" disabled={busy} onClick={() => void apply(async () => {
              let saved: CardCriterion[] = [];
              for (const { text } of own) saved = await window.studio.createCardCriterion({ cardId: card.id, text });
              return saved;
            })}>{p('Als Punkte der Karte übernehmen')}</button>}</>
          : <p className="section-copy">{card.archivedAt ? t('Keine Kriterien.') : t('Woran merkst du, dass die Karte fertig ist? Der Agent bekommt das beim Start mit.')}</p>}
        {!criteria.length && !own.length && !card.archivedAt ? <CriteriaProposals projectId={card.projectId} agents={agents} cardIds={[card.id]} onOpenAgents={onOpenAgents} onTaken={() => void apply(() => window.studio.cardCriteria(card.id))} /> : null}
        {card.archivedAt ? null : <form className="card-acceptance-create" onSubmit={(event) => { event.preventDefault(); if (!draft.trim()) return; void apply(async () => { const saved = await window.studio.createCardCriterion({ cardId: card.id, text: draft }); setDraft(''); return saved; }); }}>
          <input aria-label={t('Neues Kriterium')} value={draft} maxLength={500} disabled={busy} onChange={(event) => setDraft(event.target.value)} placeholder={t('Zum Beispiel: Auf dem Handy gut zu lesen')} />
          <button type="submit" className="secondary-button" disabled={busy || !draft.trim()}>{t('Hinzufügen')}</button>
        </form>}
      </>}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {children}
    </div>
  </details>;
}

const marks = { met: Check, open: CircleAlert, unproven: CircleHelp } as const;

function CriterionRow({ criterion, check, proof, sources, disabled, archived, onApply, onLoadSources, onOpenEvidence }: {
  criterion: CardCriterion; check: CardWatchCheck | null; proof: CardProof | null; sources: Sources | null; disabled: boolean; archived: boolean;
  onApply: (action: () => Promise<CardCriterion[]>) => Promise<void>; onLoadSources: () => void;
  onOpenEvidence: (kind: CardCriterionEvidenceKind, sourceId: string) => void;
}) {
  const t = useCardText();
  const [text, setText] = useState(criterion.text);
  const [sourceKey, setSourceKey] = useState('');
  const [note, setNote] = useState('');
  useTypedText(text.trim() !== criterion.text || !!note.trim());
  useEffect(() => { setText(criterion.text); }, [criterion.text]);
  const watched = managerWatchText.useText(), point = check?.points.find(item => item.criterionId === criterion.id && item.text === criterion.text);
  // Only what the manager proved gets a tick, and only as long as nobody has worked on the card since.
  const watch = point && check && !check.outdated ? point.state : undefined;
  // The words of the agent get their own mark, and the later of both stands in front.
  const shown = proof?.points.find(item => item.criterionId === criterion.id && item.text === criterion.text), agent = shown && !proof!.outdated && !(watch && check!.checkedAt >= proof!.at) ? shown.state : undefined;
  const state = agent ?? watch, Mark = agent ? proofMarks[agent] : watch ? marks[watch] : Circle;
  const page = { passed: t('Seite geprüft, keine Fehler erfasst'), failed: t('Seite geprüft, Fehler gefunden'), error: t('Seitenprüfung nicht beendet') };
  const options = [
    ...(sources?.reports ?? []).map((report) => ({ key: `qa:${report.id}`, label: `${page[report.status as keyof typeof page] ?? report.status} · ${t.date(report.endedAt)} · ${report.requestedUrl}` })),
    ...(sources?.comments ?? []).map((comment) => ({ key: `review:${comment.id}`, label: `${t('Kommentar zu {0}, Zeile {1}', comment.filePath, comment.line)} · ${comment.body.slice(0, 90)}` })),
  ];
  return <li className="card-acceptance-item" data-state={state}><Mark size={15} aria-hidden="true" /><div>
    <strong>{criterion.text}</strong>
    {shown ? <PointProof point={shown} /> : null}
    {check && point ? <div className="manager-check"><p>{watched('Manager, {0}', watchTime(watched, check.checkedAt))}{check.outdated ? <> ({watched('vor der letzten Arbeit')})</> : null}: <strong>{pointLabel(watched, point)}</strong></p>
      {point.quote ? <code>{point.quote}</code> : null}</div> : null}
    {criterion.evidence.length ? <ul className="card-acceptance-evidence">{criterion.evidence.map((link) => <li key={link.id}><p>{link.note}</p>
      <span>{!link.currentForCriterion ? t('Gehört zur früheren Formulierung') : link.sourceStatus === 'review' ? t('Kommentar an einer Änderung') : page[link.sourceStatus as keyof typeof page] ?? t('Beleg nicht mehr gespeichert')}</span>
      <div className="card-acceptance-evidence-actions">{link.sourceAvailable ? <button type="button" className="text-button" title={t.message(link.sourceLabel)} onClick={() => onOpenEvidence(link.kind, link.sourceId)}>{t('Beleg ansehen')}</button> : null}
        {archived ? null : <button type="button" className="text-button" disabled={disabled} onClick={() => void onApply(() => window.studio.unlinkCardCriterionEvidence({ cardId: criterion.cardId, criterionId: criterion.id, evidenceId: link.id }))}>{t('Beleg entfernen')}</button>}</div></li>)}</ul> : null}
    {!archived ? <details className="card-acceptance-edit" onToggle={event => { if (event.currentTarget.open) onLoadSources(); }}><summary title={t('Kriterium bearbeiten')}><Pencil size={14} aria-hidden="true" /><span className="sr-only">{t('Kriterium bearbeiten')}: {criterion.text}</span></summary>
      <form onSubmit={(event) => { event.preventDefault(); if (text.trim() === criterion.text) return; void onApply(() => window.studio.updateCardCriterion({ cardId: criterion.cardId, criterionId: criterion.id, text })); }}><label>{t('Formulierung')}<input value={text} maxLength={500} disabled={disabled} onChange={(event) => setText(event.target.value)} /></label><button type="submit" className="secondary-button small" disabled={disabled || !text.trim() || text.trim() === criterion.text}>{t('Text speichern')}</button></form>
      {options.length ? <form onSubmit={(event) => { event.preventDefault(); if (!sourceKey || !note.trim()) return; const at = sourceKey.indexOf(':'); const kind = sourceKey.slice(0, at) as CardCriterionEvidenceKind; const sourceId = sourceKey.slice(at + 1); void onApply(async () => { const saved = await window.studio.linkCardCriterionEvidence({ cardId: criterion.cardId, criterionId: criterion.id, kind, sourceId, note }); setSourceKey(''); setNote(''); return saved; }); }}>
        <label>{t('Beleg')}<select value={sourceKey} disabled={disabled} onChange={(event) => setSourceKey(event.target.value)}><option value="">{t('Beleg wählen')}</option>{options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
        <label>{t('Was zeigt er?')}<input value={note} maxLength={500} disabled={disabled} onChange={(event) => setNote(event.target.value)} /></label>
        <button type="submit" className="secondary-button small" disabled={disabled || !sourceKey || !note.trim()}>{t('Beleg hinzufügen')}</button>
      </form> : sources && !sources.failed ? <p>{t('Belegen kannst du das mit einer gespeicherten Seitenprüfung oder einem Kommentar an einer Änderung. Beides gibt es hier noch nicht.')}</p> : null}
      {sources?.failed ? <p role="status">{t('Einige Belege konnten nicht geladen werden.')}</p> : null}
      <button type="button" className="text-button card-acceptance-delete" disabled={disabled} onClick={() => { if (window.confirm(t('Kriterium und seine Belege entfernen?'))) void onApply(() => window.studio.deleteCardCriterion({ cardId: criterion.cardId, criterionId: criterion.id })); }}>{t('Kriterium entfernen')}</button>
    </details> : null}
  </div></li>;
}
