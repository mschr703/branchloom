import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ArrowUpRight, Blocks, FileText, GitCompare, GitMerge, MessageCircle, PanelsTopLeft } from 'lucide-react';
import { blockPhrases } from '../building-block-language';
import type { CardProof } from '../../shared/run-proof';
import type { LanguagePreference } from '../language';
import { draftModelCandidate, standaloneModel, type ModelScope } from '../../shared/result-models';
import { DraftModel } from './DraftModel';
import { canAdopt, cardOutcome, changedFiles, type ResultStage } from '../result-review';
import { formatUsageDuration, runCost } from '../usage-data';
import type { ResultCard } from '../use-result-cards';
import { useRunExplanation } from '../use-run-explanation';
import { displayDuration } from './activity-language';
import { feedCopy } from './agent-feed-copy';
import { hasBlocks } from './BuildingBlocks';
import { GitUpload } from './GitUpload';
import { Stamp } from './ResultActivity';
import { ResultAdoption, RunChanges } from './ResultChanges';
import { OutcomeList, ReviewStamp, stageReason, TestStamp } from './ResultDay';
import { ProofList } from './PointProof';
import { pointProofText } from './point-proof-language';
import { ResultReport } from './ResultReport';
import { RunPictures } from './ResultPictures';
import { SaveBlock, type SaveBlockProps } from './SaveBlock';
import { resultDayText } from './result-day-language';
import { countText, resultReviewText } from './result-review-language';
import { ResultStageIcon } from './ResultStageIcon';
import { ReviewDiffPanel } from './ReviewDiffPanel';
import { ExplainButton, RunExplanation } from './RunExplanation';
import { TakeBack } from './TakeBack';
import { TakeBackButton } from './TakeBackButton';
import { TeamRunReport } from './TeamRunReport';
import { money } from './usage-format';
import { useResultChecks, type CardTestResult } from './use-card-test';

/** Signs keep both numbers readable without their color. */
export function LineCounts({ added, removed, language }: { added: number; removed: number; language: LanguagePreference }) {
  const number = new Intl.NumberFormat(language);
  return <span className="result-lines">{(added > 0 || !removed) && <ins>+{number.format(added)}</ins>} {removed > 0 && <del>−{number.format(removed)}</del>}</span>;
}

export interface ResultDetailActions {
  onBack: () => void;
  onOpenCard: () => void;
  onCheck?: () => void;
  onRevise?: () => void;
  onTryDraft?: () => void;
  batch?: ReactNode;
  next?: ReactNode;
  onPreview?: () => void;
  /** Adoption can also go on at the card, where the agent is. A draft waits there in the prompt. */
  onWorktree?: (draft?: string) => void;
  onAdopted: () => void;
  canAdopt: boolean;
  /** The card holds what a member handed over. It is compared, tested, adopted and taken back there. */
  onReceive?: () => void;
  onTakeBack?: () => void;
  onOther?: (cardId: string) => void;
}

