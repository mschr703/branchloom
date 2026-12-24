import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ArrowUpRight, FileText, GitCompare, GitMerge, MessageCircle, PanelsTopLeft } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { canAdopt, changedFiles, type ResultFacts, type ResultStage } from '../result-review';
import { formatUsageDuration, runCost } from '../usage-data';
import { displayDuration } from './activity-language';
import { feedCopy } from './agent-feed-copy';
import { Stamp } from './ResultActivity';
import { ResultAdoption, RunChanges } from './ResultChanges';
import { ResultReport } from './ResultReport';
import { countText, resultReviewText, stageText } from './result-review-language';
import { ResultStageIcon } from './ResultStageIcon';
import { ReviewDiffPanel } from './ReviewDiffPanel';
import { money } from './usage-format';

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
  onPreview?: () => void;
  /** Adoption can also go on at the card, where the agent is. A draft waits there in the prompt. */
  onWorktree?: (draft?: string) => void;
  onAdopted: () => void;
  canAdopt: boolean;
}

/** One run in full: its own report, its recorded numbers, and only the steps that are possible now. */
export function ResultDetail({ facts, stage, projectId, language, actions, teamReport, children, headingRef }: {
  facts: ResultFacts; stage: ResultStage; projectId: string; language: LanguagePreference; actions: ResultDetailActions;
  /** Reads what a run of a member left on the team server. */
  teamReport?: ReactNode;
  /** Records that need the whole history, such as the check and an earlier run. */
  children: ReactNode; headingRef?: Ref<HTMLHeadingElement>;
}) {
  const [open, setOpen] = useState<'changes' | 'adopt' | null>(null);
  const [adopted, setAdopted] = useState(false);
  const title = useId(), adoptButton = useRef<HTMLButtonElement>(null);
  const t = resultReviewText(language), f = feedCopy(language);
  const { row: { item, provider, report, files, fileCount }, result, session } = facts;
  const run = result?.run, changes = run?.changes, work = run?.work;
  const cost = run && runCost(run);
  const count = changedFiles(facts);
  const committed = !!changes && changes.base !== changes.head;
  // The folder of the card shows its current work. Everything else is only in the history of Git.
  const inFolder = !!session?.worktreePath && ['review', 'queued', 'ready', 'blocked', 'checkFailed'].includes(stage) && !!count;
  const comparable = item.source === 'local' && (inFolder || committed);
  const adoptable = actions.canAdopt && canAdopt(facts, stage) && !adopted;
  const names = files?.slice(0, 8) ?? [];
  return <article className="result-detail" aria-labelledby={title}>
    <button type="button" className="text-button result-back" onClick={actions.onBack}><ArrowLeft size={16} aria-hidden />{t('back')}</button>
    <header>
      <h3 ref={headingRef} tabIndex={-1} id={title}><button type="button" className="project-result-link" onClick={actions.onOpenCard}>
        <bdi>{item.cardTitle}</bdi><ArrowUpRight size={15} aria-hidden /></button></h3>
      <p className="result-facts">
        <span className="result-stage" data-stage={stage}><ResultStageIcon stage={stage} />{stageText(stage, language)}</span>
        <span><bdi>{item.agentName}</bdi>{provider !== item.agentName && <> · {provider}</>}</span>
        <Stamp at={item.at} language={language} />
        {run?.time?.activeMs != null && <span>{displayDuration(formatUsageDuration(run.time.activeMs), language)}</span>}
        {cost && <span title={t(cost.reported ? 'reported' : 'estimated')}>{money(cost.usd, language)} <small>{t(cost.reported ? 'reported' : 'estimated')}</small></span>}
      </p>
    </header>
    <div className="result-overview-actions">
      {adoptable && open !== 'adopt' && <button type="button" className="primary-button" ref={adoptButton} onClick={() => setOpen('adopt')}><GitMerge size={16} aria-hidden />{t('adopt')}</button>}
      {comparable && (open !== 'adopt' || adopted) && <button type="button" className="secondary-button" aria-expanded={open === 'changes'}
        onClick={() => setOpen(open === 'changes' ? null : 'changes')}><GitCompare size={16} aria-hidden />{t('view')}</button>}
      {actions.onPreview && <button type="button" className="secondary-button" onClick={actions.onPreview}>
        <PanelsTopLeft size={16} aria-hidden />{t('preview')}</button>}
      {actions.onCheck && <button className="text-button result-check" type="button" onClick={actions.onCheck} aria-description={item.cardTitle}>
        <FileText size={16} aria-hidden />{f('checks')}</button>}
      {actions.onRevise && <button type="button" className="text-button result-revise" aria-description={item.cardTitle} onClick={actions.onRevise}>
        <MessageCircle size={16} aria-hidden />{f('revise')}</button>}
    </div>
    {open === 'adopt' && <ResultAdoption projectId={projectId} cardId={item.cardId} language={language} onCard={actions.onWorktree && (() => actions.onWorktree!())} onDraft={actions.onWorktree}
      onCancel={() => { flushSync(() => setOpen(null)); adoptButton.current?.focus(); }} onAdopted={() => { setAdopted(true); actions.onAdopted(); }} />}
    {open === 'changes' && comparable && <div className="result-changes">{inFolder ? <ReviewDiffPanel cardId={item.cardId} projectId={projectId} />
      : <RunChanges projectId={projectId} sessionId={item.sessionId!} language={language} />}</div>}
    <section>
      <h4>{t('report')}</h4>
      {teamReport ?? (report ? <ResultReport key={item.id} text={report} language={language} />
        : <p className="result-quiet">{item.source === 'team' && item.detail ? <bdi>{item.detail}</bdi> : t('noReport')}</p>)}
    </section>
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
      {changes?.open && !adoptable && !adopted && <p className="result-quiet">{t('uncommitted')}</p>}
      {changes?.mixed && <p className="result-quiet">{t('mixed')}</p>}
    </section>}
    {work && work.commands + work.fileChanges > 0 && <p className="result-quiet result-work">
      {[work.commands && countText('commands', work.commands, language), work.fileChanges && countText('edits', work.fileChanges, language)].filter(Boolean).join(' · ')}</p>}
    {children}
  </article>;
}
