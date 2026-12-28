import { useCallback, useEffect, useRef, useState } from 'react';
import { FlaskConical, PenTool } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import type { ReviewKind } from '../../shared/design-review';
import { MISSING_TEAM_WORK, type TeamCardCheck as Check, type TeamCheckRequest } from '../../shared/team-card-check';
import { isUnanswered } from '../failure-text';
import { useUiLanguage } from '../ui-language';
import { useCardTestText } from './card-test-language';
import { DesignReviewResult, handsOver, ReviewerPick } from './DesignReviewResult';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';
import { TeamReviewSettings } from './TeamReviewSettings';
import './design-check.css';

export type TeamReviewScope = Required<RoleScope>;
type Step = TeamCheckRequest extends infer Request ? Request extends TeamCheckRequest ? Omit<Request, 'projectId' | 'team' | 'cardId'> : never : never;

/** What reviewers said about the work on a shared card. A new review starts where that work was done, because only that device has the folder. */
export function TeamCardCheck({ scope: { projectId, team: { workspaceId, expectedMemberId } }, cardId, revision, stamp, writable, onChange }: {
  scope: TeamReviewScope; cardId: string;
  /** Of the card as it is shown. */
  revision: number;
  /** Another value means that the card may have new work. */
  stamp: string;
  writable: boolean;
  /** A review has begun or ended here. */
  onChange?: () => void;
}) {
  const t = useDesignReviewText(), d = useDesignCheckText(), c = useCardTestText();
  const language = useUiLanguage();
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Partial<Record<ReviewKind, string>>>({});
  const [stopped, setStopped] = useState('');
  const [settings, setSettings] = useState(false);
  const turn = useRef(0), states = useRef(''), changed = useRef(onChange);
  changed.current = onChange;

  const ask = useCallback(async (step: Step) => {
    const own = ++turn.current;
    setBusy(true);
    // While it only looks again, the last answer stands until the next one is there.
    if (step.action !== 'card') setError('');
    try {
      const answer = await window.studio.teamCardCheck({ projectId, team: { workspaceId, expectedMemberId }, cardId, ...step });
      if (own !== turn.current || answer.cardId !== cardId) return;
      const now = answer.reviews.map(({ id, state }) => id + state).join(), before = states.current;
      setCheck(answer); setError(''); states.current = now;
      if (step.action !== 'card' || (before && before !== now)) changed.current?.();
    } catch (reason) {
      if (own !== turn.current) return;
      const said = reason instanceof Error ? reason.message : String(reason);
      setError(said);
      // Neither a refused start nor a team server that does not answer says anything about what was read before.
      if (step.action === 'card' && !isUnanswered(said)) setCheck(undefined);
    } finally { if (own === turn.current) setBusy(false); }
  }, [projectId, workspaceId, expectedMemberId, cardId]);

  useEffect(() => { setChosen({}); }, [ask]);
  const testUnavailable = !!check?.ownTestReviewer && !check.testReviewer;
  useEffect(() => { setChosen(old => ({ ...old, test: undefined })); }, [testUnavailable]);

  useEffect(() => {
    setCheck(old => old?.cardId === cardId ? old : undefined); setError('');
    void ask({ action: 'card' });
    return () => { turn.current++; };
  }, [ask, cardId, stamp]);

  const running = check?.reviews.find(review => review.state === 'running');
  const due = check?.next && check.next !== 'limit' ? check.next : null;
  // The team gets a result later when it could not be sent at once.
  const unsettled = isUnanswered(error) || check?.reviews.some(review => review.memberName === null && review.unsent);
  const every = due || unsettled || running?.memberName === null ? 5_000 : running || check?.missing === 'running' ? 12_000 : null;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(() => { if (!document.hidden) void ask({ action: 'card' }); }, every);
    return () => clearInterval(timer);
  }, [ask, every]);

  if (check?.missing === 'no-run' && !check.reviews.length && !error) return null;
  const { surface, code, missing, reviews = [], reviewers = [], correctable = [] } = check ?? {};
  const rest = surface ? surface.files - surface.paths.length : 0;

  const correcting = reviews.find(item => item.rework === 'running' && item.memberName === null);
  // Nobody started this agent on the card, so nobody can stop it there either.
  const stopAgent = async () => {
    setStopped(correcting!.id);
    try { await window.studio.stopTeamMemberAgent({ workspaceId, projectId, cardId }); }
    catch (reason) { setStopped(''); setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const testShown = reviews.some(item => item.kind === 'test') || Boolean(code?.files);
  // One run corrects everything. It is offered at the design as soon as that has points as well.
  const place = correctable.includes('design') || (due === 'rework' && handsOver(reviews.find(item => item.kind === 'design'))) ? 'design' : 'test';

  const section = (kind: ReviewKind) => {
    const review = reviews.find(item => item.kind === kind), set = kind === 'design' ? check?.reviewer : check?.testReviewer;
    const unavailable = kind === 'test' && testUnavailable;
    const reviewer = reviewers.find(item => item.id === (chosen[kind] ?? set?.id)) ?? (!unavailable && reviewers.length === 1 ? reviewers[0] : undefined);
    // Neither is known when this device cannot look at the work.
    const wanted = writable && !running && !due && Boolean(kind === 'design' ? surface?.files : code?.files);
    const Icon = kind === 'design' ? PenTool : FlaskConical, title = kind === 'design' ? d('Änderung am Design') : c('Testprüfung');
    if (kind === 'test' && !testShown) return null;
    const waits = kind === 'design' ? due === 'review' || (due === 'test-review' && !testShown) : due === 'test-review';
    const correct = writable && !due && place === kind && correctable.length > 0;
    const start = () => void ask({ action: 'review', kind, revision, language, ...(reviewer && reviewer.id !== set?.id && { agentId: reviewer.id }) });
    return <section className="card-design-check" data-review-kind={kind === 'design' ? 'design' : 'qa'} aria-label={title} aria-busy={busy || undefined}>
      <h3><Icon size={16} aria-hidden="true" />{title}</h3>
      {kind === 'design' ? <>
        {error && <p className="inline-error" role="alert">{t.message(error)}</p>}
        {!check && !error && <p role="status">{d('Änderung wird aus Git gelesen …')}</p>}
        {missing && <p>{t.message(MISSING_TEAM_WORK[missing])}</p>}
        {surface && <p>{surface.files ? [d('{0} {0|Designdatei|Designdateien} geändert, {1} {1|Zeile|Zeilen}.', surface.files, surface.lines),
          surface.models > 0 && d('{0} {0|neues 3D-Modell|neue 3D-Modelle}.', surface.models)].filter(Boolean).join(' ') : d('Keine Designdateien geändert.')}</p>}
        {check?.mixed && <p>{d('Im selben Ordner liegt auch Arbeit, die nicht sicher von dieser Karte stammt.')}</p>}
        {!!surface?.paths.length && <details><summary>{d('Geänderte Designdateien ansehen')}</summary>
          <ul>{surface.paths.map(path => <li key={path}>{path}</li>)}{rest > 0 && <li>{d('und {0} weitere', rest)}</li>}</ul></details>}
      </> : !!code?.files && <p>{[t('{0} {0|Datei|Dateien} mit Code geändert.', code.files), code.untested !== null && t('{0} neue {0|Zeile|Zeilen} Code, aber kein Test.', code.untested)].filter(Boolean).join(' ')}</p>}
      {review && <DesignReviewResult review={review} stopping={stopped === review.id}
        onStop={writable && review.memberName === null ? () => { setStopped(review.id); void ask({ action: 'stop' }); } : undefined} />}
      {review && correcting === review && <div className="card-design-check-actions"><button type="button" className="secondary-button small" disabled={stopped === review.id} onClick={() => void stopAgent()}>
        {stopped === review.id ? t('Wird gestoppt …') : t('Agent stoppen')}</button></div>}
      {waits && <p>{t('Die Prüfung startet von selbst, sobald ein Platz frei ist.')}</p>}
      {due === 'rework' && place === kind && <p>{t('Das Nachbessern startet von selbst, sobald ein Platz frei ist.')}</p>}
      {kind === 'design' && check?.next === 'limit' && <p>{t('Für heute ist die Zahl der Prüfungen erreicht, die von selbst starten.')}</p>}
      {correct && <div className="card-design-check-actions"><button type="button" className="primary-button small" disabled={busy} onClick={() => void ask({ action: 'rework' })}>
        {t(correctable.length > 1 ? 'Alle Punkte nachbessern lassen' : 'Nachbessern lassen')}</button></div>}
      {wanted && reviewers.length > 0 && <>
        {unavailable && !reviewer && <p role="status">{c('Profil nicht verfügbar. Wähle einen Prüfer.')}</p>}
        <ReviewerPick reviewers={reviewers} reviewer={reviewer} saved={set} busy={busy}
          onPick={unavailable || reviewers.length > 1 ? id => setChosen(old => ({ ...old, [kind]: id })) : undefined} />
        {!review && <p>{t(kind === 'design' ? '{0} liest den Kartentext, den Bericht des Agenten, die Gestaltungsregeln, die geänderten Designdateien und das Bild des Agenten, falls es eines gibt. Geändert wird nichts. Das Team sieht das Ergebnis.'
          : '{0} liest den Kartentext, den Bericht des Agenten, den geänderten Code und die Namen der vorhandenen Tests. Ausgeführt und geändert wird nichts. Das Team sieht das Ergebnis.', reviewer?.name ?? t('Der Prüfer'))}</p>}
        <div className="card-design-check-actions"><button type="button" className="secondary-button small" disabled={busy || !reviewer} onClick={start}>
          {review ? t('Erneut prüfen') : kind === 'design' ? t('Jetzt prüfen') : c('Tests prüfen lassen')}</button></div>
      </>}
    </section>;
  };
  return <>
    {section('test')}{section('design')}
    {writable && check && !missing && reviewers.length > 0 && <details className="team-review-settings" onToggle={event => setSettings(event.currentTarget.open)}>
      <summary>{t('Was von selbst startet')}</summary>{settings && <TeamReviewSettings titled={false} scope={{ projectId, team: { workspaceId, expectedMemberId } }} stamp={[check.reviewer?.id, check.testReviewer?.id].join()} onChange={() => { setChosen({}); void ask({ action: 'card' }); }} />}</details>}
    {writable && check && !missing && !reviewers.length && <p>{t('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>}
  </>;
}
