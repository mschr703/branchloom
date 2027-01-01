import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, GitMerge } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { SharedProject } from '../shared-project';
import { adoptionBusy, reasonText, type AdoptionStep, type useAdoption } from '../use-adoption';
import type { CardMerge } from '../../shared/diff-review';
import type { ChangedRequirement } from '../../shared/integration-evidence';
import type { JoinedChange } from '../../shared/divergent-integration';
import { adoptionText, ownFiles, requirementDraft } from './adoption-language';
import { ChangedRequirements } from './ChangedRequirements';
import { useCheckText } from './check-phrases-language';
import { LeftIntegrations, leftOf } from './LeftIntegrations';
import { TakeBackButton } from './TakeBackButton';
import { useReviewWay } from './useReviewWay';
import './adoption-bar.css';

type Adoption = ReturnType<typeof useAdoption>;
interface Props {
  adoption: Adoption; language: LanguagePreference;
  /** Branch of the comparison on screen, as long as the card is not in line yet. */
  branch: string | null;
  running?: boolean;
  onShowAll: () => void;
  /** Puts a text into the prompt of the card. Nothing is sent. */
  onDraft?: (text: string) => void;
  onOpenPart?: (part: 'agent' | 'test') => void;
  /** Where the page itself has no agent and no check, the card has both. */
  onCard?: () => void;
  onCancel?: () => void;
  /** Offered for work that is in the project. */
  onTakeBack?: () => void;
  /** Somebody just stepped back to this bar, so the keyboard goes on here. */
  returned?: boolean;
  /** Something above it comes first. */
  quiet?: boolean;
}

/** A click right after the one before must not answer a question nobody could read yet. */
const READING_TIME = 400;
const asks = (step: AdoptionStep) => ['testFailed', 'confirm', 'merge'].includes(step.kind);

