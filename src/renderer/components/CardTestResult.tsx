import { Fragment, useState, type ReactNode } from 'react';
import { CircleCheck, CircleSlash, CircleX, FlaskConical, LoaderCircle, Play } from 'lucide-react';
import type { TestCommand } from '../../shared/card-test';
import type { CardDesignCheck, CardRequest } from '../../shared/design-check';
import { readableSessionOutput } from '../activity-transcript';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { DesignReviewResult, handsOver, ReviewerPick } from './DesignReviewResult';
import { testProblemText, testStateText, useCardTestText } from './card-test-language';
import { useDesignReviewText } from './design-review-language';
import './card-test.css';

const icons = { passed: CircleCheck, failed: CircleX, none: CircleSlash } as const;

/** Everything that runs, its pre and post scripts as well. */
export function useTestSteps() {
  const t = useCardTestText();
  return ({ name, steps }: TestCommand) => t.rich('{0} führt aus: {1}', <code>{`npm run ${name}`}</code>, steps.map((step, index) => <Fragment key={index}>{index > 0 && ', '}<code>{step}</code></Fragment>));
}
export function TestSteps({ command }: { command: TestCommand }) {
  const steps = useTestSteps();
  return <p className="card-test-steps">{steps(command)}</p>;
}

type Props = {
  /** The reviewer for the function is on the card. */
  assigned: boolean;
  writable: boolean; busy: boolean;
  /** What a click has already asked to stop. */
  stopped: string;
  ask: (request: CardRequest) => Promise<boolean>;
  onStop: (id: string, action: 'stop' | 'stop-test') => void;
  onStarted?: () => void;
  /** Where the test has a place of its own, it is there before anything has run, and says this first. */
  note?: ReactNode;
};
const title = (t: ReturnType<typeof useCardTestText>) => <h3><FlaskConical size={16} aria-hidden="true" />{t('Test')}</h3>;

export function CardTestResult({ check, note, ...props }: Props & { check: CardDesignCheck | undefined }) {
  const t = useCardTestText();
  if (check) return <Result key={JSON.stringify([check.projectId, check.cardId, check.ownTestReviewer, check.testReviewer?.id])} check={check} note={note} {...props} />;
  return note === undefined ? null : <section className="card-design-check card-test" aria-label={t('Test')} aria-busy="true">
    {title(t)}<p>{t('Läuft ohne KI-Modell in einer Kopie der Karte.')}</p>{note}</section>;
}

