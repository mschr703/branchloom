import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, PenTool } from 'lucide-react';
import type { CardDesignCheck as Check, CardRequest } from '../../shared/design-check';
import { useUiLanguage } from '../ui-language';
import { CardTestResult } from './CardTestResult';
import { DesignPagePictures } from './DesignPagePictures';
import { DesignReviewResult, handsOver, ReviewerPick } from './DesignReviewResult';
import { useDesignCheckText } from './design-check-language';
import { pageProblemText, useDesignReviewText } from './design-review-language';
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
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState('');
  const [stopped, setStopped] = useState('');
  const turn = useRef(0);
  const report = useRef(onCheck);
  report.current = onCheck;

  const ask = useCallback(async (request: CardRequest): Promise<boolean> => {
    const own = ++turn.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.designCheck(request);
      if (own !== turn.current || answer.cardId !== request.cardId) return false;
      setCheck(answer); report.current?.(answer);
      return true;
    } catch (reason) {
      if (own !== turn.current) return false;
      setError(reason instanceof Error ? reason.message : String(reason));
      // A refused start says nothing about what was read before.
      if (request.action === 'card') { setCheck(undefined); report.current?.(undefined); }
      return false;
    } finally { if (own === turn.current) setBusy(false); }
  }, []);

  useEffect(() => {
    setCheck(old => old?.cardId === cardId ? old : undefined);
    void ask({ action: 'card', projectId, cardId });
    return () => { turn.current++; };
  }, [ask, projectId, cardId, stamp]);

  /** A free place starts the next step without a click. */
  const due = Boolean(check?.next && check.next !== 'limit');
  const calling = check?.pages === 'running';
  const waiting = due || calling || check?.missing === 'running' || check?.team.some(item => item.state === 'running');
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) void ask({ action: 'card', projectId, cardId }); }, 12_000);
    return () => clearInterval(timer);
  }, [ask, waiting, projectId, cardId]);

  const testing = check?.test?.state === 'running' ? check.test.id : undefined;
  useEffect(() => {
    if (!testing) return;
    let timer = 0;
    // A long test is asked for less often, because every answer reads Git.
    const look = (after: number) => { timer = window.setTimeout(async () => {
      if (!document.hidden) await ask({ action: 'card', projectId, cardId });
      if (timer) look(Math.min(after + 1_000, 12_000));
    }, after); };
    look(3_000);
    return () => { clearTimeout(timer); timer = 0; };
  }, [ask, testing, projectId, cardId]);

  const reviewing = [check?.review, check?.testReview].find(item => item?.state === 'running')?.id;
  useEffect(() => {
    if (!reviewing) return;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking || document.hidden) return;
      asking = true;
      // The short list tells the end. Reading Git every few seconds would be wasteful.
      const marks = await window.studio.designCheck({ action: 'reviews', projectId }).catch(() => undefined);
      asking = false;
      const mark = marks?.find(item => item.cardId === cardId && item.state === 'running');
      if (marks && (!mark || (calling && !mark.pages))) void ask({ action: 'card', projectId, cardId });
    }, 3_000);
    return () => clearInterval(timer);
  }, [ask, reviewing, calling, projectId, cardId]);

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
    {possible && !check?.reviewer && reviewers.length > 1 && <ReviewerPick reviewers={reviewers} value={chosen} busy={busy} onPick={setChosen} />}
    {possible && !review && <p>{r('{0} bekommt nur den Kartentext, die Gestaltungsregeln, die geänderten Designdateien und Bilder der Seite. Geändert wird nichts.', reviewer?.name ?? r('Der Prüfer'))}</p>}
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
