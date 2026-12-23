import { Fragment } from 'react';
import { CircleCheck, CircleSlash, CircleX, FlaskConical, LoaderCircle } from 'lucide-react';
import type { CardTest, TestCommand } from '../../shared/card-test';
import { readableSessionOutput } from '../activity-transcript';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { testProblemText, testStateText, useCardTestText } from './card-test-language';
import './card-test.css';

const icons = { passed: CircleCheck, failed: CircleX, none: CircleSlash } as const;

/** Everything that runs, its pre and post scripts as well. */
export function TestSteps({ command: { name, steps } }: { command: TestCommand }) {
  const t = useCardTestText();
  return <p className="card-test-steps">{t.rich('{0} führt aus: {1}', <code>{`npm run ${name}`}</code>, steps.map((step, index) => <Fragment key={index}>{index > 0 && ', '}<code>{step}</code></Fragment>))}</p>;
}

/** What the test of the project said about the work of this card. No model takes part. */
export function CardTestResult({ test, command, due, blocks, busy, stopping, onStart, onStop }: {
  test: CardTest | null;
  /** What a click would run. */
  command: TestCommand | null;
  due: boolean;
  /** A design review would have followed by itself. */
  blocks: boolean;
  busy: boolean; stopping: boolean;
  onStart?: (command: TestCommand) => void;
  onStop?: () => void;
}) {
  const t = useCardTestText();
  const language = useUiLanguage();
  if (!test && !command) return null;
  const at = (value: string) => new Date(value).toLocaleString(languageLocale(language), new Date(value).toDateString() === new Date().toDateString()
    ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
  const running = test?.state === 'running';
  const ended = test && test.state !== 'running' ? { ...test, state: test.state } : null;
  const Icon = ended && icons[ended.state];
  const output = ended && readableSessionOutput(ended.output).trim();
  return <section className="card-design-check card-test" data-test-state={test?.state} aria-label={t('Test')} aria-busy={busy || undefined}>
    <h3><FlaskConical size={16} aria-hidden="true" />{t('Test')}</h3>
    {running && <div role="status">
      <p className="design-review-running"><LoaderCircle size={16} aria-hidden="true" />{t('{0} läuft seit {1}', `npm run ${test.script}`, at(test.startedAt))}</p>
      {onStop && <button type="button" className="secondary-button small" disabled={stopping} onClick={onStop}>{stopping ? t('Wird gestoppt …') : t('Test stoppen')}</button>}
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
    {due ? <p>{t('Der Test startet von selbst, sobald ein Platz frei ist.')}</p>
      : !running && command && onStart && <>
        {!ended && <TestSteps command={command} />}
        <div className="card-design-check-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => onStart(command)}>{ended ? t('Test erneut starten') : t('Test starten')}</button></div>
      </>}
  </section>;
}