/** What the test of the project said about the work of this card, without any model, and what somebody said who read it. */
function Result({ check, assigned, writable, busy, stopped, ask, onStop, onStarted, note }: Props & { check: CardDesignCheck }) {
  const t = useCardTestText();
  const r = useDesignReviewText();
  const language = useUiLanguage();
  const [chosen, setChosen] = useState('');
  // One from the device of a member is newer than an own one.
  const theirs = check.team.find(item => item.kind === 'test');
  const { projectId, cardId, test, testable: command, testReview: review, review: design, testReviewer, reviewers, correctable, next, decision } = check;
  const at = (value: string) => new Date(value).toLocaleString(languageLocale(language), new Date(value).toDateString() === new Date().toDateString()
    ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
  const running = test?.state === 'running', looking = review?.state === 'running' || design?.state === 'running';
  const follows = next !== null && next !== 'limit';
  const ended = test && test.state !== 'running' ? { ...test, state: test.state } : null;
  const failed = ended?.state === 'failed' && ended.current !== false;
  const free = writable && !check.missing && !running && !looking && !follows;
  const possible = free && reviewers.length > 0 && (failed || assigned || review !== null);
  const nobody = free && assigned && !reviewers.length;
  const answered = review?.answer && review.current !== false && failed === (review.test?.cause === 'failed');
  if (note === undefined && !test && !command && !review && !theirs && !possible && !nobody && next !== 'test-review') return null;
  const unavailable = !!check.ownTestReviewer && !testReviewer;
  const reviewer = testReviewer ?? reviewers.find(item => item.id === chosen) ?? (!unavailable && reviewers.length === 1 ? reviewers[0] : undefined);
  const start = async () => {
    if (await ask({ action: 'review', kind: 'test', projectId, cardId, language, ...(!testReviewer && reviewer && { agentId: reviewer.id }) })) onStarted?.();
  };
  const Icon = ended && icons[ended.state];
  const output = ended && readableSessionOutput(ended.output).trim();
  // A design review would have followed by itself.
  const blocks = decision.action === 'review' && !follows && !looking && test?.current !== false && !(design && design.current !== false);
  const correct = writable && !follows && !theirs && correctable.includes('test') && !correctable.includes('design');
  const again = writable && !running && next !== 'test' && command;
  // Beside the preview the buttons are as large as the ones there.
  const own = note !== undefined, size = own ? '' : ' small';
  return <section className="card-design-check card-test" data-test-state={test?.state} aria-label={t('Test')} aria-busy={busy || undefined}>
    {title(t)}
    {own && <><p>{t('Läuft ohne KI-Modell in einer Kopie der Karte.')}</p>{note}</>}
    {running && <div role="status">
      <p className="design-review-running"><LoaderCircle size={16} aria-hidden="true" />{t('{0} läuft seit {1}', `npm run ${test.script}`, at(test.startedAt))}</p>
      {writable && <button type="button" className={`secondary-button${size}`} disabled={stopped === test.id} onClick={() => onStop(test.id, 'stop-test')}>{stopped === test.id ? t('Wird gestoppt …') : t('Test stoppen')}</button>}
    </div>}
    {ended && Icon && <div role="group" aria-label={t(testStateText[ended.state])}>
      <h4><Icon size={16} aria-hidden="true" />{t(testStateText[ended.state])}</h4>
      {ended.problem && <p>{t(testProblemText[ended.problem])}</p>}
      {ended.timeout && <p>{t('Nach zehn Minuten beendet.')}</p>}
      {blocks && (ended.state === 'failed' || ended.problem === 'stopped') && <p>{t('Die Designprüfung startet deshalb nicht von selbst.')}</p>}
      {ended.current === false && <p>{t('Seit diesem Test hat sich die Karte geändert.')}</p>}
      {output && <details key={ended.id} open={ended.state === 'failed'}><summary>{t('Ausgabe ansehen')}</summary><pre tabIndex={0} aria-label={t('Ausgabe des Tests')}>{output}</pre></details>}
      <p className="card-test-by">{`npm run ${ended.script} · ${at(ended.finishedAt ?? ended.startedAt)}${ended.origin === 'auto' ? ` · ${t('von selbst gestartet')}` : ''}`}</p>
    </div>}
    {next === 'test' && <p>{t('Der Test startet von selbst, sobald ein Platz frei ist.')}</p>}
    {again && !ended && <TestSteps command={command} />}
    {theirs ? <DesignReviewResult review={theirs} stopping={false} /> : review && <DesignReviewResult review={review} stopping={stopped === review.id} onStop={writable ? () => onStop(review.id, 'stop') : undefined} />}
    {next === 'test-review' && <p>{r('Die Prüfung startet von selbst, sobald ein Platz frei ist.')}</p>}
    {next === 'rework' && review && !handsOver(design) && handsOver(review) && <p>{r('Das Nachbessern startet von selbst, sobald ein Platz frei ist.')}</p>}
    {possible && unavailable && !reviewer && <p role="status">{t('Profil nicht verfügbar. Wähle einen Prüfer.')}</p>}
    {possible && <ReviewerPick reviewers={reviewers} reviewer={reviewer} saved={testReviewer} busy={busy}
      onPick={!testReviewer && (unavailable || reviewers.length > 1) ? setChosen : undefined} />}
    {possible && !review && <p>{r(failed ? '{0} liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Änderung und die Ausgabe des Tests. Geändert wird nichts.'
      : '{0} liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Änderung und die Namen der vorhandenen Tests. Geändert wird nichts.', reviewer?.name ?? r('Der Prüfer'))}</p>}
    {nobody && <p>{r('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>}
    {(correct || possible || again) && <div className="card-design-check-actions">
      {correct && <button type="button" className={`primary-button${size}`} disabled={busy} onClick={() => void ask({ action: 'rework', projectId, cardId })}>{r('Nachbessern lassen')}</button>}
      {possible && <button type="button" className={`secondary-button${size}`} disabled={busy || !reviewer} onClick={() => void start()}>{answered ? r('Erneut prüfen') : failed ? t('Ursache suchen lassen') : t('Tests prüfen lassen')}</button>}
      {again && <button type="button" className={`secondary-button${size}`} disabled={busy} onClick={() => void ask({ action: 'test', projectId, cardId, fingerprint: command.fingerprint })}>{own && <Play size={15} aria-hidden="true" />}{ended ? t('Test erneut starten') : t('Test starten')}</button>}
    </div>}
  </section>;
}
