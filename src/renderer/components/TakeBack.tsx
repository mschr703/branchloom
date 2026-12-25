import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, GitMerge, Undo2 } from 'lucide-react';
import type { CardDiffFile, CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
import type { TakeBackCard, TakeBackLook, TakeBackStop, TakeBackTarget, TakeBackWay, TakenBack } from '../../shared/take-back';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { adoptionText } from './adoption-language';
import { DiffComparison } from './ReviewDiffPanel';
import { TakeBackButton } from './TakeBackButton';
import { useTakeBackText } from './take-back-language';
import './adoption-bar.css';
import './take-back.css';

type Step = 'loading' | 'offer' | 'look' | 'testing' | 'failed' | 'working' | 'done';
/** A click right after the one before must not answer a question nobody could read yet. */
const READING_TIME = 400;
const MOVED = /changed since it was shown/, STOPPED = /test was stopped/;
const SHOWN = 8;
const isProject = (branch: string) => /^(?:main|master)$/.test(branch);

/**
 * Takes an adopted result out of the project again: what goes away, one click, done. The same way brings it back after somebody changed
 * their mind. With `offer` it only says so, and nothing at all while there is nothing to bring back.
 */
export function TakeBack({ target, offer, onOpenCard, onClose, onDone }: {
  target: TakeBackTarget; offer?: boolean;
  onOpenCard?: (cardId: string) => void; onClose?: () => void; onDone: (done: TakenBack) => void;
}) {
  const t = useTakeBackText(), language = useUiLanguage(), a = adoptionText(language);
  const [step, setStep] = useState<Step>('loading'), [look, setLook] = useState<TakeBackLook | null>();
  const [asked, setAsked] = useState(!offer), [moved, setMoved] = useState(false), [error, setError] = useState(''), [output, setOutput] = useState('');
  const [done, setDone] = useState<TakenBack>(), [details, setDetails] = useState(false), [answerable, setAnswerable] = useState(false);
  const working = useRef(false), mounted = useRef(false), bar = useRef<HTMLDivElement>(null), clicked = useRef(!offer);
  const key = JSON.stringify(target), at = useMemo(() => target, [key]);

  async function read(open = asked) {
    setStep('loading'); setError(''); setDetails(false);
    try {
      const next = await window.studio.lookAtTakeBack(at);
      if (!mounted.current) return;
      setLook(next); setStep(open ? 'look' : 'offer');
    } catch (reason) { if (mounted.current) { setLook(null); setError(failureText(reason)); setStep('look'); } }
  }
  useEffect(() => { mounted.current = true; void read(); return () => { mounted.current = false; }; }, [at]);

  const asking = step === 'look' || step === 'failed', busy = ['loading', 'testing', 'working'].includes(step);
  useEffect(() => {
    setAnswerable(false);
    if (!asking) return;
    const timer = window.setTimeout(() => setAnswerable(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [step, look]);
  // The next answer is where the last one was, so the keyboard stays at it.
  useEffect(() => {
    if (!clicked.current || busy || (asking && !answerable)) return;
    clicked.current = false;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !bar.current?.contains(focused)) return;
    (bar.current?.querySelector<HTMLElement>('button:not(:disabled)') ?? bar.current)?.focus({ preventScroll: true });
  }, [step, busy, answerable]);

  /** One click is the whole answer: the test goes first where it is needed, and only a failed one asks again. */
  async function go(shown: TakeBackLook, despiteTest = false) {
    if (working.current) return;
    working.current = clicked.current = true; setError(''); setMoved(false);
    try {
      if (shown.test && !despiteTest) {
        setStep('testing');
        const { passed, output: text } = await window.studio.testTakeBack({ ...at, token: shown.token });
        if (!mounted.current) return;
        if (!passed) { setOutput(text); setStep('failed'); return; }
      }
      setStep('working');
      const result = await window.studio.takeBack({ ...at, token: shown.token, confirm: true, ...(despiteTest && { despiteTest: true }) });
      if (mounted.current) { setDone(result); setAsked(false); setStep('done'); }
      onDone(result);
    } catch (reason) {
      if (!mounted.current) return;
      const text = failureText(reason);
      if (MOVED.test(text)) { setMoved(true); void read(true); } else { setStep('look'); if (!STOPPED.test(text)) setError(text); }
    } finally { working.current = false; }
  }
  const open = () => { clicked.current = true; setAsked(true); void read(true); };
  const close = () => { if (offer || done) { clicked.current = true; setAsked(false); setStep(done ? 'done' : 'offer'); } else onClose?.(); };

  const source = useMemo(() => ({
    read: (view: CardDiffView) => window.studio.lookAtTakeBack({ ...at, view }),
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandTakeBack({ ...at, ...input }),
    pictures: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.picturesOfTakeBack({ ...at, ...input }),
  }), [at]);

  if (offer && !asked && !done && (step === 'loading' || look?.way !== 'again')) return null;
  const main = (label: string, onClick?: () => void, icon?: ReactNode) => <button type="button" className="primary-button" disabled={!onClick || busy || (asking && !answerable)} onClick={onClick}>{icon}{label}</button>;
  const other = (label: string, onClick: () => void) => <button type="button" className="text-button" disabled={busy && step === 'working'} onClick={onClick}>{label}</button>;
  const cancel = other(a('cancel'), close), again = <GitMerge size={16} aria-hidden />;
  const back = look?.way !== 'again', branch = look?.branch ?? done?.branch ?? '', stop = look?.stop;
  let text: ReactNode, note: ReactNode, warning: ReactNode, buttons: ReactNode, more: ReactNode, alert = false, wrong = false;

  if (step === 'loading') { text = t('Es wird nachgesehen, was sich ändert …'); buttons = asked && cancel; }
  else if (step === 'testing') { text = a('testing', look?.test ?? ''); buttons = other(a('cancel'), () => { if (look) void window.studio.stopTakeBackTest({ token: look.token }); }); }
  else if (step === 'working') text = back ? t('Wird zurückgenommen …') : a('adopting');
  else if (step === 'offer' || (step === 'done' && done?.way === 'back')) {
    text = isProject(branch) ? t('Nicht mehr im Projekt') : t('Nicht mehr in {0}', branch);
    note = done?.column && t('Die Karte steht wieder unter „{0}“.', done.column);
    buttons = <button type="button" className="text-button" onClick={open}>{t('Doch wieder übernehmen')}</button>;
  } else if (step === 'done') {
    text = <span className="adoption-done"><Check size={16} aria-hidden />{a('adopted', branch)}</span>;
    buttons = <TakeBackButton onClick={open} />;
  }
  else if (!look) { text = error ? null : t('Davon ist nichts mehr im Projekt.'); buttons = <>{error && main(a('again'), open)}{cancel}</>; }
  else if (stop) {
    const words = stopped(stop, t, a); alert = true;
    text = words.text; note = words.note;
    more = (words.cards || words.names) && <div className="adoption-more"><ul>
      {words.cards?.map(card => <li key={card.id}>{onOpenCard ? <button type="button" className="text-button take-back-card" onClick={() => onOpenCard(card.id)}><bdi>{card.title}</bdi></button> : <bdi>{card.title}</bdi>}</li>)}
      {words.names?.slice(0, SHOWN).map(name => <li key={name}>{stop.kind === 'open-files' ? <code>{name}</code> : <bdi>{name}</bdi>}</li>)}
      {(words.names?.length ?? 0) > SHOWN && <li>+{words.names!.length - SHOWN}</li>}</ul></div>;
    buttons = <>{stop.kind !== 'gone' && main(a('again'), open)}{cancel}</>;
  } else if (step === 'failed') {
    text = t('Danach besteht der Test nicht mehr. Geändert wurde nichts.'); alert = wrong = true;
    buttons = <>{main(back ? t('Trotzdem zurücknehmen') : a('anyway'), () => void go(look, true))}{cancel}</>;
    more = output && <details className="adoption-more" open><summary>{a('output')}</summary><pre>{output}</pre></details>;
  } else {
    text = <strong>{back ? isProject(branch) ? t('Aus dem Projekt zurücknehmen?') : t('Aus {0} zurücknehmen?', branch) : isProject(branch) ? t('Wieder ins Projekt übernehmen?') : t('Wieder in {0} übernehmen?', branch)}</strong>;
    const places = look.files.filter(file => /\.rbxlx?$/i.test(file.path)).map(file => `„${file.path.split('/').at(-1)}“`);
    note = [moved && t('Gerade hat sich etwas geändert. Sieh es dir noch einmal an.'), back ? t('Alles andere bleibt, wie es ist. Die Karte ist danach wieder offen.') : t('Alles andere bleibt, wie es ist.'),
      look.test && t('Seitdem kam Neues dazu. Deshalb läuft vorher der Test „npm run {0}“.', look.test)].filter(Boolean).join(' ');
    const warnings = [look.untested && t('Seitdem kam Neues dazu, und dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.'),
      look.earlier && t('Das gilt nur für die letzte Übernahme dieser Karte. Was davor kam, bleibt im Projekt.'),
      look.studio && t('Was der Agent direkt in Roblox Studio geändert hat, bleibt im Spiel. Die Fassung von vorher findest du im Versionsverlauf des Spiels oder als Kopie im Bericht des Laufs.'),
      places.length > 0 && t('Ist {0} gerade in Roblox Studio offen, schließ es dort ohne Speichern und öffne es danach neu.', places.join(', '))].filter(Boolean);
    warning = warnings.length > 0 && warnings.map((line, index) => <span key={index}>{line}</span>);
    buttons = <>{main(back ? t('Zurücknehmen') : a('adopt'), () => void go(look), back ? <Undo2 size={16} aria-hidden /> : again)}{cancel}</>;
    more = <div className="adoption-more take-back-files"><ul>
      {look.files.slice(0, SHOWN).map(file => <li key={file.path}><code><bdi>{file.path}</bdi></code><span>{t(becomes(file, look.way))}</span></li>)}
      {look.files.length > SHOWN && <li>+{look.files.length - SHOWN}</li>}</ul>
      <details onToggle={event => setDetails(event.currentTarget.open)}><summary>{t('Genaue Änderungen ansehen')}</summary>
        {details && <DiffComparison title={t('Das ändert sich im Projekt')} hint="" source={source} scopes={[]} describe={() => ({ summary: '', warning: null, empty: t('Davon ist nichts mehr im Projekt.') })} explain={() => ''} />}</details></div>;
  }
  return <div className="take-back">
    <div className="adoption-bar" ref={bar} role="group" aria-label={t('Zurücknehmen')} tabIndex={-1} data-step={step}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <p role={alert ? 'alert' : 'status'} data-wrong={wrong || undefined}>{text}{warning && <small data-warning>{warning}</small>}{note && <small>{note}</small>}</p>
      {buttons && <span className="adoption-buttons">{buttons}</span>}
    </div>
    {error && <p className="inline-error" role="alert">{shownFailure(language, error)}</p>}
    {more}
  </div>;
}

const becomes = ({ status }: CardDiffFile, way: TakeBackWay) => status === 'deleted' ? 'verschwindet' : status === 'added' ? 'kommt zurück' : way === 'back' ? 'wird wieder wie vorher' : 'ändert sich wieder';

function stopped(stop: TakeBackStop, t: ReturnType<typeof useTakeBackText>, a: ReturnType<typeof adoptionText>): { text: string; note?: string; cards?: TakeBackCard[]; names?: string[] } {
  switch (stop.kind) {
    case 'later': return stop.cards.length ? { text: t('Darauf baut schon etwas auf, das auch im Projekt ist:'), note: t('Nimm zuerst das zurück, dann geht es hier weiter.'), cards: stop.cards, names: stop.others }
      : { text: t('Dieselben Stellen wurden danach noch einmal geändert:'), note: t('Damit davon nichts verloren geht, bleibt alles, wie es ist. Bitte den Agenten der Karte, es zu ändern.'), names: stop.others.length ? stop.others : stop.files };
    case 'needed': return { text: t('Darauf baut schon etwas auf, das auch im Projekt ist:'), note: t('Nimm zuerst das zurück, dann geht es hier weiter.'), cards: stop.cards };
    case 'open-files': return { text: t('Diese Dateien hast du gerade selbst geändert. Das würde sie überschreiben.'), note: a('keepOwn'), names: stop.files };
    case 'branch': return { text: t('Das Ergebnis ist in {0}. Im Projektordner ist gerade ein anderer Branch offen.', stop.branch), note: t('Wechsle zuerst dorthin, zum Beispiel in GitHub Desktop.') };
    case 'agent': return { text: t('Hier arbeitet gerade ein Agent. Danach geht es.') };
    case 'busy': return { text: t('Im Projektordner läuft gerade ein anderer Schritt. Versuch es gleich noch einmal.') };
    case 'gone': return { text: t('Davon ist nichts mehr im Projekt.') };
  }
}
