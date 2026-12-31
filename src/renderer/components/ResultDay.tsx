import { useEffect, useState, type ReactNode } from 'react';
import { CircleAlert, CircleHelp, Clock, FlaskConical, Globe2, MapPin, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { AgentFeedItem } from '../agent-feed-types';
import type { LanguagePreference } from '../language';
import { asksTeam, dayEntries, inPeriod, resultPeriods, type DayEntry, type DayGroup, type ResultPeriod } from '../result-day';
import { canAdopt, type ResultStage, type WorkReview } from '../result-review';
import { formatUsageDuration } from '../usage-data';
import type { ResultCard, useResultCards } from '../use-result-cards';
import { displayDuration } from './activity-language';
import { reportTeaser } from './agent-feed-copy';
import { FilterChoice, FilterMenu } from './FilterMenu';
import { ListGlide } from './ListGlide';
import { Stamp } from './ResultActivity';
import { pointProofText } from './point-proof-language';
import { SmallPictures } from './ResultPictures';
import { ResultStageIcon } from './ResultStageIcon';
import { heldRunLabel } from './UsageLimit';
import { daySentence, periodText, reasonText, resultDayText, sectionText } from './result-day-language';
import { resultReviewText } from './result-review-language';
import { explanationText } from './run-explanation-language';
import { useCardTest, type CardTestResult } from './use-card-test';
import './result-day.css';

export interface ResultDayActions {
  /** Shows everything about this card, with the adoption already open if that was the click. */
  onOpen: (cardId: string, adopt?: boolean) => void;
  /** Shows the same and asks an agent right away to put it into plain words. */
  onExplain: (cardId: string) => void;
  /** With a request the card opens at exactly this one. */
  onOpenCard: (cardId: string, requestId?: string) => void;
  onQuestion?: (id: string) => void;
  onRevise?: (item: AgentFeedItem) => void;
  mayRevise: (item: AgentFeedItem) => boolean;
  batch?: ReactNode;
  mayAdopt: boolean;
}
interface Shared { language: LanguagePreference; actions: ResultDayActions }

const FIRST: Record<DayGroup, number> = { needs: 5, others: 4, running: 6, done: 8 };

/** Counts again once a minute, so "for 6 min" and the turn of the day stay true. */
function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) setNow(new Date()); }, 60_000);
    const show = () => { if (!document.hidden) setNow(new Date()); };
    document.addEventListener('visibilitychange', show);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', show); };
  }, []);
  return now;
}

const testWords = { running: 'testRuns', passed: 'testPassed', failed: 'testFailed' } as const;
const cardWords = { running: 'cardTestRuns', passed: 'cardTestPassed', failed: 'cardTestFailed' } as const;

export function testDescription(test: CardTestResult, language: LanguagePreference): string {
  const t = resultDayText(language);
  if (test.historical) return t(test.state === 'passed' ? 'earlierPass' : test.state === 'failed' ? 'earlierFailure' : 'uncertainTest');
  return test.cardOnly && test.current ? `${t(cardWords[test.state])}. ${t('runVersionUnknown')}` : t(testWords[test.state]);
}
/** A test must still match this work before its result can be shown as current. */
export function TestStamp({ test, language }: { test: CardTestResult; language: LanguagePreference }) {
  const t = resultDayText(language);
  const known = test.current === true;
  return <span className="result-proof" data-state={known && !(test.cardOnly && test.state === 'passed') ? test.state : 'unknown'}><FlaskConical size={15} aria-hidden />
    {known || test.historical ? testDescription(test, language) : t(test.current === false ? 'retest' : 'uncertainTest')}</span>;
}

