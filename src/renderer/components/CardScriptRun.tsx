import { useEffect, useState } from 'react';
import type { RunningCardScript } from '../../shared/card-scripts';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { cardScriptsText } from './card-scripts-language';
import { messageOf } from './git-defaults-language';
import './card-script-run.css';

/** Shown while something waits for a card. Says which own command is running and can end it. */
export function CardScriptRun({ cardId }: { cardId: string }) {
  const language = useUiLanguage(), t = cardScriptsText(language);
  const [run, setRun] = useState<RunningCardScript | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let open = true;
    const look = () => void window.studio.runningCardScript?.(cardId).then(next => { if (open) setRun(next); }, () => undefined);
    look();
    const timer = setInterval(look, 1_000);
    return () => { open = false; clearInterval(timer); };
  }, [cardId]);
  if (!run) return null;
  return <div className="card-script-run">
    <p role="status">{t(run.kind === 'prepare' ? 'prepareRuns' : 'stopRuns')} <code>{run.step}</code></p>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    <button type="button" className="secondary-button" onClick={() => void window.studio.endCardScript(cardId).catch(reason => setError(messageOf(reason)))}>{t('end')}</button>
  </div>;
}
