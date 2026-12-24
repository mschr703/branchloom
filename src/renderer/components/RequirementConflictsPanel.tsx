import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { languageLocale } from '../language';
import { useEffect, useRef, useState } from 'react';
import type { Card } from '../../shared/types';
import type { CardCriterion } from '../../shared/card-acceptance';
import type { RequirementConflictBoard, RequirementConflictSuggestion, RequirementStance } from '../../shared/requirement-conflicts';
import { failureText } from '../failure-text';
import { useTaskToolText, type TaskToolPhrase } from './task-tool-phrases-language';
import { useDecisionPart } from './DecisionParts';
import './requirement-conflicts.css';

interface Props { projectId: string; cards: Card[]; onOpenCard: (cardId: string) => void }
type DecisionDraft = { pairKey: string; choice: string; reason: string };

export function RequirementSuggestionList({ suggestions, limited, busy, onSelect, onOpenCard }: {
  suggestions: RequirementConflictSuggestion[]; limited: boolean; busy: boolean;
  onSelect: (item: RequirementConflictSuggestion) => void; onOpenCard: (cardId: string) => void;
}) {
  const t = decisionCopy[useUiLanguage()];
  const p = useTaskToolText();
  return <div className="requirement-conflicts__suggestions" aria-label={t.suggestions}>
    <h4>{t.matches} · {suggestions.length}</h4>
    {suggestions.length ? <p>{t.rulesHint}</p> : <p>{t.noMatches}</p>}
    {suggestions.map((item) => <article key={`${item.criterionId}:${item.source.id}`}>
      <div className="requirement-conflicts__meta"><span>{item.source.component} · {item.source.property}</span><span>{p('Vermuteter Bereich: {0}', item.source.scope)}</span></div>
      <div className="requirement-conflicts__pair"><div><button type="button" className="requirement-conflicts__card-link" onClick={() => onOpenCard(item.cardId)}>{item.cardTitle}</button><p>{p('„{0}“', item.statement)}</p><small>{p('Neues Kriterium')} · {p('Kartenstand {0}', item.cardRevision)} · {p('{0} (Wortlaut)', item.proposedStance === 'required' ? p('muss') : p('darf nicht'))}</small></div>
        <div><button type="button" className="requirement-conflicts__card-link" onClick={() => onOpenCard(item.source.cardId)}>{item.source.cardTitle}</button><p>{p('„{0}“', item.source.statement)}</p><small>{p('Markierte Quelle')} · {p('Kartenstand {0}', item.source.cardRevision)} · {item.source.stance === 'required' ? p('muss') : p('darf nicht')}</small></div></div>
      <p>{p('Grund: Gleicher Satz nach Entfernen genau einer gegensätzlichen Muss-Formulierung. Unsicher: Die beiden Sätze können unterschiedliche Situationen meinen; der vorhandene Schlüssel ist keine Textanalyse.')}</p>
      <button type="button" className="decision-subaction" disabled={busy} onClick={() => onSelect(item)}>{p('Regelmarkierung prüfen')}</button>
    </article>)}
    {limited ? <small>{p('Die Suche war begrenzt. Weitere Kriterien oder Hinweise können fehlen.')}</small> : null}
  </div>;
}

