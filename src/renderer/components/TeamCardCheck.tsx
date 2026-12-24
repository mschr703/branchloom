import { useCallback, useEffect, useRef, useState } from 'react';
import { FlaskConical, PenTool } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import type { ReviewKind } from '../../shared/design-review';
import { MISSING_TEAM_WORK, type TeamCardCheck as Check, type TeamCheckRequest } from '../../shared/team-card-check';
import { useUiLanguage } from '../ui-language';
import { useCardTestText } from './card-test-language';
import { DesignReviewResult, ReviewerPick } from './DesignReviewResult';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';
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
  const turn = useRef(0), states = useRef(''), changed = useRef(onChange);
  changed.current = onChange;

  const ask = useCallback(async (step: Step) => {
    const own = ++turn.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.teamCardCheck({ projectId, team: { workspaceId, expectedMemberId }, cardId, ...step });
      if (own !== turn.current || answer.cardId !== cardId) return;
      const now = answer.reviews.map(({ id, state }) => id + state).join(), before = states.current;
      setCheck(answer); states.current = now;
      if (step.action !== 'card' || (before && before !== now)) changed.current?.();
    } catch (reason) {
      if (own !== turn.current) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      // A refused start says nothing about what was read before.
      if (step.action === 'card') setCheck(undefined);
    } finally { if (own === turn.current) setBusy(false); }
  }, [projectId, workspaceId, expectedMemberId, cardId]);

  useEffect(() => {
    setCheck(old => old?.cardId === cardId ? old : undefined);
    void ask({ action: 'card' });
    return () => { turn.current++; };
  }, [ask, cardId, stamp]);

  const running = check?.reviews.find(review => review.state === 'running');
  const every = running ? running.memberName === null ? 5_000 : 12_000 : check?.missing === 'running' ? 12_000 : null;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(() => { if (!document.hidden) void ask({ action: 'card' }); }, every);
    return () => clearInterval(timer);
  }, [ask, every]);

  if (check?.missing === 'no-run' && !check.reviews.length && !error) return null;
  const { surface, code, missing, reviews = [], reviewers = [] } = check ?? {};
  const rest = surface ? surface.files - surface.paths.length : 0;

  const section = (kind: ReviewKind) => {
    const review = reviews.find(item => item.kind === kind), set = kind === 'design' ? check?.reviewer : check?.testReviewer;
    const reviewer = reviewers.find(item => item.id === (chosen[kind] ?? set?.id)) ?? (reviewers.length === 1 ? reviewers[0] : undefined);
    // Neither is known when this device cannot look at the work.
    const wanted = writable && !running && Boolean(kind === 'design' ? surface?.files : code?.files);
    const Icon = kind === 'design' ? PenTool : FlaskConical, title = kind === 'design' ? d('Änderung am Design') : c('Testprüfung');
    if (kind === 'test' && !review && !code?.files) return null;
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
      {wanted && reviewers.length > 0 && <>
        {reviewers.length > 1 && <ReviewerPick reviewers={reviewers} value={reviewer?.id ?? ''} busy={busy} onPick={id => setChosen(old => ({ ...old, [kind]: id }))} />}
        {!review && <p>{t(kind === 'design' ? '{0} bekommt nur den Kartentext, die Gestaltungsregeln, die geänderten Designdateien und das Bild des Agenten, falls es eines gibt. Geändert wird nichts. Das Team sieht das Ergebnis.'
          : '{0} bekommt nur den Kartentext, den geänderten Code und die Namen der vorhandenen Tests. Ausgeführt und geändert wird nichts. Das Team sieht das Ergebnis.', reviewer?.name ?? t('Der Prüfer'))}</p>}
        <div className="card-design-check-actions"><button type="button" className="secondary-button small" disabled={busy || !reviewer} onClick={start}>
          {review ? t('Erneut prüfen') : kind === 'design' ? t('Jetzt prüfen') : c('Tests prüfen lassen')}</button></div>
      </>}
    </section>;
  };
  return <>
    {section('test')}{section('design')}
    {writable && check && !missing && !reviewers.length && <p>{t('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>}
  </>;
}
