import { useState, type Ref } from 'react';
import { CircleHelp } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { useRunExplanation } from '../use-run-explanation';
import { chatProblemText } from './chat-problem';
import { Stamp } from './ResultActivity';
import { resultDayText } from './result-day-language';
import { explanationText, sourceNames } from './run-explanation-language';
import './run-explanation.css';

type State = ReturnType<typeof useRunExplanation>;

/** Only this asks an agent. Once there is a text, it just hides it and shows it again. */
export function ExplainButton({ state: { view, asking, ask }, open, onOpen, language, cardTitle, buttonRef }: {
  state: State; open: boolean; onOpen: (open: boolean) => void; language: LanguagePreference; cardTitle: string; buttonRef: Ref<HTMLButtonElement>;
}) {
  const t = explanationText(language), saved = !!view?.explanation;
  return <button type="button" ref={buttonRef} className="text-button result-explain" aria-expanded={open} aria-disabled={asking || undefined} title={saved ? undefined : t('cost')}
    aria-description={saved ? cardTitle : `${cardTitle}. ${t('cost')}`} onClick={() => { if (asking) return; onOpen(!open); if (!open && !saved) ask(); }}><CircleHelp size={16} aria-hidden />{t('explain')}</button>;
}

/** What the agent did and why, for somebody who does not program. `onLeave`: the button that was just used goes away. */
export function RunExplanation({ state: { view, asking, problem, ask, stop }, language, onLeave }: { state: State; language: LanguagePreference; onLeave: () => void }) {
  const t = explanationText(language), [chosen, setChosen] = useState<string>();
  const readers = view?.readers ?? [], reader = readers.find(({ id }) => id === chosen) ?? readers.find(({ id }) => id === view?.readerId), saved = view?.explanation;
  const failure = problem !== undefined ? { reason: problem } : view?.failure && { reason: view.failure.message, ...(view.failure.by && { agent: view.failure.by }) };
  const space = language === 'zh-CN' ? '' : ' ', retry = !asking && !saved && !view?.nothing && !!failure && (!view || readers.length > 0);
  return <section className="run-explanation">
    <h4>{t('title')}{saved && !asking && <span>{resultDayText(language)('according', saved.by)}</span>}</h4>
    <div role="status" aria-busy={asking || undefined}>
      {asking ? <p className="run-explanation-waits"><span className="result-agent-working" aria-hidden />{t('reads', reader?.name ?? t('someAgent'))}</p>
        : saved ? <>
          <p><bdi>{saved.did.join(space)}</bdi></p>
          <h5>{t('why')}</h5>
          <p>{saved.why.length ? <bdi>{saved.why.join(space)}</bdi> : t('noReason')}</p>
          <p className="result-quiet">{t('from', sourceNames(saved.sources, language))} <Stamp at={saved.at} language={language} /></p>
        </> : view?.nothing ? <p>{t('nothing')}</p>
          : view && !readers.length ? <p>{t('noReader')}</p>
            : failure ? <p><strong>{t('failed')}</strong> {chatProblemText(failure, language)}</p> : null}
    </div>
    {asking && <button type="button" className="text-button" onClick={() => { onLeave(); stop(); }}>{t('stop')}</button>}
    {retry && <div className="run-explanation-again">
      {readers.length > 1 && <select aria-label={t('who')} value={reader?.id ?? ''} onChange={event => setChosen(event.target.value)}>{readers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select>}
      <button type="button" className="secondary-button" onClick={() => { onLeave(); ask(reader?.id); }}>{t('again')}</button></div>}
  </section>;
}
