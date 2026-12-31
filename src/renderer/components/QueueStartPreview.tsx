import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { QueueStartReview } from '../../shared/queue-start-review';
import { languageLocale, type LanguagePreference } from '../language';
import { useDeviceRuns } from '../useDeviceRuns';
import { workflowLabels } from './workflow-language';
import { cardAgentCopy } from './card-agent-language';
import { cardWorkspaceCopy } from './card-workspace-language';
import { KeepAwakeChoice } from './KeepAwakeChoice';
import { queueCardsText } from './queue-cards-language';
import { QueueWaitingCards, QueueWidthNote } from './QueueCards';
import { queueStartText, type QueueStartText } from './queue-start-phrases-language';
import { runRightsText } from './agent-run-rights-language';
import type { Mutate } from './shared';
import './queue-start-preview.css';

function routeApprovalSummary(s: QueueStartText, review: QueueStartReview): string {
  if (review.autoApproveRouteSteps) return s('Agentenschritte dieser Queue-Route vorab freigegeben');
  const { agentStepsWithoutApproval: without, agentStepsWithApproval: withApproval } = review.route;
  if (without && withApproval) return s('{0} {0|Agentenschritt|Agentenschritte} ohne Einzelklick, {1} {1|Agentenschritt|Agentenschritte} mit Freigabe', without, withApproval);
  if (without) return s('{0} {0|Agentenschritt|Agentenschritte} ohne Einzelklick konfiguriert', without);
  return withApproval ? s('Einzelne Agentenfreigaben bleiben nötig') : s('Keine Agentenschritte in dieser Route');
}

/** A step starts with the name of its column. Only what branchloom puts behind it is translated, even if a column has the same name. */
const stepLine = (s: QueueStartText, step: string) => step.split(' · ').map((part, index) => {
  if (index === 0) return part === 'Entfernte Spalte' ? s(part) : part;
  return part === 'manuell' || part === 'Entfernter Agent' || part === 'Freigabe' || part === 'unabhängiger Review' ? s(part) : part;
}).join(' · ');

interface Props {
  projectId: string; templateId: string; hours: number; endAt?: string; language?: LanguagePreference; mutate: Mutate; onClose: () => void;
}

export function QueueStartPreview(props: Props) {
  const { projectId, templateId, hours, endAt } = props;
  return <QueueStartDialog key={JSON.stringify([projectId, templateId, hours, endAt])} {...props} />;
}