function focusWarning(bar: HTMLDivElement | null, cancel: HTMLButtonElement | null) {
  const target = cancel ?? bar;
  target?.focus({ preventScroll: true });
  // Keep the reason in view along with the choice, even when the buttons wrap.
  if (target && document.activeElement === target) bar?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

/** Says where the work of a card stands on its way into the project, and offers the one step that comes next. */
export function AdoptionBar({ adoption, language, branch, running, onShowAll, onDraft, onOpenPart, onCard, onCancel, onTakeBack, returned, quiet }: Props) {
  const { step, item, inLine, complete, joining } = adoption;
  const t = adoptionText(language), checks = useCheckText(), shared = useContext(SharedProject);
  /** The person wants to stop a merge that somebody already worked on. */
  const [stopping, setStopping] = useState(false);
  useEffect(() => setStopping(false), [step, joining]);
  /** The person says that the marks are gone. As long as they are not, the answer has to be visible. */
  const [saidSolved, setSaidSolved] = useState(false), marked = !!joining?.open.length;
  useEffect(() => setSaidSolved(false), [marked]);
  const bar = useRef<HTMLDivElement>(null);
  const [answerable, setAnswerable] = useState(false);
  // Where stepping back leads out again, a click opened it.
  const clicked = useRef<boolean | 'release'>(!!onCancel || !!returned);
  const target = item?.targetBranch ?? branch;
  const busy = adoptionBusy(step);
  const again = () => void adoption.check();
  const reviews = useReviewWay(adoption.cardId, step.kind === 'confirm' || step.kind === 'stuck' && step.obstacle === 'review', () => { clicked.current = true; again(); });
  const override = step.kind === 'confirm' && !reviews && !!(step.untested || step.lastRun || step.agentReview?.verdict === 'refused');
  const primary = useRef<HTMLButtonElement>(null);
  // Cancelling a queued result also withdraws it. A second Enter must do neither.
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // The browser can keep the same button focused when a new verdict replaces its action.
    if (override && document.activeElement === primary.current) {
      focusWarning(bar.current, cancel.current);
    }
  }, [override, step]);
  useEffect(() => {
    setAnswerable(false);
    if (!asks(step)) return;
    const timer = window.setTimeout(() => setAnswerable(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [step]);
  /** The keyboard was at a button of the bar. The browser takes it away when the next step disables that button, also in one that begins by itself. */
  const held = useRef(false);
  // The next answer is where the last one was, so the keyboard stays at it.
  useEffect(() => {
    const active = document.activeElement;
    // Someone may have gone on somewhere else while Git was at work.
    const elsewhere = !!active && active !== document.body && !bar.current?.contains(active);
    if (busy && held.current && !elsewhere && !clicked.current) clicked.current = true;
    held.current = false;
    if (busy || !clicked.current || (asks(step) && !answerable)) return;
    // After giving up a place, another Enter must not reserve it again and run the test.
    const released = clicked.current === 'release' && step.kind === 'open' && !inLine;
    clicked.current = false;
    if (elsewhere) return;
    held.current = true;
    // Someone about to stop the test must not hit the confirmation instead.
    if (active?.matches('button:enabled')) return;
    if (override) return focusWarning(bar.current, cancel.current);
    const next = released ? null : bar.current?.querySelector<HTMLElement>('button:not(:disabled)');
    (next ?? bar.current)?.focus({ preventScroll: true });
  }, [step, busy, answerable, inLine, override]);

  const main = (label: string, onClick: () => void, icon?: ReactNode) => <button ref={primary} type="button" className={quiet ? 'secondary-button' : 'primary-button'}
    disabled={busy || (asks(step) && !answerable)} onClick={() => { clicked.current = true; onClick(); }}>{icon}{label}</button>;
  const other = (label: string, onClick: () => void) => <button type="button" className="text-button" disabled={busy}
    onClick={() => { clicked.current = true; onClick(); }}>{label}</button>;
  const cardFolder = () => void window.studio.openCardWorktree({ projectId: adoption.projectId, cardId: adoption.cardId }).catch(adoption.fail);
  const joinedFolder = () => void window.studio.openDivergentIntegration(adoption.cardId).catch(adoption.fail);
  const taken = ({ whole, branch: from }: CardMerge) => whole.map(file => t(file.from === 'card' ? 'fromCard' : 'fromBranch', file.path, from));
  /** Edits are all it takes. Many agents may not use Git, and Branchloom does that part itself. */
  const askAgent = (merge: CardMerge) => onDraft?.([t('joinDraft', merge.branch), merge.open.length > 0 && t('joinDraftMarks', merge.branch, merge.open.join(', ')),
    merge.whole.length > 0 && t('joinDraftWhole', taken(merge).join(', ')), t('joinDraftEnd')].filter(Boolean).join('\n\n'));

  /** The way to a new run for this page. The agent gets what changed as a draft where there is something to say. */
  const newRun = (changed?: ChangedRequirement[]) => onDraft && changed?.length ? () => onDraft(requirementDraft(language, changed)) : onOpenPart && (() => onOpenPart('agent'));

  let text: ReactNode, note: ReactNode, warning: ReactNode, buttons: ReactNode, more: ReactNode, alert = false, wrong = false;
  switch (step.kind) {
    case 'loading': case 'checking': case 'saving': case 'merging': case 'adopting':
      text = step.kind === 'loading' ? null : t(step.kind);
      buttons = main(t(step.kind === 'adopting' ? 'now' : 'adopt'), () => undefined);
      break;
    case 'testing':
      text = t('testing', step.script); note = t('testHint');
      buttons = main(t('now'), () => undefined, <GitMerge size={16} aria-hidden />);
      break;
    case 'open':
      if (running) { text = t('running'); break; }
      if (joining && stopping) {
        text = t('stopJoinAsk'); alert = true;
        buttons = <>{main(t('stopJoin'), () => void adoption.leaveJoin())}{other(t('back'), () => setStopping(false))}</>;
        break;
      }
      if (joining) {
        const stop = !joining.committed && other(t('stopJoin'), () => { if (joining.worked) setStopping(true); else void adoption.leaveJoin(); });
        const byAgent = onDraft && (() => askAgent(joining));
        const whole = joining.whole.length > 0 && <><p>{t('whole')}</p><ul>{taken(joining).map(name => <li key={name}><code>{name}</code></li>)}</ul></>;
        if (joining.open.length) {
          alert = true;
          wrong = joining.worked || saidSolved; text = t(wrong ? 'marksLeft' : 'conflicts', joining.branch);
          if (byAgent) { note = t('solveHint'); buttons = <>{main(t('solve'), byAgent)}{stop}</>; } else buttons = stop || null;
          more = <div className="adoption-more"><ul>{joining.open.map(path => <li key={path}><code>{path}</code></li>)}</ul>{whole}
            <p>{t('solveAlone')} {other(t('folder'), cardFolder)}{other(t('solved'), () => { setSaidSolved(true); adoption.reread(); })}</p></div>;
          break;
        }
        if (whole) more = <div className="adoption-more">{whole}<p>{byAgent && !joining.worked && other(t('solve'), byAgent)}{other(t('folder'), cardFolder)}</p></div>;
        if (complete) {
          text = target ? t('open', target) : t('openProject'); note = t('joinedHere', joining.branch);
          buttons = <>{main(t('adopt'), again, <GitMerge size={16} aria-hidden />)}{stop}</>;
          break;
        }
      }
      if (!complete) { text = t('partial'); buttons = main(t('showAll'), onShowAll); break; }
      text = target ? t('open', target) : t('openProject');
      buttons = main(t('adopt'), again, <GitMerge size={16} aria-hidden />);
      break;
    case 'moved':
      text = t('moved'); alert = true;
      buttons = complete ? main(t('look'), again) : main(t('showAll'), onShowAll);
      break;
    case 'testFailed':
      text = t('testFailed'); alert = wrong = true; note = step.openFiles && t('withoutOwn');
      buttons = onDraft ? <>{main(t('fix'), () => onDraft(`${t('fixDraft', step.script)}\n\n${step.output.trim().slice(-2_000)}`))}{other(t('testAgain'), () => void adoption.test())}</>
        : main(t('testAgain'), () => void adoption.test());
      if (step.output) more = <details className="adoption-more" open><summary>{t('output')}</summary><pre>{step.output}</pre></details>;
      break;
    case 'script':
      text = t('script'); more = <ScriptForm language={language} first={step.name ?? ''} onSave={name => { clicked.current = true; void adoption.saveScript(name); }} />;
      break;
    case 'confirm': {
      const { nearby, meanwhile } = step, prepareRun = newRun(nearby);
      // The person said themselves that a rule is only about the talk. That is worth a word, and no warning.
      const unsure = nearby?.some(item => !item.talkOnly), talk = !!nearby?.length && !unsure && t('talkSince');
      const concerns = [meanwhile && t('meanwhile'), unsure && t(meanwhile ? 'concernsToo' : 'mayConcern')].filter(Boolean).join(' ');
      if (meanwhile || unsure) alert = true;
      if (nearby?.length) more = <div className="adoption-more"><ChangedRequirements items={nearby} language={language} />{unsure && prepareRun && <p>{t('noLongerFits')} {other(t('rerun'), prepareRun)}</p>}</div>;
      if (reviews) { text = reviews.text; note = [talk, reviews.note].filter(Boolean).join(' '); warning = concerns; buttons = main(reviews.label, reviews.open); break; }
      warning = [concerns, adoption.secret && t('secrets', adoption.secret)].filter(Boolean).join(' ');
      const answer = step.agentReview, refused = answer?.verdict === 'refused' && t('refusedBy', answer.by);
      note = [talk, adoption.mergeDiff && t('joined', step.branch), answer?.verdict === 'released' && t(answer.joined ? 'releasedApart' : 'releasedBy', answer.by), step.script && t('passed', step.script), step.openFiles && ownFiles(t, !!step.script)].filter(Boolean).join(' ');
      const doubt = step.lastRun && ({ stopped: ['stoppedRun', 'halfDone'], elsewhere: ['otherRun', 'onlyHere'] } as const)[step.lastRun];
      if (step.untested) {
        // Nothing but the person stands between a joined result and the project here.
        text = <strong>{t('noTest')}</strong>; alert = true;
        warning = <>{refused && <>{refused}<br /></>}{doubt && <>{t(doubt[0])} {t(doubt[1])}<br /></>}{t('untested')}{warning && <><br />{warning}</>}</>;
        buttons = <>{main(t('withoutTest'), () => void adoption.adopt(step.branch, { withoutTest: true, lastRun: step.lastRun, nearby }), <GitMerge size={16} aria-hidden />)}
          {other(t('folder'), adoption.mergeDiff ? joinedFolder : cardFolder)}{step.untested.others && other(t('nameTest'), adoption.nameTest)}</>;
        break;
      }
      if (doubt || refused) {
        text = <strong>{refused || t(doubt![0])}</strong>; alert = true;
        warning = <>{doubt && <>{refused && <>{t(doubt[0])} </>}{t(doubt[1])}</>}{doubt && warning && <br />}{warning}</>;
        buttons = <>{main(t('anyway'), () => void adoption.adopt(step.branch, { lastRun: step.lastRun, nearby }), <GitMerge size={16} aria-hidden />)}
          {!nearby?.length && onOpenPart && other(t('rerun'), () => onOpenPart('agent'))}</>;
        break;
      }
      text = <strong>{t('confirm', step.branch)}</strong>;
      buttons = main(t('now'), () => void adoption.adopt(step.branch, { nearby }), <GitMerge size={16} aria-hidden />);
      break;
    }
    case 'released':
      text = t('released'); if (step.reason) note = checks.message(step.reason);
      break;
    case 'integrating': text = t('integrating'); break;
    case 'done': text = <span className="adoption-done"><Check size={16} aria-hidden />{t('adopted', step.branch)}</span>; buttons = onTakeBack && <TakeBackButton onClick={onTakeBack} />; break;
    case 'merge': {
      const { attempt, problem } = step;
      const folder = attempt.state === 'missing' ? null : other(t('folder'), joinedFolder);
      alert = true;
      if (attempt.conflicts.length && !problem) {
        text = t('conflicts', target ?? '');
        // Both ways go on in the folder of the card, where the agent works anyway. The prepared folder is given up.
        const alone = () => void adoption.joinHere();
        if (onDraft) {
          note = t('solveHint');
          buttons = <>{main(t('solve'), () => void adoption.joinHere().then(merge => { if (merge && merge.open.length + merge.whole.length) askAgent(merge); }))}{other(t('solveSelf'), alone)}</>;
        } else buttons = main(t('solveSelf'), alone);
        more = <div className="adoption-more"><ul>{attempt.conflicts.map(path => <li key={path}><code>{path}</code></li>)}</ul></div>;
      } else {
        // Someone still works in the folder, or it does not fit any more. A new one never costs the work in the old one.
        const unfinished = !!folder && !!problem || attempt.state === 'merging' || /in the integration worktree before review/.test(attempt.reason ?? '');
        text = checks.message(problem ?? attempt.reason); wrong = !unfinished; note = folder && t('mergeAgainHint');
        const over = () => void adoption.startOver();
        buttons = <>{unfinished ? main(t('solved'), again) : main(t('mergeAgain'), over)}{folder}{unfinished && other(t('mergeAgain'), over)}</>;
      }
      break;
    }
    case 'stuck': {
      const { obstacle, reason, files, changed } = step, prepareRun = newRun(changed);
      if (files?.length) more = <div className="adoption-more"><ul>{files.slice(0, 8).map(file => <li key={file}><code>{file}</code></li>)}{files.length > 8 && <li>+{files.length - 8}</li>}</ul></div>;
      if (changed) more = <div className="adoption-more"><ChangedRequirements items={changed} language={language} />{!shared && changed.some(item => item.kind === 'rule') && <p>{t('talkHint')}</p>}</div>;
      alert = true; wrong = !changed && ['other', 'files', 'qa', 'rerun'].includes(obstacle);
      text = obstacle === 'order' ? t('order', target ?? '') : obstacle === 'agent' ? t('running') : obstacle === 'commit' ? t('uncommitted')
        : obstacle === 'target' && files?.length ? t('openProjectFiles') : changed ? t('requirements') : reviews ? reviews.text : reasonText(reason) ? checks.message(reason) : t('stopped');
      note = obstacle === 'target' ? t('keepOwn') : changed && onDraft ? t('solveHint') : reviews?.note;
      if (reviews) { buttons = main(reviews.label, reviews.open); break; }
      const solve = obstacle === 'target' && item ? main(t('projectFolder'), () => void window.studio.openResultDirectory(item.projectId).catch(adoption.fail))
        : obstacle === 'files' ? main(t('folder'), cardFolder)
          : obstacle === 'rerun' && prepareRun ? main(t('rerun'), prepareRun)
            : obstacle === 'qa' && onOpenPart ? main(t('checks'), () => onOpenPart('test'))
              : ['rerun', 'qa', 'review'].includes(obstacle) && onCard ? main(t('onCard'), () => { adoption.keep(); onCard(); }) : null;
      buttons = solve ? <>{solve}{other(t('again'), again)}</> : main(t('again'), again);
    }
  }
  const release = step.kind === 'open' && !onCancel;
  const leave = inLine || onCancel ? <button ref={inLine ? null : cancel} type="button" className="text-button" disabled={busy && !['loading', 'testing'].includes(step.kind)} onClick={() => {
    clicked.current = release ? 'release' : true;
    // Something may be left that the person has to see before this place closes.
    if (inLine) void adoption.cancel().then(async free => { if (free && onCancel && !(await leftOf(adoption.cardId)).length) onCancel(); }); else onCancel?.();
  }}>{t(release ? 'release' : 'cancel')}</button> : null;
  return <>
    <div className="adoption-bar" ref={bar} role="group" aria-label={t('area')} tabIndex={-1} data-step={step.kind}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <p role={alert ? 'alert' : 'status'} data-wrong={wrong || undefined}>{text}{warning && <small data-warning>{warning}</small>}{note && <small>{note}</small>}</p>
      {(buttons || leave) && <span className="adoption-buttons">{buttons}{step.kind !== 'done' && leave}</span>}
    </div>
    {more}
    {['open', 'done'].includes(step.kind) && <LeftIntegrations cardId={adoption.cardId} at={step} language={language} onGone={() => bar.current?.focus({ preventScroll: true })} />}
    {adoption.mergeDiff && <MergeDiff change={adoption.mergeDiff} title={t('mergeDiff', target ?? '')} empty={t('noDifference')} large={t('tooLarge')} />}
  </>;
}

function ScriptForm({ language, first, onSave }: { language: LanguagePreference; first: string; onSave: (name: string) => void }) {
  const [name, setName] = useState(first);
  const t = adoptionText(language);
  return <form className="adoption-more adoption-script" onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
    <label><code>npm run</code><input value={name} maxLength={64} placeholder="test" aria-label={t('script')} onChange={event => setName(event.target.value)} /></label>
    <button type="submit" className="primary-button" disabled={!name.trim()}>{t('saveAndTest')}</button>
  </form>;
}

/** The lines of a plain Git comparison. A file starts with its name, everything else before its first change is only for Git. */
export function mergeLines(diff: string): { text: string; kind?: 'file' | 'hunk' | 'added' | 'removed' }[] {
  let head = false;
  return diff.replace(/\n$/, '').split('\n').flatMap(text => {
    const file = /^diff --git .* "?b\/(.*?)"?$/.exec(text);
    if (file) { head = true; return [{ text: file[1]!, kind: 'file' as const }]; }
    if (text.startsWith('@@')) { head = false; return [{ text, kind: 'hunk' as const }]; }
    if (head) return text.startsWith('Binary files') ? [{ text }] : [];
    return [{ text, kind: text.startsWith('+') ? 'added' as const : text.startsWith('-') ? 'removed' as const : undefined }];
  });
}

/** What both states bring into the project together. The comparison of the card alone does not show that. */
function MergeDiff({ change: { diff, files, hidden }, title, empty, large }: { change: JoinedChange; title: string; empty: string; large: string }) {
  const lines = useMemo(() => mergeLines(diff), [diff]);
  return <section className="adoption-more adoption-merge"><h4>{title}</h4>
    {diff && <pre tabIndex={0} aria-label={title}>{lines.map(({ text, kind }, index) => <span key={index} data-kind={kind}>{text || ' '}</span>)}</pre>}
    {!files && <p>{empty}</p>}
    {hidden.length > 0 && <><p>{large}</p><ul>{hidden.map(path => <li key={path}><code>{path}</code></li>)}</ul></>}
  </section>;
}
