import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { TeamIdeaList, TeamIdeaRow, TeamTrelloScope } from '../../shared/team-trello';
import { ideaPassages } from '../../shared/idea-split';
import { languageLocale } from '../language';
import { glideBlocks } from '../block-glide';
import { boardLabels } from '../board-language';
import { knownFilters, matchesKnown, type KnownFilter } from '../idea-filters';
import { groupIdeas, ideaGroupings, readIdeaSorting, saveIdeaSorting, type IdeaGrouping } from '../idea-groups';
import { useTeamProjectNews } from '../team-project-news';
import { useUiLanguage } from '../ui-language';
import { ActiveFilters } from './FilterMenu';
import { ideaFilters } from './IdeaFilters';
import { IdeaGroups } from './IdeaGroups';
import { IdeaTransferUndo } from './IdeaTransferUndo';
import { ListGlide } from './ListGlide';
import { useTeamIdeaOrder } from './TeamIdeaMove';
import { TeamIdeaDivide, TeamIdeaParts } from './TeamIdeaSplit';
import { ideasCopy } from './ideas-language';
import { ideaSplitText } from './idea-split-language';
import { planningText } from './project-planning-language';
import { teamKnowledgeText } from './team-knowledge-language';
import { teamTrelloText } from './team-trello-import-language';
import { readConfirmedProject } from './useTeamProjectRead';
import './team-idea-collection.css';

const PAGE = 24;
type Stage = 'open' | 'board' | 'all';
type Props = TeamTrelloScope & {
  /** Changes after an import, a transfer or a refresh of the page. The list then loads again and keeps its filters. */
  version?: string;
  /** Only for whoever may release plans. Right after a transfer the way back also stands above the open ideas. */
  undo?: { justTransferred: boolean; disabled: boolean; onBusy(busy: boolean): void; onUndone(): void };
  /** Open ideas for the next planning, or undefined while nobody is choosing. Only for whoever may take ideas to the board. */
  choice?: { ids?: string[]; set: Dispatch<SetStateAction<string[] | undefined>> };
  onOpenCard?: (cardId: string) => void;
};