function QueueStartDialog({ projectId, templateId, hours, endAt, language = 'de', mutate, onClose }: Props) {
  const t = workflowLabels(language);
  const s = queueStartText.speak(language);
  const c = queueCardsText.speak(language);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const startingRef = useRef(false);
  const live = useRef(true);
  const [requestStop, setRequestStop] = useState(false);
  const [review, setReview] = useState<QueueStartReview | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [retry, setRetry] = useState(0);
  const several = (review?.width.cards ?? 1) > 1;
  const device = useDeviceRuns();
  const ready = review && Boolean(review.requestStopAtDeadline) === requestStop;

  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  async function loadReview() {
    const value = await window.studio.queueStartPreview({
      projectId, templateWorkflowId: templateId, durationHours: hours as 0 | 1 | 4 | 8, endAt,
      ...(requestStop && { requestStopAtDeadline: true }),
    });
    if (value.project.id !== projectId || value.route.id !== templateId || value.durationHours !== hours ||
      value.endAt !== (endAt ?? null) || Boolean(value.requestStopAtDeadline) !== requestStop ||
      (requestStop && !value.canRequestStopAtDeadline)) throw Error(t('deadlineChanged'));
    return value;
  }

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !startingRef.current) onClose();
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const controls = [...dialogRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const first = controls[0]; const last = controls.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); previousFocus?.focus(); };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setError('');
    void loadReview().then(
      (value) => { if (active) setReview(value); },
      (reason: unknown) => { if (active) { setReview(null); setError(reason instanceof Error ? reason.message : String(reason)); } },
    );
    return () => { active = false; };
  }, [projectId, templateId, hours, endAt, requestStop, retry]);

  async function start() {
    if (!ready || !review || startingRef.current) return;
    startingRef.current = true;
    setStarting(true); setError('');
    try {
      const current = await loadReview();
      if (!live.current) return;
      // What only went on by itself meanwhile, like a card that is already on its way, is in neither of them.
      if (current.token !== review.token) {
        setReview(current);
        setError('Projekt, Route oder Einstellungen haben sich geändert. Prüfe die aktualisierte Vorschau und klicke erneut.');
        return;
      }
      if (current.queueState === 'running') throw new Error('Die Queue läuft bereits. Lade den aktuellen Projektstand.');
      const saved = await mutate(() => window.studio.setProjectQueue({ projectId, state: 'running', templateWorkflowId: templateId,
        durationHours: current.durationHours, endAt: current.endAt ?? undefined, reviewToken: current.token,
        ...(requestStop && { requestStopAtDeadline: true }) }));
      if (!live.current) return;
      if (saved) onClose();
      else setError('Der Start wurde nicht bestätigt. Prüfe die Fehlermeldung und versuche es erneut.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { startingRef.current = false; setStarting(false); }
  }

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !starting) onClose(); }}>
    <section className="dialog queue-start-review" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="queue-start-title">
      <header className="queue-start-heading"><div><h2 id="queue-start-title" ref={headingRef} tabIndex={-1}>{s('Projektlauf prüfen')}</h2><p>{s('Erst mit „Starten“ beginnt ein Agent.')}</p></div><button className="icon-button" type="button" onClick={onClose} disabled={starting} aria-label={s('Schließen')}><X size={18} aria-hidden /></button></header>
      {review ? <>
        {review.begun.length ? <div className="queue-start-scope" data-queue="begun"><strong>{c('Schon begonnen')}</strong>
          <ul>{review.begun.map(card => <li key={card.id}>{card.title} · {c(card.setAside ? 'wird zur Seite gelegt' : 'geht weiter')}</li>)}</ul>
          {review.begun.some(card => card.setAside) ? <p>{c('Einen unterbrochenen Lauf wiederholt der Start nicht. Solche Karten setzt du selbst fort.')}</p> : null}
        </div> : null}
        <div className="queue-start-scope"><strong>{s('Nächste freie Karten')}</strong>{review.candidates.length
          ? <ol>{review.candidates.slice(0, 5).map((card) => <li key={card.id}>{card.title}{card.fixedAgent && <small> · {cardAgentCopy(language)(card.unreleased ? 'unreleasedShort' : 'fixedShort')}: {stepLine(s, ` · ${card.fixedAgent}`).slice(3)}</small>}{card.ownFolder && <small> · {cardWorkspaceCopy(language)('own')}</small>}{card.alone && <small> · {c('arbeitet allein im Projektordner')}</small>}</li>)}</ol>
          : <p>{s('Keine freie Karte vorhanden. Die Queue wartet nach dem Start auf neue To-Do-Karten.')}</p>}
          {review.candidates.length > 5 ? <small>{s('Weitere freie Karten können innerhalb des freigegebenen Zeitraums folgen.')}</small> : null}
        </div>
        <QueueWaitingCards waiting={review.waiting} language={language} />
        <dl className="queue-start-facts">
          <div><dt>{s('Route')}</dt><dd><strong>{review.route.name}</strong><small>{review.route.steps.map(step => stepLine(s, step)).join(' → ') || s('Keine Schritte konfiguriert')}</small></dd></div>
          <div><dt>{c('Karten gleichzeitig')}</dt><dd><QueueWidthNote width={review.width} deviceLimit={review.deviceLimit} language={language} /></dd></div>
          <div><dt>{t('timeWindow')}</dt><dd>
            {review.endAt ? t('untilTime', new Date(review.endAt).toLocaleString(languageLocale(language)))
              : review.durationHours ? t('fromConfirmation', t(review.durationHours === 1 ? 'hour' : review.durationHours === 4 ? 'fourHours' : 'eightHours'))
              : t('unlimited')}
            {review.canRequestStopAtDeadline && <label className="queue-deadline-stop">
              <input type="checkbox" checked={requestStop} disabled={starting} aria-describedby="queue-stop-rule"
                onChange={event => setRequestStop(event.currentTarget.checked)} />
              {t('deadlineStop')}
            </label>}
            {(review.endAt || review.durationHours > 0) && <small id="queue-stop-rule">
              {t(requestStop ? 'deadlineStopHint' : 'afterDeadline')}
            </small>}
          </dd></div>
          {device.overview ? <KeepAwakeChoice language={language} overview={device.overview} disabled={starting} onSaved={device.accept} /> : null}
          <div><dt>{s('Agentenrechte')}</dt><dd>{review.route.usesCodex ? review.codexMode === 'full' ? s('Codex: Voller CLI-Zugriff') : s('Codex: Projektmodus') : review.route.otherRights.length ? null : s('Kein Codex-Schritt in dieser Route')}{review.route.usesCodex && review.codexMode === 'full' && <small>{s('Der Codex-Prozess kann mit deinen Benutzerrechten auch außerhalb des Projektordners handeln.')}</small>}
            {review.route.otherRights.map(({ name, rights }, index) => <small key={index}>{name}: {runRightsText(language, rights)}</small>)}</dd></div>
        </dl>
        <details className="queue-start-more" open={review.autoTest || review.autoQa || review.autoIntegrateUnreviewed || review.autoApproveRouteSteps || review.integrationMode === 'automatic' || undefined}>
          <summary>{s('Alle Regeln')}</summary>
          <dl className="queue-start-facts">
          <div><dt>{s('Projekt')}</dt><dd><strong>{review.project.name}</strong><small title={review.project.path}>{review.project.path}</small></dd></div>
          <div><dt>{s('Schrittfreigaben')}</dt><dd>{routeApprovalSummary(s, review)}<small>{several ? s('Manuelle Schritte, Wireframe-Freigaben, Fehler und Rückfragen halten nur die betroffene Karte an.') : s('Manuelle Schritte, Wireframe-Freigaben, Fehler und Rückfragen halten weiter an.')}</small></dd></div>
          <div><dt>{s('Folgeaktionen')}</dt><dd>{review.autoIntegrateUnreviewed ? s('Lokaler Fast-Forward nach unabhängigem Agentenreview und Queue-Test, ohne menschliche Einzelfreigabe') : review.integrationMode === 'automatic' ? s('Integration nur mit vorhandenen Review- und Testbelegen') : s('Integration bleibt manuell')}<small>{review.autoIntegrateUnreviewed ? s('Der letzte Routenschritt zeigt oben den separaten Codex-Reviewer. Er läuft schreibgeschützt; sein Urteil und aktuelle Git-/Testbelege gelten nur für diesen Queue-Start. Branchloom pusht nicht.') : s('Branchloom pusht keine Commits.')}</small></dd></div>
          <div><dt>{s('Test nach Karte')}</dt><dd>{review.autoTest ? several ? s('Freigegebenes npm-Skript nach jeder fertigen Karte') : s('Freigegebenes npm-Skript vor der nächsten Karte') : s('Kein automatischer npm-Test')}<small>{review.autoTest ? several ? s('Ohne sauberen Karten-Commit oder bei einem Testfehler wird die Karte zur Seite gelegt.') : s('Fehlender sauberer Karten-Commit oder Testfehler hält die Queue an.') : s('Tests können weiter einzeln im Kartendrawer gestartet werden.')}</small></dd></div>
          <div><dt>{s('Browser-QA nach Test')}</dt><dd>{review.autoQa ? s('Freigegebenes Karten-Vorschauprofil · lokale Startseite · Desktop') : s('Kein automatischer Seitenaufruf')}<small>{review.autoQa ? several ? s('Der lokale Dev-Server läuft mit deinen Benutzerrechten; die Seite führt JavaScript aus. Bei Fehlern wird die Karte zur Seite gelegt.') : s('Der lokale Dev-Server läuft mit deinen Benutzerrechten; die Seite führt JavaScript aus. Fehler halten die Queue an.') : s('Browser-QA kann weiter einzeln gestartet werden.')}</small></dd></div>
          </dl>
          <p className="queue-start-policy">{several ? s('Eine Karte, die nicht weiterkommt, wird mit Grund zur Seite gelegt. Die anderen laufen weiter.') : review.continueBlocked ? s('Blockierte Karten dürfen für unabhängige Aufgaben zurückgestellt werden.') : s('Bei einer blockierten Karte hält die Queue an.')} {review.autoResumeIdle ? s('Eine ruhende Queue darf nach einem beobachteten Netzwechsel weiterlaufen.') : s('Nach einem Netzverlust bleibt die Queue angehalten.')} {review.autoResumeAfterRestart ? s('Eine ruhende Queue darf nach App-Neustart innerhalb ihrer Endzeit weiterlaufen.') : s('Nach App-Neustart bleibt die Queue angehalten.')} {review.autoQa ? s('Nach npm-Test darf die freigegebene Kartenvorschau für lokale Browser-QA starten; die Seite führt JavaScript aus.') : s('Es startet keine automatische Browser-QA.')}</p>
        </details>
        {review.queueState === 'paused' && review.pauseReason ? <p className="queue-start-policy" role="status">{s('Vorheriger Halt: {0}', s.message(review.pauseReason))}</p> : null}
      </> : !error ? <p role="status">{s('Aktuellen Projektstand laden …')}</p> : null}
      <footer className="dialog-actions">
        {error ? <div className="queue-start-error"><p className="inline-error" role="alert">{s.message(error)}</p>{!review ? <button type="button" className="secondary-button small" onClick={() => { setRequestStop(false); setRetry(value => value + 1); }}>{s('Erneut laden')}</button> : null}</div> : null}
        <button type="button" className="secondary-button" disabled={starting} onClick={onClose}>{s('Zurück')}</button>
        <button type="button" className="primary-button" disabled={!ready || starting} onClick={() => void start()}>{starting || (review && !ready) ? s('Prüfe…') : s('Starten')}</button>
      </footer>
    </section>
  </div>;
}
