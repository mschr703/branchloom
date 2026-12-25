import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, GitMerge } from 'lucide-react';
import type { CardResult, MemberResult } from '../../main/team-member-results';
import type { CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
import type { TakenBack } from '../../shared/take-back';
import type { TeamResultLook, TeamResultTarget, TeamResultTest } from '../../shared/team-result-adoption';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { obstacleOf } from '../use-adoption';
import { adoptionText, ownFiles } from './adoption-language';
import { useCheckText } from './check-phrases-language';
import { GitUpload } from './GitUpload';
import { useOwnResultText } from './own-result-language';
import { DiffComparison } from './ReviewDiffPanel';
import { TakeBack } from './TakeBack';
import { TakeBackButton } from './TakeBackButton';
import { useTakeBackText } from './take-back-language';
import { useTeamResultText } from './team-result-language';
import { useReviewWay } from './useReviewWay';
import './adoption-bar.css';
import './team-member-result-preview.css';

type Step = 'loading' | 'open' | 'testing' | 'confirm' | 'adopting' | 'moved' | 'declining' | 'declined' | 'done' | 'taking' | 'out' | 'checking' | 'share' | 'sharing' | 'failed';
const busySteps: Step[] = ['loading', 'testing', 'adopting', 'declining', 'checking', 'sharing'];
/** A click right after the one before must not answer a question nobody could read yet. */
const READING_TIME = 400;
const NO_FOLDER = /Choose the project folder on this device first/;
const MOVED = /changed since it was shown/;

/** The strip on top of the card for the person who decides. */
export function TeamResultNotice({ name, decision, open, onOpen }: {
  /** Who made it, or `null` for an own run. */
  name: string | null; decision: CardResult['decision']; open: boolean; onOpen: () => void;
}) {
  const t = useTeamResultText(), own = useOwnResultText();
  let text: ReactNode;
  if (decision === 'adopted') text = <span className="adoption-done"><Check size={16} aria-hidden />{name === null ? t('Übernommen') : t('Ergebnis von {0} übernommen', name)}</span>;
  else if (decision === 'declined' && name !== null) text = t('Ergebnis von {0} nicht übernommen', name);
  // The bar of the open result says the rest.
  else if (open) text = name === null ? own('Dein Agent ist fertig.') : t('{0} ist fertig.', name);
  else text = name === null ? t('Dein Agent ist fertig. Sieh dir das Ergebnis an und übernimm es.') : t('{0} ist fertig. Sieh dir das Ergebnis an und übernimm es.', name);
  return <div className="own-result-notice" role="status"><p>{text}</p>
    {!open && <button type="button" className={decision ? 'text-button' : 'primary-button'} onClick={onOpen}>{decision || name === null ? own('Ergebnis ansehen') : t('Ergebnis von {0}', name)}</button>}
  </div>;
}

/** A finished result on its way into the project folder of the owner: look, one click that tests it, one click that adopts it. */
export function TeamResultAdoption({ target, name, declined, active, offline, onDecided, onTakenBack, onOpenCard }: {
  target: TeamResultTarget;
  /** Who made it, or `null` for an own run. */
  name: string | null;
  declined: boolean;
  /** Nothing is fetched before somebody looks. */
  active: boolean; offline: boolean; onDecided?: () => void;
  onTakenBack?: () => void; onOpenCard?: (cardId: string) => void;
}) {
  const t = useTeamResultText(), language = useUiLanguage(), a = adoptionText(language), checks = useCheckText(), b = useTakeBackText();
  const [seen, setSeen] = useState(active);
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<Step>(declined ? 'declined' : 'loading');
  const [look, setLook] = useState<TeamResultLook | null>(null);
  const [test, setTest] = useState<TeamResultTest | null>(null);
  const [error, setError] = useState('');
  /** `undefined` while nobody knows whether everybody starts from the adopted state. */
  const [shared, setShared] = useState<{ done: boolean; commit: string | null }>();
  /** Whether the others can fetch it. `undefined` without a remote behind the folder. */
  const [uploaded, setUploaded] = useState<boolean>();
  const [told, setTold] = useState(true), [column, setColumn] = useState<string>(), [fresh, setFresh] = useState(false);
  /** It is out of the project again, and this is where. */
  const [out, setOut] = useState<TakenBack>(), rest = out ? 'out' : 'done';
  const [answerable, setAnswerable] = useState(false);
  const working = useRef(false), moved = useRef(false), testNext = useRef(false), bar = useRef<HTMLDivElement>(null), clicked = useRef(false);
  useEffect(() => { if (active) setSeen(true); }, [active]);
  const scope = { workspaceId: target.workspaceId, projectId: target.projectId, ...(target.expectedMemberId && { expectedMemberId: target.expectedMemberId }) };

  const source = useMemo(() => ({
    read: async (view: CardDiffView) => {
      try { setError(''); return await window.studio.openTeamResult({ ...target, view }); }
      catch (reason) { setError(failureText(reason)); throw reason; }
    },
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandTeamResult({ ...target, ...input }),
    pictures: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.picturesOfTeamResult({ ...target, ...input }),
  // Another round is another source, so the comparison reads again as well.
  }), [target, round]);
  const again = () => { setStep('loading'); setLook(null); setOut(undefined); setRound(value => value + 1); };
  const reviews = useReviewWay(target.cardId, !!look?.blocker && obstacleOf(look.blocker.reason) === 'review', () => { clicked.current = true; again(); });

  function shown(next: TeamResultLook | null) {
    // Another view of the same state does not take back an answer.
    if (next && look && next.token === look.token) return setLook(next);
    setLook(next); setTest(next?.test ?? null);
    setStep(!next ? 'failed' : next.adopted ? 'done' : moved.current ? 'moved' : 'open');
    moved.current = false;
    // It got there another way, for example by hand.
    if (next?.adopted) onDecided?.();
    if (next?.test && !next.blocker && testNext.current) void runTest(next);
    testNext.current = false;
  }
  const sharing = step === 'share' || step === 'sharing', adopted = step === 'done' || step === 'out' || step === 'checking' || sharing;
  useEffect(() => {
    if (!adopted) return;
    let current = true;
    void window.studio.teamAgentSetup(scope).then(setup => {
      if (current && setup.canManage && setup.localCommit) setShared({ done: setup.commit === setup.localCommit, commit: setup.localCommit });
    }).catch(() => { /* Without an answer nothing is offered. */ });
    return () => { current = false; };
  }, [adopted, target]);

  /** Whether the server still has a declined result, and for how many days. */
  const [kept, setKept] = useState<Pick<MemberResult, 'removed' | 'daysLeft'>>();
  useEffect(() => {
    if (step !== 'declined' || !seen) return;
    let current = true;
    void window.studio.teamResults(scope).then(results => { if (current) setKept(results.find(({ manifest }) => manifest.transferId === target.transferId)); })
      .catch(() => { /* Nobody knows a time, so none is named. */ });
    return () => { current = false; };
  }, [step, seen, target]);

  const busy = busySteps.includes(step), asking = step === 'confirm' || step === 'share';
  useEffect(() => {
    setAnswerable(false);
    if (!asking) return;
    const timer = window.setTimeout(() => setAnswerable(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [step]);
  // The next answer is where the last one was, so the keyboard stays at it.
  useEffect(() => {
    if (busy || !clicked.current || (asking && !answerable)) return;
    clicked.current = false;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !bar.current?.contains(focused)) return;
    (bar.current?.querySelector<HTMLElement>('button:not(:disabled)') ?? bar.current)?.focus({ preventScroll: true });
  }, [step, busy, answerable]);

  async function run(next: Step, work: () => Promise<void>) {
    if (working.current) return;
    const before = step;
    working.current = clicked.current = true; setError(''); setStep(next);
    try { await work(); } catch (reason) {
      const text = failureText(reason);
      if (MOVED.test(text)) { moved.current = true; again(); } else { setStep(before); setError(text); }
    } finally { working.current = false; }
  }
  const runTest = (shownLook: TeamResultLook) => run('testing', async () => {
    const result = await window.studio.testTeamResult({ ...target, token: shownLook.token });
    setTest(result); setStep(result.state === 'passed' ? 'confirm' : 'open');
  });
  // Without a test, and with one that passed for exactly this state, only the question is left.
  const begin = (shownLook: TeamResultLook) => { if (test && test.state !== 'passed') void runTest(shownLook); else { clicked.current = true; setStep('confirm'); } };
  const adopt = (shownLook: TeamResultLook) => run('adopting', async () => {
    const done = await window.studio.adoptTeamResult({ ...target, token: shownLook.token, confirm: true, ...(!test && { untested: true }) });
    setTold(done.told); setColumn(done.column); setFresh(true); setStep('done'); onDecided?.();
  });
  const decline = (transferId: string) => run('declining', async () => {
    await window.studio.declineTeamResult({ ...target, transferId, runId: undefined });
    setStep('declined'); onDecided?.();
  });
  const share = (commit: string, sure = false) => run(step === rest ? 'checking' : 'sharing', async () => {
    if (!sure) {
      const now = (await window.studio.teamAgentSetup({ ...scope, upload: true })).uploaded;
      if (!now) {
        setUploaded(now); setStep('share');
        if (step === 'share') setError(t('Branchloom sieht den hochgeladenen Stand noch nicht. Hast du ihn aus diesem Projektordner hochgeladen?'));
        return;
      }
    }
    await window.studio.shareTeamProjectState({ ...scope, commit }); setShared({ done: true, commit }); setStep(rest);
  });
  const choose = () => run('failed', async () => { if (await window.studio.chooseTeamAgentFolder(scope)) again(); });

  if (!seen) return null;
  const branch = look?.branch ?? a('openProject'), noFolder = step === 'failed' && NO_FOLDER.test(error);
  const main = (label: string, onClick?: () => void, icon?: ReactNode) => <button type="button" className="primary-button" disabled={!onClick || busy || (asking && !answerable)} onClick={onClick}>{icon}{label}</button>;
  const other = (label: string, onClick: () => void) => <button type="button" className="text-button" disabled={busy && step !== 'testing'} onClick={onClick}>{label}</button>;
  const merge = <GitMerge size={16} aria-hidden />;
  const files = (paths: string[]) => <div className="adoption-more"><ul>{paths.slice(0, 8).map(path => <li key={path}><code>{path}</code></li>)}{paths.length > 8 && <li>+{paths.length - 8}</li>}</ul></div>;
  const otherTest = <OtherTest onSave={script => void run('loading', async () => { await window.studio.setTeamResultTestScript({ target, script }); testNext.current = true; again(); })} />;
  let text: ReactNode, note: ReactNode, warning: ReactNode, buttons: ReactNode, more: ReactNode, alert = false, wrong = false, refusable = false;

  if (step === 'declined') {
    text = name === null ? a('openProject') : t('Nicht übernommen. {0} sieht das an der Karte.', name);
    if (kept?.removed) note = t.message('The team server no longer has this result.');
    else {
      if (kept?.daysLeft) note = t('Du kannst es noch {0} übernehmen, dann löscht der Teamserver es.', new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(kept.daysLeft));
      buttons = other(t('Doch übernehmen'), again);
    }
  }
  else if (step === 'done' || step === 'out' || step === 'checking') {
    text = out ? /^(?:main|master)$/.test(out.branch) ? b('Nicht mehr im Projekt') : b('Nicht mehr in {0}', out.branch)
      : <span className="adoption-done"><Check size={16} aria-hidden />{a('adopted', branch)}</span>;
    note = [name !== null && (out ? out.told ? t('{0} sieht das jetzt an der Karte.', name) : b('{0} sieht an der Karte weiter „übernommen“. Sag am besten kurz Bescheid.', name)
      : told ? t('{0} sieht das jetzt an der Karte.', name) : t('{0} erfährt es, sobald der Teamserver wieder erreichbar ist.', name)),
      out ? out.column !== undefined && b('Die Karte steht wieder unter „{0}“.', out.column) : column !== undefined && t('Die Karte steht jetzt unter „{0}“.', column),
      shared && (shared.done ? t('Neue Läufe starten jetzt von diesem Stand.') : t('Neue Läufe starten noch vom alten Stand.'))].filter(Boolean).join(' ');
    if (shared?.commit && !shared.done && !offline) {
      const { commit } = shared;
      buttons = main(t('Für alle freigeben'), () => void share(commit));
    }
    buttons = <>{buttons}{out ? other(b('Doch wieder übernehmen'), () => { clicked.current = true; again(); }) : !offline && step === 'done' && <TakeBackButton onClick={() => { setError(''); setStep('taking'); }} />}</>;
  }
  // A member who cannot find the shared state on the own device cannot start anything from it.
  else if (sharing && shared?.commit) {
    const { commit } = shared;
    const cancel = other(a('cancel'), () => { setError(''); setStep(rest); });
    if (uploaded === undefined) {
      text = <strong>{t('Haben alle im Team diesen Stand schon, zum Beispiel über GitHub?')}</strong>;
      warning = t('Wer ihn nicht im eigenen Ordner hat, kann danach keinen Agenten mehr starten.');
      buttons = <>{main(t('Ja, für alle freigeben'), () => void share(commit, true))}{cancel}</>;
    } else {
      text = <strong>{t('Dieser Stand ist noch nicht hochgeladen.')}</strong>;
      warning = t('Lade ihn zuerst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop. Sonst kann dein Team danach keinen Agenten mehr starten.');
      buttons = <>{main(t('Hochgeladen, jetzt freigeben'), () => void share(commit))}{other(t('Trotzdem freigeben'), () => void share(commit, true))}{cancel}</>;
    }
  } else if (step === 'testing') { text = a('testing', test?.script ?? ''); buttons = other(a('cancel'), () => { if (look) void window.studio.stopTeamResultTest({ token: look.token }); }); }
  else if (step === 'adopting') { text = a('adopting'); buttons = main(a('now'), undefined, merge); }
  else if (step === 'loading' || step === 'declining') text = step === 'loading' ? t('Das Ergebnis wird geholt und geprüft …') : null;
  else if (noFolder) { text = t('Wähle zuerst den Ordner, in dem dein Projekt liegt.'); buttons = main(t('Projektordner wählen'), () => void choose()); }
  else if (!look) buttons = main(a('again'), again);
  else if (look.conflicts.length) {
    text = /^(?:main|master)$/.test(branch) ? t('Dieses Ergebnis und dein Projekt ändern dieselben Stellen.') : t('Dieses Ergebnis und {0} ändern dieselben Stellen.', branch); alert = refusable = true;
    note = t('Am einfachsten: nicht übernehmen und die Karte vom neuen Stand aus noch einmal laufen lassen.');
    more = files(look.conflicts); buttons = other(a('again'), again);
  } else if (look.blocker) {
    const { reason, files: paths } = look.blocker;
    const own = obstacleOf(reason) === 'target';
    text = own ? a('openProjectFiles') : obstacleOf(reason) === 'commit' ? a('uncommitted') : reviews?.text ?? checks.message(reason); note = own ? a('keepOwn') : reviews?.note;
    alert = refusable = true; more = paths.length > 0 && files(paths); buttons = reviews ? main(reviews.label, reviews.open) : main(a('again'), again);
  } else if (step === 'moved') { text = a('moved'); alert = refusable = true; buttons = main(a('look'), () => begin(look)); }
  else if (step === 'confirm') {
    text = <strong>{a('confirm', branch)}</strong>;
    warning = !test && t('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
    note = [look.joined && a('joined', branch), test && a('passed', test.script), look.openFiles && ownFiles(a, !!test)].filter(Boolean).join(' ');
    buttons = <>{main(a('now'), () => void adopt(look), merge)}{other(a('cancel'), () => setStep('open'))}</>;
    more = look.others && otherTest;
  } else if (test?.state === 'failed') {
    text = a('testFailed'); alert = wrong = refusable = true; note = look.openFiles && a('withoutOwn');
    buttons = main(a('testAgain'), () => void runTest(look));
    more = <>{test.output && <details className="adoption-more" open><summary>{a('output')}</summary><pre>{test.output}</pre></details>}{otherTest}</>;
  } else {
    text = look.branch ? a('open', look.branch) : a('openProject'); refusable = true;
    if (test) {
      note = name === null ? t('Vorher läuft der Test „npm run {0}“.', test.script) : t('Vorher läuft der Test „npm run {0}“. Er führt Code von {1} auf diesem Gerät aus.', test.script, name);
      if (test.changed !== null) more = <div className="adoption-more"><p>{t('Dieses Ergebnis ändert den Test selbst. Er startet dann:')}</p><pre>{test.changed}</pre></div>;
    }
    buttons = main(a('adopt'), () => begin(look), merge);
  }
  const { transferId } = target;
  const refuse = refusable && transferId !== undefined && !offline && other(t('Nicht übernehmen'), () => void decline(transferId));
  const plain = !!look && (look.adopted || look.conflicts.length > 0);
  if (step === 'taking') return <section className="card-changes own-result" aria-label={t('Ergebnis von {0}', name ?? '')}>
    <TakeBack target={target} onOpenCard={onOpenCard} onClose={() => { clicked.current = true; setStep('done'); }}
      onDone={done => { clicked.current = true; setOut(done); setShared(undefined); setFresh(true); setStep('out'); onTakenBack?.(); }} />
  </section>;
  return <section className="card-changes own-result" aria-label={t('Ergebnis von {0}', name ?? '')}>
    <div className="adoption-bar" ref={bar} role="group" aria-label={a('area')} tabIndex={-1} data-step={step}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <p role={alert ? 'alert' : 'status'} data-wrong={wrong || undefined}>{text}{warning && <small data-warning>{warning}</small>}{note && <small>{note}</small>}</p>
      {(buttons || refuse) && <span className="adoption-buttons">{buttons}{refuse}</span>}
    </div>
    {error && !noFolder && <p className="inline-error" role="alert">{t.message(error)}</p>}
    {more}
    {adopted && target.expectedMemberId && <GitUpload scope={{ workspaceId: target.workspaceId, projectId: target.projectId, memberId: target.expectedMemberId }} fresh={fresh}
      onUploaded={() => { if (step === 'share' && uploaded === false) { setError(''); setStep(rest); } }} />}
    {step !== 'declined' && !out && !noFolder && <DiffComparison title={plain && name !== null ? t('Was {0} geändert hat', name) : t('Das ändert sich in deinem Projekt')} hint="" source={source} scopes={[]} onShown={shown}
      describe={() => ({ summary: '', warning: null, empty: t('Das Ergebnis ändert nichts an deinem Projekt.') })} explain={() => ''} />}
  </section>;
}

function OtherTest({ onSave }: { onSave: (script: string) => void }) {
  const t = useTeamResultText(), a = adoptionText(useUiLanguage()), [name, setName] = useState('');
  return <details className="adoption-more"><summary>{t('Anderen Test nehmen')}</summary>
    <form className="adoption-script" onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
      <label><code>npm run</code><input value={name} maxLength={64} placeholder="test" aria-label={t('Welches Skript aus der package.json soll laufen?')} onChange={event => setName(event.target.value)} /></label>
      <button type="submit" className="primary-button" disabled={!name.trim()}>{a('saveAndTest')}</button>
    </form></details>;
}