/** The collected Trello cards are the shared backlog. Reading them never plans, moves or starts anything. */
export function TeamIdeaCollection({ workspaceId, projectId, expectedMemberId, version, undo, choice, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = ideasCopy[language], trello = teamTrelloText(language), common = teamKnowledgeText(language);
  const locale = languageLocale(language);
  const [result, setResult] = useState<{ list?: TeamIdeaList; failed?: true }>();
  const [epoch, setEpoch] = useState(0);
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<Stage>('open');
  const [source, setSource] = useState('all');
  const [known, setKnown] = useState<KnownFilter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [sorting, setSorting] = useState(() => readIdeaSorting(projectId));
  const [arranging, setArranging] = useState(false);
  const [lost, setLost] = useState(false);
  const [dividing, setDividing] = useState<string>();
  const [done, setDone] = useState<'done' | 'undone'>();
  /** The idea that gets the focus as soon as the list shows it. */
  const next = useRef<string>(undefined);
  /** Two reads can overlap. An older answer never replaces a newer one. */
  const reads = useRef({ asked: 0, shown: 0 });
  async function load(quiet?: true) {
    if (typeof window.studio.teamIdeas !== 'function') return;
    const read = ++reads.current.asked, before = order.changes();
    try {
      const { data } = await readConfirmedProject({ workspaceId, projectId, expectedMemberId }, scope => window.studio.teamIdeas(scope));
      if (read <= reads.current.shown || before !== order.changes()) return;
      reads.current.shown = read;
      setResult({ list: data });
    } catch { if (!quiet && read > reads.current.shown) setResult({ failed: true }); }
  }
  // Nobody asked for a look in the background, so a failed one changes nothing. The page around the list keeps checking the access.
  useTeamProjectNews(workspaceId, projectId, () => void load(true));
  useEffect(() => {
    void load();
    return () => { reads.current.shown = reads.current.asked; };
  }, [workspaceId, projectId, expectedMemberId, version, epoch]);

  const list = result?.list, ideas = list?.ideas ?? [];
  // A divided original lives on in its parts. It is neither open nor on the board.
  const stageOf = (idea: TeamIdeaRow): Stage => idea.split?.role === 'source' ? 'all' : idea.taken ? 'board' : 'open';
  const shownIn = (idea: TeamIdeaRow, value: Stage) => value === 'all' || stageOf(idea) === value;
  const lists = useMemo(() => {
    const counts = new Map<string, number>();
    for (const idea of ideas) if (idea.list) counts.set(idea.list, (counts.get(idea.list) ?? 0) + (shownIn(idea, stage) ? 1 : 0));
    return [...counts].sort(([a], [b]) => a.localeCompare(b, locale));
  }, [list, stage, locale]);
  const p = planningText(language, true);
  // Whatever is on the board carries its own fields. The private choices only concern ideas that are still open.
  const knownOptions = useMemo(() => stage === 'board' ? undefined : knownFilters(ideas, idea => shownIn(idea, stage), known, locale), [list, stage, known, locale]);
  const term = query.trim().toLowerCase();
  const hits = ideas.filter(idea => shownIn(idea, stage) && (source === 'all' || 'list:' + idea.list === source) && matchesKnown(idea, knownOptions ? known : 'all') &&
    (!term || [idea.title, idea.excerpt].some(text => text?.toLowerCase().includes(term))));
  const groupings = useMemo(() => ideaGroupings(ideas).filter(by => by === 'list' || stage !== 'board'), [list, stage]);
  const reload = () => setEpoch(value => value + 1);
  const order = useTeamIdeaOrder({ shown: hits, send: (ideaId, targetId, after) => window.studio.orderTeamIdea({ workspaceId, projectId, expectedMemberId, ideaId, targetId, after }),
    onMove(place, index) {
      setLost(false);
      setResult(current => current?.list ? { list: { ...current.list, ideas: place(current.list.ideas) } } : current);
      setLimit(value => Math.max(value, index + 1));
    },
    onLost() { setLost(true); reload(); } });
  // Only open ideas wait for a decision. The board has its own order.
  const editing = hits.some(idea => idea.id === dividing);
  const picked = useMemo(() => choice?.ids && new Set(choice.ids), [choice?.ids]), choosing = !!picked;
  const mayArrange = !!list?.arrange && stage === 'open' && !editing && !choosing && (arranging || hits.length > 1), active = mayArrange && arranging;
  const pickable = choosing ? hits.filter(idea => stageOf(idea) === 'open') : [], chosen = pickable.filter(idea => picked!.has(idea.id)).length;
  function pick(targets: TeamIdeaRow[], on: boolean) {
    const ids = new Set(targets.map(idea => idea.id));
    choice?.set(current => [...(current ?? []).filter(id => !ids.has(id)), ...on ? ids : []]);
  }
  // Somebody else may have taken or divided a chosen idea in the meantime.
  useEffect(() => {
    if (!list) return;
    const open = new Set(list.ideas.filter(idea => stageOf(idea) === 'open').map(idea => idea.id));
    choice?.set(current => current?.every(id => open.has(id)) ? current : current?.filter(id => open.has(id)));
  }, [list]);
  /** The button that was pressed is gone. Continue where the choice begins or ended. */
  const start = useRef<HTMLButtonElement>(null), every = useRef<HTMLInputElement>(null), wasChoosing = useRef(choosing);
  useLayoutEffect(() => {
    if (wasChoosing.current === choosing) return;
    wasChoosing.current = choosing;
    (choosing ? every : start).current?.focus();
  }, [choosing]);
  const filters = ideaFilters({ language, source, sources: lists.map(([name, count]) => ({ value: 'list:' + name, name, count })), known, options: knownOptions,
    onSource(value) { setSource(value); setLimit(PAGE); }, onKnown(value) { setKnown(value); setLimit(PAGE); } });
  // Arranging needs the one order that the whole team shares.
  const by = active || sorting === 'own' ? undefined : groupings.find(item => item === sorting) ?? groupings.find(item => item === 'list');
  const groups = useMemo(() => by && groupIdeas(hits, by, ideas), [by, list, query, stage, source, known]);
  const groupingName: Record<IdeaGrouping, string> = { list: t.byList, kind: t.type, priority: boardLabels(language)('priority') };
  const groupName = (key: string) => by === 'list' ? key || t.noList : by === 'kind' ? key ? p(key as 'task') : t.unsorted : key ? boardLabels(language)(key as 'high') : t.noPriority;
  function showAll(value: Stage) { setStage(value); setSource('all'); setKnown('all'); setQuery(''); setLimit(PAGE); }
  function show(id: string, value: Stage) { next.current = id; showAll(value); }
  useLayoutEffect(() => {
    if (groups) return;
    const index = next.current ? hits.findIndex(idea => idea.id === next.current) : -1;
    if (index < 0) return;
    if (index >= limit) return setLimit(index + 1);
    next.current = undefined;
    const item = order.list.current?.children[index] as HTMLElement | undefined;
    (item?.querySelector<HTMLElement>('button[data-open]') ?? item)?.focus();
  });
  /** The parts stand where the original was. No filter may hide the result. */
  const split = async (ideaId: string, parts: Pick<Parameters<typeof window.studio.splitTeamIdea>[0], 'task' | 'rule'>) => {
    const { ruleId } = await window.studio.splitTeamIdea({ workspaceId, projectId, expectedMemberId, ideaId, ...parts });
    setDividing(undefined); setDone('done'); show(ruleId, 'open'); reload();
  };
  const reunite = async (ideaId: string) => {
    await window.studio.undoTeamIdeaSplit({ workspaceId, projectId, expectedMemberId, ideaId });
    setDone('undone'); show(ideaId, 'open'); reload();
  };

  if (result?.failed) return <section className="team-ideas" aria-label={trello('collection')}><p role="alert">{trello('listGone')}{' '}
    <button type="button" className="text-button" onClick={reload}>{t.retry}</button></p></section>;
  const wayBack = result && undo && (stage === 'board' || undo.justTransferred && stage === 'open' || !ideas.length) &&
    <IdeaTransferUndo key={stage} projectId={projectId} team={{ workspaceId, expectedMemberId }} language={language} ideas={version} disabled={undo.disabled}
      onBusy={undo.onBusy} onUndone={async () => undo.onUndone()} onOpenCard={cardId => onOpenCard?.(cardId)}
      onShowOpen={stage === 'open' ? undefined : () => showAll('open')} />;
  if (!list) return wayBack || null;
  // Somebody else may share or take ideas while the page is open.
  const glide = <ListGlide on={ideas.map(idea => idea.id + Number(idea.taken)).join()} within=".team-ideas" />;
  const again = <button type="button" className="icon-button" onClick={reload} aria-label={common('refresh')} title={common('refresh')}><RefreshCw size={15} aria-hidden /></button>;
  if (!ideas.length) return <section className="team-ideas" aria-label={trello('collection')}>{glide}
    <header><h2>{trello('collection')}</h2>{again}</header>
    <p>{trello('noneYet')}</p>
    {wayBack}
  </section>;
  const block = (idea: TeamIdeaRow) => <TeamIdea key={idea.id} idea={idea} scope={{ workspaceId, projectId, expectedMemberId }} locale={locale} onOpenCard={onOpenCard} listed={by === 'list'}
    pick={picked && <label className="team-idea-pick">{stageOf(idea) === 'open' && <input type="checkbox" checked={picked.has(idea.id)}
      aria-label={t.select + ' · ' + idea.title} onChange={event => pick([idea], event.target.checked)} />}</label>}
    {...(active && { row: order.row(idea), controls: order.controls(idea) })}
    parts={idea.split && <TeamIdeaParts split={idea.split} find={id => ideas.find(item => item.id === id)} onShow={item => show(item.id, stageOf(item))} onUndo={() => reunite(idea.id)} onFailed={reload} />}
    {...(list.divide && !active && !choosing && !idea.taken && !idea.split && { divide: { editing: idea.id === dividing, onFailed: reload, onSplit: parts => split(idea.id, parts),
      onEditing(value) { setDone(undefined); setDividing(value ? idea.id : undefined); } } })} />;
  return <section className="team-ideas" aria-label={trello('collection')}>{glide}
    <header>
      <h2>{trello('collection')} <span>{ideas.length}</span></h2>
      {choice && !choosing && stage === 'open' && !editing && !active && hits.length > 0 &&
        <button type="button" ref={start} className="text-button team-idea-start" onClick={() => choice.set([])}>{t.select}</button>}
      {mayArrange && <button type="button" className="text-button team-idea-arrange" onClick={() => { setArranging(!active); setLost(false); }}>
        {trello(active ? 'arranged' : 'arrange')}</button>}
      {again}
    </header>
    <div className="team-idea-filter">
      <input type="search" value={query} aria-label={trello('searchIdeas')} placeholder={trello('searchIdeas')}
        onChange={event => { setQuery(event.target.value); setLimit(PAGE); }} />
      {filters.menu}
      {groupings.length > 0 && !active && <label>{t.order} <select className="idea-grouping" aria-label={t.order} value={by ?? 'own'}
        onChange={event => { setSorting(event.target.value); saveIdeaSorting(projectId, event.target.value); setLimit(PAGE); }}>
        {groupings.map(value => <option key={value} value={value}>{groupingName[value]}</option>)}
        <option value="own">{t.ownOrder}</option>
      </select></label>}
    </div>
    {(filters.active.length > 0 || term) && <ActiveFilters language={language} count={hits.length} active={filters.active}
      reset={() => { setSource('all'); setKnown('all'); setQuery(''); setLimit(PAGE); }} />}
    <div className="ideas-stage-filter" role="group" aria-label={common('status')}>
      {([['open', t.open], ['board', t.inBoard], ['all', t.all]] as const).map(([value, name]) =>
        <button key={value} type="button" className={stage === value ? 'active' : ''} aria-pressed={stage === value}
          onClick={() => { setStage(value); setLimit(PAGE); }}>{name} <span>{ideas.filter(idea => shownIn(idea, value)).length}</span></button>)}
    </div>
    {wayBack}
    {knownOptions && <small className="team-idea-rule">{trello('ownReview')}</small>}
    {!list.texts && <small className="team-idea-rule">{trello('textsFor')}</small>}
    {active && <small className="team-idea-rule">{trello('orderFor')}</small>}
    {lost && <p role="alert" className="team-idea-lost">{trello('orderLost')}</p>}
    <p className="sr-only" aria-live="polite">{active ? order.placed : done && ideaSplitText(language, true)(done)}</p>
    {pickable.length > 0 && <label className="team-idea-every"><input type="checkbox" checked={chosen === pickable.length}
      ref={field => { every.current = field; if (field) field.indeterminate = chosen > 0 && chosen < pickable.length; }}
      onChange={event => pick(pickable, event.target.checked)} />{p('selectResults')} <span>{pickable.length}</span></label>}
    {!hits.length ? <p role="status">{t.noMatches}</p> : groups ? <IdeaGroups key={by} groups={groups} name={groupName} next={next} className={choosing ? 'choosing' : undefined}>{block}</IdeaGroups>
      : <div className="idea-group"><ul ref={order.list} className={active ? 'arranging' : 'idea-blocks' + (choosing ? ' choosing' : '')}>{hits.slice(0, limit).map(block)}</ul></div>}
    {!groups && hits.length > limit && <button type="button" className="text-button team-idea-more" onClick={() => setLimit(value => value + PAGE)}>
      {common('more')} <span>{hits.length - limit}</span></button>}
  </section>;
}

function TeamIdea({ idea, listed, scope, locale, onOpenCard, pick, row, controls, parts, divide }: { idea: TeamIdeaRow; /** The heading above already names the list. */ listed: boolean; scope: TeamTrelloScope; locale: string; onOpenCard?: Props['onOpenCard'];
  pick?: ReactNode; row?: ComponentProps<'li'>; controls?: ReactNode; parts?: ReactNode; divide?: Omit<ComponentProps<typeof TeamIdeaDivide>, 'title' | 'text'> }) {
  const language = useUiLanguage();
  const t = ideasCopy[language], trello = teamTrelloText(language);
  const { review } = idea;
  const known = review && [review.kind && planningText(language, true)(review.kind), review.area, review.priority && boardLabels(language)(review.priority)].filter(Boolean).join(' · ');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>();
  const ticket = useRef(0), item = useRef<HTMLLIElement>(null);
  const glide = (change: () => void) => glideBlocks(item.current?.closest('.team-ideas'), change);
  useEffect(() => () => { ++ticket.current; }, []);
  async function read() {
    const mine = ++ticket.current;
    setText(undefined);
    try {
      const { data } = await readConfirmedProject(scope, confirmed => window.studio.teamIdeaText({ ...confirmed, ideaId: idea.id }));
      if (mine === ticket.current) glide(() => setText(data.description));
    } catch { if (mine === ticket.current) glide(() => setText(null)); }
  }
  function toggle() {
    glide(() => {
      if (!open && typeof text !== 'string') void read();
      setOpen(value => !value);
    });
  }
  const Chevron = open ? ChevronDown : ChevronRight;
  const { cardId } = idea;
  // A short text is already complete in the row. Opening it only helps when it can be divided.
  const openable = idea.more || !!divide && ideaPassages(idea.excerpt ?? '').length > 1;
  return <li ref={item} tabIndex={-1} data-idea={idea.id} data-glide {...row} {...(open && openable && { 'data-wide': '' })}>
    {pick}
    <div className="team-idea-main">
      {openable ? <button type="button" data-open className="team-idea-title" aria-expanded={open} onClick={toggle}>
        <Chevron size={15} aria-hidden /><strong><bdi>{idea.title}</bdi></strong></button>
        : <div className="team-idea-title"><strong><bdi>{idea.title}</bdi></strong></div>}
      {known && <small className="team-idea-known"><bdi>{known}</bdi></small>}
      {!(open && openable) && idea.excerpt && <p><bdi>{idea.excerpt}</bdi></p>}
      {idea.hidden && <p title={trello('lockedWhy')}>{trello('locked')}</p>}
      {parts}
      {open && openable && (text === undefined ? <p role="status">{trello('textLoading')}</p>
        : text === null ? <p role="alert">{trello('textGone')} <button type="button" className="text-button" onClick={() => void read()}>{t.retry}</button></p>
          : <>{!divide?.editing && <div className="team-idea-text" tabIndex={0} role="region" aria-label={idea.title}>{text}</div>}
            {divide && <TeamIdeaDivide title={idea.title} text={text} {...divide} />}</>)}
    </div>
    <div className="team-idea-origin">
      <small>{[!listed && idea.list, idea.split?.role === 'source' ? ideaSplitText(language, true)('dividedShort') : idea.taken ? t.inBoard
        : (row || open && openable) && new Date(idea.collectedAt).toLocaleDateString(locale)].filter(Boolean).join(' · ')}</small>
      {cardId && onOpenCard && <button type="button" className="text-button" aria-label={t.cardLink.replace('{title}', () => idea.title)}
        onClick={() => onOpenCard(cardId)}>{t.openCard} <ArrowRight size={14} aria-hidden /></button>}
    </div>
    {controls}
  </li>;
}
