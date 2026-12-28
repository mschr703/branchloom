import { useState } from 'react';
import { LoaderCircle, PenTool } from 'lucide-react';
import type { CardDesignCheck as Check } from '../../shared/design-check';
import { useUiLanguage } from '../ui-language';
import { CardTestResult } from './CardTestResult';
import { DesignPagePictures } from './DesignPagePictures';
import { DesignReviewResult, handsOver, ReviewerPick } from './DesignReviewResult';
import { useDesignCheckText } from './design-check-language';
import { pageProblemText, useDesignReviewText } from './design-review-language';
import { useCardCheck } from './use-card-check';
import './design-check.css';

/** Everything Branchloom finds out about finished work: what the test says, what changed on the surface, and what a reviewer said about it. */
export function CardDesignCheck({ projectId, cardId, stamp, assigned, testerAssigned = false, writable, onPlan, onCheck, onStarted }: {
  projectId: string; cardId: string;
  /** Another value means that the card may have new work. */
  stamp: string;
  /** Whether the reviewer for the design and the one for the function are on the card. */
  assigned: boolean; testerAssigned?: boolean; writable: boolean;
  onPlan: () => void;
  onCheck?: (check: Check | undefined) => void;
  /** A reviewer is on the card from here on. */
  onStarted?: () => void;
}) {
  const t = useDesignCheckText();
  const r = useDesignReviewText();
  const language = useUiLanguage();
  const [chosen, setChosen] = useState('');
  const [stopped, setStopped] = useState('');
  const { check, error, busy, ask, due, calling, reviewing } = useCardCheck({ projectId, cardId, stamp, onCheck });

  if (check?.missing === 'no-run' && !check.team.length) return null;
  // An own one is older then.
  const theirs = check?.team.find(item => item.kind === 'design');
  const { surface, missing, decision, review, reviewers = [] } = check ?? {};
  const reviewer = check?.reviewer ?? reviewers.find(item => item.id === chosen) ?? (reviewers.length === 1 ? reviewers[0] : undefined);
  const offered = !assigned && !review && (decision?.action === 'suggest' || decision?.action === 'review');
  const possible = Boolean(writable && check && !missing && !reviewing && !due && reviewers.length
    && (assigned || review || (surface?.files && !check.declined && decision?.reason !== 'off')));
  const start = async () => {
    if (await ask({ action: 'review', projectId, cardId, language, ...(!check?.reviewer && reviewer && { agentId: reviewer.id }) })) onStarted?.();
  };
  const rest = surface ? surface.files - surface.paths.length : 0;
  const correct = Boolean(writable && check?.correctable.includes('design') && !due && !theirs);
  const stop = (id: string, action: 'stop' | 'stop-test' = 'stop') => { setStopped(id); void ask({ action, projectId, cardId }); };
  const decline = (declined: boolean) => void ask({ action: 'decline', projectId, cardId, declined });
  return <>
  {check && <CardTestResult check={check} assigned={testerAssigned} writable={writable} busy={busy} stopped={stopped} ask={ask} onStop={stop} onStarted={onStarted} />}
  <section className="card-design-check" data-review-kind="design" aria-label={t('Änderung am Design')} aria-busy={busy || undefined}>
    <h3><PenTool size={16} aria-hidden="true" />{t('Änderung am Design')}</h3>
    {error && <p className="inline-error" role="alert">{r.message(error)}</p>}
    {!check && !error && <p role="status">{t('Änderung wird aus Git gelesen …')}</p>}
    {missing === 'running' && <p>{t('Die Änderung wird gelesen, sobald der Agent fertig ist.')}</p>}
    {missing === 'unreadable' && <p>{t('Die Änderung dieser Karte lässt sich nicht aus Git lesen.')}</p>}
    {surface && <p>{surface.size === 'none' ? t('Keine Designdateien geändert.') : [
      t('{0} {0|Designdatei|Designdateien} geändert, {1} {1|Zeile|Zeilen}.', surface.files, surface.lines),
      surface.models > 0 && t('{0} {0|neues 3D-Modell|neue 3D-Modelle}.', surface.models),
      offered && t('Eine Designprüfung lohnt sich.'),
      !assigned && decision?.action === 'image' && t('Für so wenig ist keine eigene Designprüfung nötig.'),
    ].filter(Boolean).join(' ')}</p>}
    {check?.mixed && surface?.size !== 'none' && <p>{t('Im selben Ordner liegt auch Arbeit, die nicht sicher von dieser Karte stammt.')}</p>}
    {check?.earlier && <p>{t('Frühere Läufe dieser Karte sind hier nicht enthalten.')}</p>}
    {check?.declined && <p>{t('Für diese Karte ist keine Designprüfung gewünscht.')}</p>}
    {!!surface?.paths.length && <details><summary>{t('Geänderte Designdateien ansehen')}</summary>
      <ul>{surface.paths.map(path => <li key={path}>{path}</li>)}{rest > 0 && <li>{t('und {0} weitere', rest)}</li>}</ul></details>}
    {check && <DesignPagePictures cardId={cardId} images={check.images} />}
    {check?.pages && !reviewing && (check.pages === 'running' ? <p className="design-review-running" role="status"><LoaderCircle size={16} aria-hidden="true" />{r('Die Seite wird in drei Fenstergrößen aufgerufen …')}</p>
      : <p>{r(pageProblemText[check.pages])}</p>)}
    {theirs ? <DesignReviewResult review={theirs} stopping={false} /> : review && <DesignReviewResult review={review} calling={calling} stopping={stopped === review.id}
      onStop={writable ? () => stop(review.id) : undefined} />}
    {check?.next === 'limit' && <p>{r('Für heute ist die Zahl der Prüfungen erreicht, die von selbst starten.')}</p>}
    {check?.next === 'rework' && handsOver(review) && <p>{r('Das Nachbessern startet von selbst, sobald ein Platz frei ist.')}</p>}
    {check?.next === 'review' && !calling && <p>{r('Die Prüfung startet von selbst, sobald ein Platz frei ist.')}</p>}
    {possible && <ReviewerPick reviewers={reviewers} reviewer={reviewer} saved={check?.reviewer} busy={busy}
      onPick={!check?.reviewer && reviewers.length > 1 ? setChosen : undefined} />}
    {possible && !review && <p>{r('{0} liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Gestaltungsregeln, die geänderten Designdateien und Bilder der Seite. Geändert wird nichts.', reviewer?.name ?? r('Der Prüfer'))}</p>}
    {writable && offered && !reviewers.length && <p>{r('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>}
    {writable && (offered || possible || correct || check?.declined) && <div className="card-design-check-actions">
      {correct && <button type="button" className="primary-button small" disabled={busy} onClick={() => void ask({ action: 'rework', projectId, cardId })}>{r(check!.correctable.includes('test') ? 'Alle Punkte nachbessern lassen' : 'Nachbessern lassen')}</button>}
      {possible && <button type="button" className="secondary-button small" disabled={busy || !reviewer} onClick={() => void start()}>{review ? r('Erneut prüfen') : r('Jetzt prüfen')}</button>}
      {offered && !reviewers.length && <button type="button" className="secondary-button small" disabled={busy} onClick={onPlan}>{t('Design vormerken')}</button>}
      {(offered || check?.declined) && <button type="button" className="text-button" disabled={busy} onClick={() => decline(!check!.declined)}>
        {check!.declined ? t('Wieder vorschlagen') : t('Hier nicht nötig')}</button>}
    </div>}
  </section></>;
}