const verdicts = { released: ['reviewReleased', 'passed'], refused: ['reviewRefused', 'failed'], open: ['reviewOpen', 'unknown'] } as const;
/** What another agent said after reading the work. It is a judgement, not a test. */
export function ReviewStamp({ review: { verdict, agentName }, language }: { review: WorkReview; language: LanguagePreference }) {
  const [text, state] = verdicts[verdict], Icon = verdict === 'released' ? ShieldCheck : ShieldAlert;
  return <span className="result-proof" data-state={state}><Icon size={15} aria-hidden /><bdi>{resultDayText(language)(text, agentName)}</bdi></span>;
}

export function Proofs({ card: { row: { item }, facts: { review }, proof }, test, language }: { card: ResultCard; test?: CardTestResult | null; language: LanguagePreference }) {
  const t = resultDayText(language), points = pointProofText.useText();
  const looked = item.source === 'local' && !!item.qaReportId && !item.checkFailed;
  return <>
    {review && <ReviewStamp review={review} language={language} />}
    {test && <TestStamp test={test} language={language} />}
    {looked && <span className="result-proof" data-state="source"><Globe2 size={15} aria-hidden />{t('looked')}</span>}
    {proof && <span className="result-proof" data-state="source"><MapPin size={15} aria-hidden />{points('Fundstellen für {0} von {1} {1|Punkt|Punkten}', proof.shown, proof.of)}</span>}
  </>;
}

/** Why a run is where it is. A member's run only has its own words, and a run at its limit says when it goes on. */
export function stageReason({ row: { item }, facts: { session }, stage }: ResultCard, language: LanguagePreference): string {
  if (item.source === 'team') return stage === 'review' ? reasonText(stage, language) : item.label;
  const held = session && heldRunLabel(language, session);
  return held ? [held, item.limit].filter(Boolean).join(language === 'zh-CN' ? '。' : '. ') : reasonText(stage, language);
}

export function OutcomeList({ lines, limit = Infinity }: { lines: string[]; limit?: number }) {
  const more = lines.length - limit;
  return <ul className="result-points">{lines.slice(0, limit).map((line, index) => <li key={index}><bdi>{line}</bdi></li>)}{more > 0 && <li>+{more}</li>}</ul>;
}

function Pictures({ card, language, open }: { card: ResultCard; language: LanguagePreference; open: () => void }) {
  const t = resultDayText(language), { pictures } = card;
  if (!pictures) return null;
  return <button type="button" className="result-day-pictures" onClick={open} aria-label={`${t('view')}: ${t(pictures.before ? 'compared' : 'now')}`}>
    <SmallPictures pictures={pictures} language={language} labels />
  </button>;
}

/** An agent goes on as soon as this person has answered. */
function Question({ id, at, item, language, actions }: { id: string; at: string; item: AgentFeedItem } & Shared) {
  const t = resultDayText(language);
  return <article><div>
    <h5 className="result-day-question"><CircleHelp size={18} aria-hidden /><bdi>{item.detail || item.label}</bdi></h5>
    <p className="result-day-meta"><span>{t('asks', item.agentName)}</span><bdi>{item.cardTitle}</bdi><Stamp at={at} language={language} /></p>
    <div className="result-day-actions">
      {actions.onQuestion && <button type="button" className="primary-button" aria-description={item.cardTitle} onClick={() => actions.onQuestion!(item.questionId!)}>{t('answer')}</button>}
      <button type="button" className="secondary-button" aria-description={item.cardTitle} onClick={() => actions.onOpenCard(id)}>{t('openCard')}</button>
    </div>
  </div></article>;
}

/** Nothing shows that this agent gets anywhere. It goes on as long as nobody stops it. */
function Stuck({ id, item, language, actions }: { id: string; item: AgentFeedItem } & Shared) {
  return <article><div>
    <h5 className="result-day-question"><CircleAlert size={18} aria-hidden /><bdi>{item.label}</bdi></h5>
    <p className="result-day-task"><bdi>{item.stuck!.text}</bdi></p>
    <p className="result-day-meta"><bdi>{item.cardTitle}</bdi><bdi>{item.agentName}</bdi></p>
    <div className="result-day-actions">
      <button type="button" className="primary-button" aria-description={item.cardTitle} onClick={() => actions.onOpenCard(id)}>{resultDayText(language)('openCard')}</button>
    </div>
  </div></article>;
}