export function RequirementConflictsPanel({ projectId, cards, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const p = useTaskToolText();
  const locale = languageLocale(language);
  const activeCards = cards.filter((card) => !card.archivedAt);
  const [board, setBoard] = useState<RequirementConflictBoard | null>(null);
  const [cardId, setCardId] = useState(activeCards[0]?.id ?? '');
  const [criteria, setCriteria] = useState<CardCriterion[]>([]);
  const [criterionId, setCriterionId] = useState('');
  const [component, setComponent] = useState('');
  const [scope, setScope] = useState('');
  const [property, setProperty] = useState('');
  const [stance, setStance] = useState<RequirementStance>('required');
  const [decision, setDecision] = useState<DecisionDraft | null>(null);
  const [selectedSuggestion, setSelectedSuggestion] = useState<RequirementConflictSuggestion | null>(null);
  const setupRef = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<TaskToolPhrase | null>(null);
  useEffect(() => {
    let live = true; setBoard(null); setError(''); setDecision(null); setSelectedSuggestion(null); setCardId(activeCards[0]?.id ?? '');
    void window.studio.requirementConflictBoard(projectId).then((value) => { if (live) setBoard(value); }).catch((reason: unknown) => { if (live) setError(failureText(reason)); });
    return () => { live = false; };
  }, [projectId]);
  useEffect(() => {
    if (!cardId) { setCriteria([]); setCriterionId(''); return; }
    let live = true;
    void window.studio.cardCriteria(cardId).then((value) => { if (live) { setCriteria(value); setCriterionId((previous) => value.some((item) => item.id === previous) ? previous : value[0]?.id ?? ''); } })
      .catch((reason: unknown) => { if (live) { setCriteria([]); setCriterionId(''); setError(failureText(reason)); } });
    return () => { live = false; };
  }, [cardId, projectId]);
  async function reloadHints() {
    setBusy(true); setError('');
    try { setBoard(await window.studio.requirementConflictBoard(projectId)); if (cardId) setCriteria(await window.studio.cardCriteria(cardId)); setSelectedSuggestion(null); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }
  function inspectSuggestion(item: RequirementConflictSuggestion) {
    setCardId(item.cardId); setCriterionId(item.criterionId); setComponent(item.source.component); setScope(item.source.scope);
    setProperty(item.source.property); setStance(item.proposedStance); setSelectedSuggestion(item); setError('');
    if (setupRef.current) setupRef.current.open = true;
  }
  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!board || !cardId || !criterionId) return;
    setBusy(true); setError(''); setNotice(null);
    try {
      setBoard(await window.studio.addRequirementClaim({ projectId, cardId, criterionId, component, scope, property, stance,
        expectedCardRevision: selectedSuggestion?.cardRevision ?? board.cardRevisions[cardId] ?? -1,
        expectedCriterionText: criteria.find((item) => item.id === criterionId)?.text,
        suggestionEvidence: selectedSuggestion ? { sourceClaimId: selectedSuggestion.source.id,
          sourceStatement: selectedSuggestion.source.statement, sourceCardRevision: selectedSuggestion.source.cardRevision } : undefined }));
      setSelectedSuggestion(null);
      setNotice('Regelmarkierung gespeichert. Originalkriterium unverändert.');
    } catch (reason) { setError(failureText(reason)); setBoard(await window.studio.requirementConflictBoard(projectId)); }
    finally { setBusy(false); }
  }
  async function refresh(claimId: string, sourceCardId: string) {
    if (!board) return; setBusy(true); setError(''); setNotice(null);
    try { setBoard(await window.studio.refreshRequirementClaim({ projectId, claimId, expectedCardRevision: board.cardRevisions[sourceCardId] ?? -1 })); setNotice('Quellstand erneut übernommen. Frühere Entscheidungen bleiben im Verlauf.'); }
    catch (reason) { setError(failureText(reason)); setBoard(await window.studio.requirementConflictBoard(projectId)); }
    finally { setBusy(false); }
  }
  async function remove(claimId: string) {
    setBusy(true); setError(''); setNotice(null);
    try { setBoard(await window.studio.removeRequirementClaim({ projectId, claimId })); setNotice('Regelmarkierung entfernt. Vorherige Entscheidungen bleiben im Verlauf.'); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }
  async function resolve(event: React.FormEvent<HTMLFormElement>, pairKey: string, fingerprint: string) {
    event.preventDefault(); if (!decision || decision.pairKey !== pairKey) return;
    setBusy(true); setError(''); setNotice(null);
    try {
      setBoard(await window.studio.resolveRequirementConflict({ projectId, pairKey, fingerprint, status: decision.choice === 'dismissed' ? 'dismissed' : 'chosen',
        winnerClaimId: decision.choice === 'dismissed' ? null : decision.choice, reason: decision.reason }));
      setDecision(null); setNotice('Entscheidung an beiden Kartenständen gespeichert.');
    } catch (reason) { setError(failureText(reason)); setBoard(await window.studio.requirementConflictBoard(projectId)); }
    finally { setBusy(false); }
  }
  const quiet = board && !error && !board.limited && !board.suggestionsLimited && !board.conflicts.length && !board.suggestions.length;
  const spokenFor = useDecisionPart(quiet ? 'quiet' : board || error ? 'open' : 'loading');
  const reload = (board || error) && <button type="button" className="text-button" disabled={busy} onClick={() => void reloadHints()}>{t.refreshSuggestions}</button>;
  return <section data-glide className="requirement-conflicts" aria-label={t.conflicts} data-empty={quiet || undefined} data-spoken-for={spokenFor || undefined}>
    {!spokenFor && <div className="requirement-conflicts__intro"><h3>{t.conflicts}</h3><p>{quiet ? t.noConflicts : t.conflictHint}</p></div>}
    {board && !quiet && <RequirementSuggestionList suggestions={board.suggestions} limited={board.suggestionsLimited} busy={busy} onSelect={inspectSuggestion} onOpenCard={onOpenCard} />}
    {!spokenFor && reload}
    <details ref={setupRef} className="requirement-conflicts__setup"><summary>{t.addRule}</summary><form onSubmit={(event) => void add(event)}>
      {quiet && <p className="requirement-conflicts__prefill">{t.conflictHint}</p>}
      <label>{t.card}<select value={cardId} onChange={(event) => { setCardId(event.target.value); setSelectedSuggestion(null); }}>{activeCards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
      <label>{t.sourceStatement}<select value={criterionId} onChange={(event) => { setCriterionId(event.target.value); setSelectedSuggestion(null); }}>{criteria.map((item) => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>
      {selectedSuggestion ? <p className="requirement-conflicts__prefill">{p('Aus Wortlaut-Hinweis vorbelegt. Prüfe den vermuteten Bereich und beide Originalaussagen oben. Erst „Regel markieren“ speichert diese Klassifikation.')}</p> : null}
      {!criteria.length ? <p>{t.criterion}</p> : null}
      <div className="requirement-conflicts__keys"><label>{t.component}<input required maxLength={80} value={component} onChange={(event) => { setComponent(event.target.value); setSelectedSuggestion(null); }} placeholder={t.navigation} /></label><label>{t.ruleScope}<input required maxLength={120} value={scope} onChange={(event) => { setScope(event.target.value); setSelectedSuggestion(null); }} placeholder={t.mobile} /></label><label>{t.property}<input required maxLength={80} value={property} onChange={(event) => { setProperty(event.target.value); setSelectedSuggestion(null); }} placeholder={t.visibility} /></label><label>{t.stance}<select value={stance} onChange={(event) => { setStance(event.target.value as RequirementStance); setSelectedSuggestion(null); }}><option value="required">{t.required}</option><option value="forbidden">{t.forbidden}</option></select></label></div>
      <div className="requirement-conflicts__actions"><button type="submit" className="secondary-button" disabled={busy || !criterionId || !criteria.some((item) => item.id === criterionId) || !board}>{t.mark}</button>{spokenFor && reload}</div>
    </form></details>
    {error ? <p className="inline-error" role="alert">{p.message(error)}</p> : null}{notice ? <p className="inline-note" role="status">{p(notice)}</p> : null}
    {board ? <>{!quiet && <div className="requirement-conflicts__list"><h4>{t.hints}</h4>
      {board.conflicts.length ? board.conflicts.map((item) => <article key={item.pairKey} className="requirement-conflicts__item">
        <div className="requirement-conflicts__meta"><span>{item.component} · {item.property}</span><span>{item.scope}</span><span>{item.decision?.current ? item.decision.status === 'chosen' ? p('Entschieden') : p('Begründet verworfen') : item.current ? p('Offen') : p('Quellenstand veraltet')}</span></div>
        <div className="requirement-conflicts__pair">{[item.left, item.right].map((claim) => <div key={claim.id}><button type="button" className="requirement-conflicts__card-link" onClick={() => onOpenCard(claim.cardId)}>{claim.cardTitle}</button><p>{p('„{0}“', claim.statement)}</p><small>{claim.stance === 'required' ? t.required : t.forbidden} · {p('Kartenstand {0}', claim.cardRevision)}{claim.current ? '' : ` · ${p('verändert')}`}</small></div>)}</div>
        <p className="requirement-conflicts__why">{p('Vermuteter Widerspruch: dasselbe Bauteil, derselbe Geltungsbereich und dasselbe Merkmal erhalten gegensätzliche Vorgaben.')}</p>
        {item.decision?.current ? <p className="requirement-conflicts__resolution">{item.decision.status === 'chosen' ? p('Es gilt die Regel aus {0}.', item.left.id === item.decision.winnerClaimId ? item.left.cardTitle : item.right.cardTitle) : p('Hinweis verworfen: unterschiedliche Situationen.')} {item.decision.reason}</p> : null}
        {!item.decision && item.current ? decision?.pairKey === item.pairKey ? <form className="requirement-conflicts__resolve" onSubmit={(event) => void resolve(event, item.pairKey, item.fingerprint)}><label>{p('Entscheidung')}<select value={decision.choice} onChange={(event) => setDecision({ ...decision, choice: event.target.value })}><option value={item.left.id}>{p('{0} gilt', item.left.cardTitle)}</option><option value={item.right.id}>{p('{0} gilt', item.right.cardTitle)}</option><option value="dismissed">{p('Unterschiedliche Situationen')}</option></select></label><label>{p('Begründung')}<input required maxLength={500} value={decision.reason} onChange={(event) => setDecision({ ...decision, reason: event.target.value })} /></label><button type="submit" disabled={busy || !decision.reason.trim()}>{p('Entscheidung speichern')}</button><button type="button" onClick={() => setDecision(null)}>{p('Abbrechen')}</button></form>
          : <button type="button" className="decision-subaction" onClick={() => setDecision({ pairKey: item.pairKey, choice: item.left.id, reason: '' })}>{p('Hinweis entscheiden')}</button> : null}
      </article>) : <p className="requirement-conflicts__empty">{t.noConflicts}</p>}</div>}
      {board.claims.length > 0 && <details className="requirement-conflicts__rules"><summary>{t.rules} · {board.claims.length}</summary>{board.claims.map((claim) => <div key={claim.id}><span>{claim.cardTitle}: {claim.statement}</span><small>{claim.component} · {claim.scope} · {claim.property} · {claim.stance === 'required' ? p('muss') : p('darf nicht')}{claim.current ? '' : ` · ${p('veraltet')}`}</small>{!claim.current ? <button type="button" disabled={busy} onClick={() => void refresh(claim.id, claim.cardId)}>{p('Quellstand übernehmen')}</button> : null}<button type="button" disabled={busy} onClick={() => void remove(claim.id)}>{p('Markierung entfernen')}</button></div>)}</details>}
      {board.decisionHistory.length > 0 && <details className="requirement-conflicts__history"><summary>{t.decisionsHistory} · {board.decisionHistory.length}</summary>{board.decisionHistory.map((entry) => <div key={entry.id}><time dateTime={entry.decidedAt}>{new Date(entry.decidedAt).toLocaleString(locale)}</time><p>{p('„{0}“', entry.leftStatement)} / {p('„{0}“', entry.rightStatement)}</p><small>{p('Kartenstände {0} und {1}', entry.leftCardRevision, entry.rightCardRevision)} · {entry.current ? p('aktuell') : p('historisch')}</small><p>{p('{0}: {1}', entry.status === 'chosen' ? p('Gewählte Regel: „{0}“', entry.winnerStatement ?? '') : p('Hinweis verworfen'), entry.reason)}</p><button type="button" onClick={() => onOpenCard(entry.leftCardId)}>{p('Erste Karte')}</button><button type="button" onClick={() => onOpenCard(entry.rightCardId)}>{p('Zweite Karte')}</button></div>)}</details>}
      {board.limited ? <p className="requirement-conflicts__limit">{p('Nur die ersten 200 Regeln, 100 Hinweise und 500 Entscheidungen werden hier geprüft bzw. angezeigt.')}</p> : null}
    </> : !error && !spokenFor && <p role="status">{t.loadingRules}</p>}
  </section>;
}