/** What is finished can be kept for other projects. The result of somebody else counts once it is in the folder here. */
const keepable = (stage: ResultStage, team: boolean) => stage === 'adopted' || !team && (stage === 'closed' || stage === 'local' || stage === 'game');
const DETAILS = 'branchloom:result-details';
/** Who once opened the technical part wants to see it on every card. */
function detailsOpen(): boolean { try { return localStorage.getItem(DETAILS) === 'on'; } catch { return false; } }
function keepDetails(open: boolean) {
  try { if (open) localStorage.setItem(DETAILS, 'on'); else localStorage.removeItem(DETAILS); } catch { /* It then holds for this card. */ }
}
/** Older runs left their report with the handoff in it. Its parts are already on the page. */
const handoffText = /^[\s#*_-]*handoff/i;

/** One run in full. First what is new and what is missing in the words of the agent, then only the steps that are possible now.
 * Git, code and numbers wait behind one click. */
export function ResultDetail({ card, projectId, remote, language, actions, block, adopting = false, explaining = false, children, headingRef }: {
  card: ResultCard; projectId: string; remote?: ModelScope['remote']; language: LanguagePreference; actions: ResultDetailActions;
  /** Where a building block would come from. */ block?: Pick<SaveBlockProps, 'place' | 'project'>;
  /** The person already chose to adopt before this opened. */
  adopting?: boolean;
  /** The click that opened this was already the question to an agent. */
  explaining?: boolean;
  /** Records that need the whole history, such as the check and an earlier run. */
  children: (test: CardTestResult | null | undefined) => ReactNode; headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { facts, stage, teamRecord, pictures } = card;
  const points = pointProofText.useText(), [proof, setProof] = useState<CardProof | null>(null);
  useEffect(() => {
    let active = true;
    setProof(null);
    if (card.proof) window.studio.cardProof?.(card.row.item.cardId).then(found => { if (active) setProof(found); }, () => undefined);
    return () => { active = false; };
  }, [card.row.item.cardId, card.row.item.sessionId, card.proof?.shown, card.proof?.of]);
  const { row: { item, provider, report, files, fileCount }, result, session, notes, review } = facts;
  const adoptable = actions.canAdopt && canAdopt(facts, stage);
  const [adoption, setAdoption] = useState<'open' | 'done' | null>(() => adopting && adoptable ? 'open' : null);
  /** Out of the project again, right here. */
  const [taking, setTaking] = useState<'asked' | 'taken'>();
  const inProject = actions.canAdopt && item.source === 'local' && facts.integration?.state === 'integrated' && stage === 'adopted';
  // Without its folder a card cannot be adopted the usual way, but what was taken back can still come back.
  const offered = actions.canAdopt && item.source === 'local' && !session?.worktreePath && (stage === 'local' || stage === 'closed');
  const explained = useRunExplanation(card.explains, language, explaining), [folded, setFolded] = useState(false), explainButton = useRef<HTMLButtonElement>(null);
  const [comparing, setComparing] = useState(false);
  const comparison = useRef<HTMLButtonElement>(null);
  const [details, setDetails] = useState(detailsOpen);
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState<string>(), b = blockPhrases.speak(language);
  const title = useId(), adoptButton = useRef<HTMLButtonElement>(null), takeBackButton = useRef<HTMLButtonElement>(null);
  const t = resultReviewText(language), d = resultDayText(language), f = feedCopy(language);
  const { test, reviewed, historicalReview, stale } = useResultChecks(card, projectId), outcome = cardOutcome(facts, stage);
  const missing = outcome.question ? [...outcome.open, outcome.question] : outcome.open;
  const run = result?.run, changes = run?.changes, work = run?.work;
  const cost = run && runCost(run);
  const count = changedFiles(facts);
  const committed = !!changes && changes.base !== changes.head;
  // The folder of the card shows its current work. Everything else is only in the history of Git.
  const inFolder = !!session?.worktreePath && ['review', 'queued', 'ready', 'blocked', 'checkFailed'].includes(stage) && !!count;
  // The adoption shows the same comparison itself.
  const comparable = item.source === 'local' && (inFolder || committed) && adoption !== 'open';
  const showDraft = comparable && inFolder && !adoption && !actions.onPreview && !pictures && !item.qaReportId &&
    (!item.superseded || !!review) && !session?.review && item.canOpenCard !== false && typeof window.studio.previewCardDiff === 'function';
  const memberDraft = remote?.expectedMemberId && item.source === 'team' && item.personId === remote.expectedMemberId &&
    item.state === 'finished' && !item.superseded && item.canOpenCard !== false && stage !== 'adopted' &&
    typeof teamRecord === 'object' && teamRecord.finished && !teamRecord.onHost && !teamRecord.moved && teamRecord.runId === item.runId ? teamRecord : undefined;
  const draftRun = memberDraft?.runId ?? (showDraft && !remote && session?.state === 'exited' && session.exitCode === 0 ? item.sessionId : undefined);
  const modelFiles = draftRun && typeof window.studio.resultModels === 'function'
    ? (memberDraft ? memberDraft.git?.files : files)?.filter(draftModelCandidate)
      .sort((a, b) => Number(standaloneModel(b)) - Number(standaloneModel(a))) : undefined;
  const limitedList = memberDraft ? memberDraft.git && memberDraft.git.fileCount > memberDraft.git.files.length
    : showDraft && (fileCount ?? 0) > (files?.length ?? 0);
  const draftActions = showDraft && <>
    <button type="button" className="secondary-button" onClick={viewDraft}><FileText size={16} aria-hidden />{t('viewDraft')}</button>
    {actions.onTryDraft && <button type="button" className="text-button" onClick={actions.onTryDraft}>
      <MessageCircle size={16} aria-hidden />{t('tryDraft')}</button>}
  </>;
  function viewDraft() {
    // Reuse the read-only comparison. Never enter adoption or run a configured test.
    flushSync(() => { setDetails(true); setComparing(true); });
    comparison.current?.focus({ preventScroll: true });
    comparison.current?.scrollIntoView?.({ block: 'start' });
  }
  const names = files?.slice(0, 8) ?? [];
  const told = !!notes && !notes.bare;
  const written = item.source === 'team' ? typeof teamRecord !== 'object' && item.detail ? <p className="result-quiet"><bdi>{item.detail}</bdi></p>
    : teamRecord && <TeamRunReport found={teamRecord} language={language} />
    : report && !(told && handoffText.test(report)) ? <ResultReport key={item.id} text={report} language={language} />
      : told ? null : <p className="result-quiet">{t('noReport')}</p>;
  const reportPart = written && <section><h4>{t('report')}</h4>{written}</section>;
  const cardLink = <button type="button" className="project-result-link" onClick={actions.onOpenCard}><bdi>{item.cardTitle}</bdi><ArrowUpRight size={15} aria-hidden /></button>;
  return <article className="result-detail" aria-labelledby={title}>
    <button type="button" className="text-button result-back" onClick={actions.onBack}><ArrowLeft size={16} aria-hidden />{d('back')}</button>
    <header>
      <h3 ref={headingRef} tabIndex={-1} id={title}>{outcome.sentence ? <bdi>{outcome.sentence}</bdi> : cardLink}</h3>
      <p className="result-facts">
        <span className="result-stage" data-stage={stage}><ResultStageIcon stage={stage} />{stageReason(card, language)}</span>
        {outcome.sentence && cardLink}
        <span><bdi>{item.agentName}</bdi></span>
        <Stamp at={item.at} language={language} />
      </p>
    </header>
    <div className="result-overview-actions">
      {adoptable && !adoption && !taking && <button type="button" className="primary-button" ref={adoptButton} onClick={() => setAdoption('open')}><GitMerge size={16} aria-hidden />{t('adopt')}</button>}
      {adoptable && !adoption && !taking && actions.batch}
      {actions.onReceive && <button type="button" className="primary-button" onClick={actions.onReceive}><GitMerge size={16} aria-hidden />{t('adopt')}</button>}
      {actions.onPreview && <button type="button" className="secondary-button" onClick={actions.onPreview}>
        <PanelsTopLeft size={16} aria-hidden />{t('preview')}</button>}
      {card.explains && <ExplainButton state={explained} open={explained.there && !folded} onOpen={open => setFolded(!open)} language={language} cardTitle={item.cardTitle} buttonRef={explainButton} />}
      {actions.onCheck && <button className="text-button result-check" type="button" onClick={actions.onCheck} aria-description={item.cardTitle}>
        <FileText size={16} aria-hidden />{f('checks')}</button>}
      {actions.onRevise && <button type="button" className="text-button result-revise" aria-description={item.cardTitle} onClick={actions.onRevise}>
        <MessageCircle size={16} aria-hidden />{d(['failed', 'stopped', 'unchanged'].includes(stage) ? 'message' : 'revise')}</button>}
      {!taking && !adoption && actions.next}
      {!taking && (inProject || actions.onTakeBack) && <TakeBackButton buttonRef={takeBackButton} onClick={actions.onTakeBack ?? (() => { setAdoption(null); setTaking('asked'); })} />}
      {block && !taking && hasBlocks() && keepable(stage, item.source === 'team') && <button type="button" className="text-button" aria-haspopup="dialog" aria-description={item.cardTitle} onClick={() => { setSaved(undefined); setSaving(true); }}>
        <Blocks size={16} aria-hidden />{b('Als Baustein speichern')}</button>}
    </div>
    {draftRun && modelFiles?.length
      ? <DraftModel key={JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId, item.cardId, draftRun, modelFiles])}
        scope={{ projectId, remote }} cardId={item.cardId} runId={draftRun} files={modelFiles} language={language} canRevise={!!actions.onRevise}>{draftActions}</DraftModel>
      : showDraft && <section className="result-draft">
        <p className="result-quiet">{t('draftHint')}</p>
        <div className="result-overview-actions">{draftActions}</div>
      </section>}
    {limitedList && <p className="result-quiet">{t('draftFileLimit')}</p>}
    {saved && <p role="status" className="result-quiet">{b('„{0}“ ist gespeichert. Auf einer Karte reicht ab jetzt: Nimm meinen Baustein „{0}“.', saved)}</p>}
    {saving && <SaveBlock {...block} card={{ id: item.cardId, title: item.cardTitle }} about={outcome.sentence ?? undefined} onClose={() => setSaving(false)} onSaved={({ name }) => { setSaving(false); setSaved(name); }} />}
    {(taking || offered) && <TakeBack target={{ projectId, cardId: item.cardId }} offer={!taking} onOpenCard={actions.onOther} onClose={() => { flushSync(() => setTaking(undefined)); takeBackButton.current?.focus(); }}
      onDone={() => { setTaking('taken'); actions.onAdopted(); }} />}
    {adoption && <ResultAdoption projectId={projectId} cardId={item.cardId} language={language} showCode={details} onCard={actions.onWorktree && (() => actions.onWorktree!())} onDraft={actions.onWorktree}
      onCancel={() => { flushSync(() => setAdoption(null)); adoptButton.current?.focus(); }} onAdopted={() => { setAdoption('done'); actions.onAdopted(); }} />}
    {(adoption === 'done' || taking === 'taken') && <GitUpload scope={{ projectId }} fresh />}
    {explained.there && !folded && <RunExplanation state={explained} language={language} onLeave={() => explainButton.current?.focus()} />}
    {pictures && <RunPictures pictures={pictures} language={language} />}
    {outcome.points.length > 0 && <section>
      <h4>{d('news')}<span>{d('according', item.agentName)}</span></h4>
      <OutcomeList lines={outcome.points} />
    </section>}
    {missing.length > 0 && <section>
      <h4>{d('open')}<span>{d('according', item.agentName)}</span></h4>
      <OutcomeList lines={missing} />
    </section>}
    <dl className="result-evidence">
      <dt>{d('runMessage')}</dt>
      <dd>{notes || report ? <bdi>{item.agentName}</bdi> : d('noRecord')}</dd>
      <dt>{d('change')}</dt>
      <dd>{count === null ? d('noRecord') : count ? countText('files', count, language) : d('noChange')}
        {changes?.mixed ? ' · ' + d('mixedChanges') : null}{result?.earlier ? ' · ' + d('earlierChanges') : null}</dd>
      {review && <><dt>{d('review')}</dt><dd className="result-proofs"><ReviewStamp review={review} language={language} /></dd></>}
      <dt>{d('functionCheck')}</dt>
      <dd className="result-proofs">{test ? <TestStamp test={test} language={language} />
        : d(stale ? 'retest' : test === null && item.source === 'local' ? 'noTest' : 'unavailable')}</dd>
      <dt>{d('preview')}</dt>
      <dd>{pictures ? d(stale || pictures.after.source === 'page' ? 'unboundPicture' : 'captured') : item.source === 'local' && item.qaReportId ? d('looked') : d('noRecord')}</dd>
      <dt>{d('acceptance')}</dt>
      <dd>{d(reviewed ? 'reviewedChange' : historicalReview ? 'earlierReview' : 'noAcceptance')}</dd>
    </dl>
    {proof && proof.sessionId === item.sessionId && card.proof && !proof.outdated && <section>
      <h4>{points('Fertig, wenn')}<span>{points('Fundstellen für {0} von {1}', card.proof.shown, card.proof.of)}</span></h4>
      <ProofList points={proof.points} />
    </section>}
    {!told && reportPart}
    {review?.report && <section>
      <h4>{d('review')}<span>{d('according', review.agentName)}</span></h4>
      <ResultReport key={review.at} text={review.report} language={language} />
    </section>}
    <details className="result-technical" open={details} onToggle={event => { const { open } = event.currentTarget; if (open !== details) { setDetails(open); keepDetails(open); } }}>
      <summary>{d('details')}</summary>
      <p className="result-facts">
        {provider !== item.agentName && <span>{provider}</span>}
        {run?.time?.activeMs != null && <span>{displayDuration(formatUsageDuration(run.time.activeMs), language)}</span>}
        {cost && <span title={t(cost.reported ? 'reported' : 'estimated')}>{money(cost.usd, language)} <small>{t(cost.reported ? 'reported' : 'estimated')}</small></span>}
        {work && work.commands > 0 && <span>{countText('commands', work.commands, language)}</span>}
        {work && work.fileChanges > 0 && <span>{countText('edits', work.fileChanges, language)}</span>}
      </p>
      {comparable && <div><button ref={comparison} type="button" className="secondary-button result-compare" aria-expanded={comparing} onClick={() => setComparing(!comparing)}>
        <GitCompare size={16} aria-hidden />{t(comparing ? 'hideChanges' : 'view')}</button>
        {comparing && <div className="result-changes">{inFolder ? <ReviewDiffPanel cardId={item.cardId} projectId={projectId} />
          : <RunChanges projectId={projectId} sessionId={result?.earlier ?? item.sessionId!} language={language} />}</div>}</div>}
      {told && reportPart}
      {!teamRecord && told && (['use', 'checked'] as const).map(part => notes.notes[part] && <section key={part}><h4>{d(part)}</h4><p className="result-note"><bdi>{notes.notes[part]}</bdi></p></section>)}
      {!!result?.commits?.length && <section>
        <h4>{t('commits')}<span>{result.commitCount}</span></h4>
        <ul className="result-commits">{result.commits.map(({ commit, subject }) =>
          <li key={commit}><code title={commit}>{commit.slice(0, 8)}</code><bdi>{subject}</bdi></li>)}</ul>
      </section>}
      {!!count && <section>
        <h4>{t('files')}<span>{count}</span>
          {changes?.added != null && changes.removed != null && <LineCounts added={changes.added} removed={changes.removed} language={language} />}</h4>
        {names.length > 0 && <ul className="result-file-names">{names.map(file => <li key={file}><code><bdi>{file}</bdi></code></li>)}
          {(fileCount ?? files!.length) > names.length && <li>+{(fileCount ?? files!.length) - names.length}</li>}</ul>}
        {changes?.open && !adoptable && adoption !== 'done' && <p className="result-quiet">{t('uncommitted')}</p>}
        {changes?.mixed && <p className="result-quiet">{t('mixed')}</p>}
      </section>}
      {children(test)}
    </details>
  </article>;
}