/** Something is left to do here, by this person or by somebody else in the team. */
function Waiting({ entry: { id, group, at, outcome }, card, stage, projectId, language, actions }: { entry: DayEntry; card: ResultCard; stage: ResultStage; projectId: string } & Shared) {
  const { item, report } = card.row;
  const t = resultDayText(language), explain = explanationText(language), test = useCardTest(card, projectId);
  // After a failed test or a refusal the first step is a look, not the adoption.
  const adopt = group === 'needs' && actions.mayAdopt && !(test?.current && test.state === 'failed') && card.facts.review?.verdict !== 'refused' && canAdopt(card.facts, stage);
  // The card holds the comparison and the test of what a member handed over.
  const received = group === 'needs' && stage === 'review' ? card.facts.handedOver : undefined;
  // Without a sentence for others, the first line of the report is still the agent's own word.
  const teaser = !outcome.sentence && !outcome.points.length && report ? reportTeaser(report) : '';
  const broken = stage === 'failed' || stage === 'stopped' || stage === 'unchanged';
  const asks = asksTeam(card);
  return <article>
    <div>
      <h5><bdi>{outcome.sentence ?? item.cardTitle}</bdi></h5>
      <p className="result-day-meta">{outcome.sentence && <bdi>{item.cardTitle}</bdi>}<bdi>{item.agentName}</bdi><Stamp at={at} language={language} /></p>
      {teaser && <p className="result-day-teaser"><bdi>{teaser}</bdi></p>}
      {outcome.points.length > 0 && <OutcomeList lines={outcome.points} limit={3} />}
      {outcome.open.length > 0 && <div className="result-day-open"><b>{t('open')}</b><OutcomeList lines={outcome.open} limit={3} /></div>}
      {asks && <p className="result-day-asked"><bdi>{outcome.question}</bdi></p>}
      <p className="result-day-state"><span>{asks ? <CircleHelp size={16} aria-hidden /> : <ResultStageIcon stage={stage} />}{asks ? t('asksTeam') : stageReason(card, language)}</span><Proofs card={card} test={test} language={language} /></p>
    </div>
    <Pictures card={card} language={language} open={() => actions.onOpen(id)} />
    <div className="result-day-actions">
      {(adopt || received) && <button type="button" className="primary-button" aria-description={item.cardTitle}
        onClick={() => received ? actions.onOpenCard(id, received.transferId) : actions.onOpen(id, true)}>{t('adopt')}</button>}
      <button type="button" className="secondary-button" aria-description={item.cardTitle} onClick={() => actions.onOpen(id)}>{t('view')}</button>
      {card.explains && <button type="button" className="text-button" title={explain('cost')} aria-description={`${item.cardTitle}. ${explain('cost')}`} onClick={() => actions.onExplain(id)}>{explain('explain')}</button>}
      {actions.onRevise && actions.mayRevise(item) && <button type="button" className="text-button" aria-description={item.cardTitle} onClick={() => actions.onRevise!(item)}>
        {t(broken ? 'message' : 'revise')}</button>}
    </div>
  </article>;
}

function Running({ id, item, card, now, task, language, actions }: { id: string; item: AgentFeedItem; card?: ResultCard; now: Date; task?: string } & Shared) {
  const since = displayDuration(formatUsageDuration(Math.max(60_000, now.getTime() - Date.parse(item.at))), language);
  return <button type="button" className="result-day-row" onClick={() => actions.onOpenCard(id)}>
    {card?.facts.session?.limitWait ? <Clock size={16} aria-hidden /> : <span className="result-agent-working" aria-hidden />}
    <span><b><bdi>{item.cardTitle}</bdi></b>
      {task && <span className="result-day-task"><bdi>{task}</bdi></span>}
      <span className="result-day-meta">{card ? stageReason(card, language) : item.starting ? item.label : resultDayText(language)('works', item.agentName, since)}</span></span>
  </button>;
}

