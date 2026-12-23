import { CircleHelp, CircleSlash, Info, LoaderCircle, ThumbsUp, Wrench } from 'lucide-react';
import type { ReviewerChoice } from '../../shared/design-check';
import type { DesignReview, ReviewedFile, ReviewedImage, ReviewVerdict, TestCause } from '../../shared/design-review';
import type { AgentPreset } from '../../shared/types';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentSetup } from './AgentSetup';
import { pageProblemText, problemText, reviewTitles, useDesignReviewText } from './design-review-language';

const icons = { fits: ThumbsUp, improve: Wrench, unclear: CircleHelp } as const;
/** Not a tick: that one means that a person approved. A test that failed for another reason is nothing to be glad about either. */
export const verdictIcon = (verdict: ReviewVerdict, cause: TestCause | undefined) => verdict === 'fits' && cause === 'failed' ? Info : icons[verdict];
const seenText = { part: 'gekürzt', name: 'nur der Name', withheld: 'zurückgehalten, enthält vermutlich Zugangsdaten oder einen privaten Pfad' } as const satisfies Record<Exclude<ReviewedFile['seen'], 'whole'>, string>;

/** Its points still wait for the agent that built the card. */
export const handsOver = (review: DesignReview | null | undefined) => review?.answer?.verdict === 'improve' && review.current !== false && review.rework !== 'running' && review.rework !== 'done';

export function ReviewerPick({ reviewers, value, busy, onPick }: { reviewers: ReviewerChoice[]; value: string; busy: boolean; onPick: (id: string) => void }) {
  const t = useDesignReviewText();
  return <label className="design-review-who">{t('Wer prüft?')}
    <select value={value} disabled={busy} onChange={event => onPick(event.currentTarget.value)}><option value="">{t('Bitte wählen')}</option>
      {reviewers.map(item => <option key={item.id} value={item.id}>{reviewerName(item)}</option>)}</select></label>;
}
export const reviewerName = ({ name, model }: ReviewerChoice) => [name, model].filter(Boolean).join(' · ');

/** The answer of a reviewer that only read, about the design or about the tests. Everything it wrote is shown as plain text. */
export function DesignReviewResult({ review, calling = false, stopping, onStop }: { review: DesignReview; /** The page is called before the reviewer begins. */ calling?: boolean; stopping: boolean; onStop?: () => void }) {
  const t = useDesignReviewText();
  const language = useUiLanguage();
  const { answer, reviewer, files, images, problem, test } = review;
  const at = (value: string) => new Date(value).toLocaleString(languageLocale(language), new Date(value).toDateString() === new Date().toDateString()
    ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
  if (review.state === 'running') return <div className="design-review" role="status">
    <p className="design-review-running"><LoaderCircle size={16} aria-hidden="true" />{calling ? t('Die Seite wird in drei Fenstergrößen aufgerufen …') : t('{0} prüft seit {1}', reviewer.name, at(review.startedAt))}</p>
    {onStop && <button type="button" className="secondary-button small" disabled={stopping} onClick={onStop}>{stopping ? t('Wird gestoppt …') : t('Prüfung stoppen')}</button>}
  </div>;
  const pictured = ({ from, width, height }: ReviewedImage) => t(from === 'page' ? 'Bild der Seite, {0} × {1}' : 'Bild vom Agenten, {0} × {1}', width, height);
  const placed = (place: string) => {
    const image = images.find(item => item.name === place);
    return image ? <small>{pictured(image)}</small> : <code>{place}</code>;
  };
  const script = `npm run ${test?.script}`;
  const Icon = answer ? verdictIcon(answer.verdict, test?.cause) : CircleSlash;
  return <div className="design-review" data-verdict={answer?.verdict ?? 'none'} role="group" aria-label={t('Prüfergebnis')}>
    <h4><Icon size={16} aria-hidden="true" />{answer ? t(reviewTitles(test?.cause)[answer.verdict]) : t('Nicht geprüft')}</h4>
    <p>{answer ? answer.reason : t(problemText[problem ?? 'failed'])}</p>
    {!!answer?.points.length && <ol>{answer.points.map((point, index) => <li key={index}>{point.place && placed(point.place)}<span>{point.text}</span></li>)}</ol>}
    {review.rework && <p className="design-review-old">{t(review.rework === 'running' ? 'Der Agent arbeitet gerade an diesen Punkten.' : review.rework === 'failed' ? 'Das Nachbessern ist gescheitert.'
      : review.current === true ? test ? 'Der Agent hat danach gearbeitet, aber nichts geändert.' : 'Der Agent hat danach gearbeitet, am Design aber nichts geändert.'
        // Whether the corrections helped is what the next test says.
        : review.current === false && !test ? 'Der Agent hat danach nachgebessert. Das Ergebnis ist noch nicht geprüft.' : 'Der Agent hat danach nachgebessert.')}</p>}
    {review.follows && answer && <p>{t('Nachgesehen wurden nur die Punkte der vorigen Prüfung.')}</p>}
    {answer && !review.rework && review.current === false && <p className="design-review-old">{t(test ? 'Seit dieser Prüfung hat sich die Karte geändert.' : 'Seit dieser Prüfung hat sich das Design geändert.')}</p>}
    {answer && !test && !images.length && <p>{t('Ohne Bild der Seite geprüft, nur anhand der Dateien.')}</p>}
    {review.page && <p>{t(pageProblemText[review.page])}</p>}
    <p className="design-review-by">{agentSetup({ ...reviewer, kind: reviewer.kind as AgentPreset['kind'] }, language)} · {at(review.finishedAt ?? review.startedAt)}{review.origin === 'auto' && ` · ${test?.cause === 'failed' ? t('von selbst gestartet, weil {0} fehlschlug', script) : test?.lines ? t('von selbst gestartet, weil {0} neue Zeilen Code ohne Test dazukamen', test.lines) : t('von selbst gestartet')}`}
      {answer && <><br />{t('Das ist eine Einschätzung. Freigeben kannst nur du.')}</>}</p>
    {answer && (files.length + images.length > 0 || test?.output) && <details><summary>{t('Was der Prüfer bekommen hat')}</summary>
      <ul>{images.map(image => <li key={image.name}>{pictured(image)}</li>)}
        {test?.output && <li>{t('Ausgabe von {0}', script)}{test.output === 'withheld' && ` (${t(seenText.withheld)})`}</li>}
        {files.map(file => <li key={file.path}>{file.path}{file.seen !== 'whole' && ` (${t(seenText[file.seen])})`}</li>)}</ul></details>}
  </div>;
}