function Finished({ entry, language, actions }: { entry: DayEntry } & Shared) {
  const { id, at, title, row, stage, outcome } = entry, pictures = entry.card?.pictures, refused = entry.card?.facts.handedOver?.decision === 'declined';
  // Without a run there is nothing more to show than the card itself.
  return <button type="button" className="result-day-row" onClick={() => row ? actions.onOpen(id) : actions.onOpenCard(id)}>
    <ResultStageIcon stage={refused ? 'stopped' : stage!} />
    <span><b><bdi>{outcome.sentence ?? title}</bdi></b>
      {outcome.open.length > 0 && <span className="result-day-task">{resultDayText(language)('open')}: <bdi>{outcome.open.join(' ')}</bdi></span>}
      <span className="result-day-meta"><span>{refused ? resultDayText(language)('refused') : reasonText(stage!, language)} <Stamp at={at} language={language} /></span>{row && <bdi>{row.item.agentName}</bdi>}</span></span>
    {pictures && <span className="result-row-pictures"><SmallPictures pictures={pictures} language={language} /></span>}
  </button>;
}

/** The first look at the results: what is finished, what runs and what waits for this person. In whole sentences, for people who do not program. */
export function ResultDay({ source, projectId, language, me, team, since, waitingFor, actions, onList, onMore }: Shared & {
  source: ReturnType<typeof useResultCards>; projectId: string;
  /** This person in the team. */
  me?: string;
  team: boolean;
  /** The page was opened from the report about a pause that began then. */
  since?: number;
  /** Said instead of an empty page while a source has not answered. */
  waitingFor: ReactNode;
  onList: () => void; onMore?: () => void;
}) {
  const [period, setPeriod] = useState<ResultPeriod>(since === undefined ? 'today' : 'away');
  const [only, setOnly] = useState<DayGroup | null>(null);
  const [person, setPerson] = useState('');
  const [counts, setCounts] = useState(FIRST);
  const now = useMinute();
  const t = resultDayText(language);
  const all = dayEntries(source, me);
  const people = new Map(all.flatMap(({ person, row }) => person !== undefined && row ? [[person, person === (me ?? '') ? t('you') : row.item.agentName]] : []));
  // Somebody whose last card left the page must not keep it empty.
  const chosen = people.has(person) ? person : '';
  const entries = chosen ? all.filter(entry => entry.person === chosen) : all;
  const groups: Record<DayGroup, DayEntry[]> = { needs: [], others: [], running: [], done: [] };
  for (const entry of entries) if (entry.group !== 'done' || inPeriod(entry.at, period, now, since)) groups[entry.group].push(entry);
  const picked = only && groups[only].length ? only : null;
  // A look back is about what was finished. The rest is always about now.
  const shown: DayGroup[] = picked ? [picked] : period === 'today' || period === 'away' ? ['needs', 'others', 'running', 'done'] : ['done'];
  const sections = shown.filter(group => groups[group].length);
  const earlier = period === 'today' && !groups.done.length && !picked ? (['yesterday', 'week', 'all'] as const).flatMap(name => {
    const count = entries.filter(entry => entry.group === 'done' && inPeriod(entry.at, name, now)).length;
    return count ? [{ name, count }] : [];
  })[0] : undefined;

  if (!all.length) return <section className="result-day" aria-label={resultReviewText(language)('list')}>{waitingFor ?? <p className="result-quiet">{resultReviewText(language)('nothing')}</p>}</section>;
  // What waits gets the room. What runs and what is done stand beside it.
  const waits = (group: DayGroup) => group === 'needs' || group === 'others';
  const main = sections.filter(waits), side = sections.filter(group => !waits(group));
  const part = (group: DayGroup) => <section key={group} data-group={group}>
    <div className="result-day-heading">
      <h4 data-glide>{sectionText(group, period, language)}</h4>
      {group === 'needs' && actions.batch}
    </div>
    <ul>{groups[group].slice(0, counts[group]).map(entry => <li key={entry.id} data-glide data-card={entry.id}>
      {group === 'done' || !entry.row ? <Finished entry={entry} language={language} actions={actions} />
        : group === 'running' ? <Running id={entry.id} item={entry.row.item} card={entry.card} now={now} task={source.cards.get(entry.id)?.description.trim()} language={language} actions={actions} />
          : entry.card && entry.stage && !entry.row.item.questionId ? <Waiting entry={entry} card={entry.card} stage={entry.stage} projectId={projectId} language={language} actions={actions} />
            : entry.row.item.stuck ? <Stuck id={entry.id} item={entry.row.item} language={language} actions={actions} />
            : <Question id={entry.id} at={entry.at} item={entry.row.item} language={language} actions={actions} />}</li>)}</ul>
    {groups[group].length > counts[group] && <button type="button" className="text-button" onClick={() => { setCounts(before => ({ ...before, [group]: before[group] + 12 })); onMore?.(); }}>
      {t('more', String(Math.min(12, groups[group].length - counts[group])))}</button>}
  </section>;
  return <section className="result-day" aria-label={resultReviewText(language)('list')}>
    <ListGlide within=".result-day" on={JSON.stringify([shown, chosen, sections.map(group => groups[group].slice(0, counts[group]).map(entry => entry.id))])} />
    <header>
      <h3><span role="status">{daySentence(language, period, groups.done.length, groups.needs.length)}</span></h3>
      <div className="result-day-tools">
        {team && people.size > 1 && <>
          {chosen && <button type="button" className="active-filter" onClick={() => setPerson('')} aria-label={`${t('person')}: ${people.get(chosen)}. ${t('back')}`}><bdi><b>{people.get(chosen)}</b></bdi><X size={13} aria-hidden /></button>}
          <FilterMenu language={language} count={chosen ? 1 : 0}>
            <FilterChoice language={language} name={t('person')} label={t('person')} value={chosen} options={[...people].map(([value, name]) => ({ value, name }))} onChange={setPerson} />
          </FilterMenu>
        </>}
        <div className="result-day-periods" role="group" aria-label={t('look')}>{resultPeriods.filter(name => name !== 'away' || since !== undefined).map(name => <button key={name} type="button" aria-pressed={period === name}
          onClick={() => { setPeriod(name); setOnly(null); setCounts(FIRST); }}>{periodText(name, language)}</button>)}</div>
      </div>
    </header>
    <div className="result-day-numbers" role="group" aria-label={t('numbers')}>{(['done', 'running', 'needs'] as const).map(group =>
      <button key={group} type="button" data-group={group} aria-pressed={sections.length === 1 && shown.length === 1 && shown[0] === group} disabled={!groups[group].length}
        onClick={() => { if (shown.length === 1 && shown[0] === group) { setOnly(null); if (period !== 'away') setPeriod('today'); } else setOnly(group); }}>
        <b key={groups[group].length}>{groups[group].length}</b><span>{sectionText(group, period, language)}</span></button>)}</div>
    {waitingFor}
    <div className="result-day-sections">
      {main.length > 0 && <div>{main.map(part)}</div>}
      {(side.length > 0 || earlier) && <div>{side.map(part)}
        {earlier && <p className="result-day-earlier" data-glide><button type="button" className="text-button" onClick={() => setPeriod(earlier.name)}>
          {sectionText('done', earlier.name, language)}: {earlier.count}</button></p>}</div>}
    </div>
    <button type="button" className="text-button result-day-list" onClick={onList}>{t('list')}</button>
  </section>;
}
