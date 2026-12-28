import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { MessageCircleQuestion, Search, SlidersHorizontal, X } from 'lucide-react';
import { atlasAlike, atlasAround, atlasGroups, atlasKinds, atlasWords, emptyAtlasFilter, filterAtlas, layoutAtlas, usualGrouping, type AtlasData, type AtlasFilter, type AtlasGroup, type AtlasNode } from '../knowledge-atlas';
import { agentTones, groupTones, readAtlasDisplay, saveAtlasDisplay, toneOf, toneOfKind, toneOfState, type AtlasDisplay, type AtlasTone } from '../knowledge-atlas-view';
import { netHubKinds, netHubs, netLinks, usualHubs, type NetHub, type NetHubKind } from '../knowledge-net';
import { searchAtlas, searchPlace } from '../knowledge-search';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { useNetLayout } from '../use-net-layout';
import { KnowledgeAtlasCanvas, type AtlasCanvasHandle } from './KnowledgeAtlasCanvas';
import { KnowledgeFacts, RelatedFacts, useFactMatches } from './KnowledgeFacts';
import { KnowledgeAtlasDetail } from './KnowledgeAtlasDetail';
import { KnowledgeNetCanvas } from './KnowledgeNetCanvas';
import { atlasText, colourName, detailName, groupingName, kindName, kindNames, stateName, type AtlasText } from './knowledge-atlas-language';
import { hubName, hubNames, netText } from './knowledge-net-language';
import { SettingSwitch } from './SettingRows';
import './knowledge-atlas.css';

/** What stays chosen while someone looks at a note and comes back. */
export interface AtlasSession { filter: AtlasFilter; query: string; selected: string | null; around: string | null }
const newSession: AtlasSession = { filter: emptyAtlasFilter, query: '', selected: null, around: null };
const noAlike: never[] = [], noHubs: NetHub[] = [];
const allHubKinds: ReadonlySet<NetHubKind> = new Set(netHubKinds);
/** A region of the map, or in the net the point that connects these sources. */
type Group = AtlasGroup & Partial<Pick<NetHub, 'kind' | 'direct'>>;
const groupsShown = 10, hitsShown = 5, hitsMore = 20;

// The same width as in the styles. Below it the details stand under the map.
const narrowWindow = () => typeof window === 'undefined' ? undefined : window.matchMedia?.('(max-width: 860px)');
const watchWidth = (notify: () => void) => { const media = narrowWindow(); media?.addEventListener?.('change', notify); return () => media?.removeEventListener?.('change', notify); };

/** The same content keeps the same object, so that a background refresh neither recalculates nor moves the map. */
function useSettled(data: AtlasData): AtlasData {
  const settled = useRef({ data, text: '' });
  return useMemo(() => {
    const text = JSON.stringify(data);
    if (settled.current.text !== text) settled.current = { data, text };
    return settled.current.data;
  }, [data]);
}

/** Tasks, runs and notes of a project as one map. It shows saved sources and relations and never asks a model. */
export function KnowledgeAtlas({ projectId, data: source, team = false, net = false, session, onOpenTask, onOpenRun, onOpenNote, onAsk }: {
  projectId: string; data: AtlasData; team?: boolean;
  /** Draws thin lines between points instead of regions around them. */
  net?: boolean; session?: RefObject<AtlasSession | null>;
  onOpenTask?: (id: string) => void; onOpenRun?: (id: string) => void; onOpenNote?: (id: string) => void;
  /** Puts the question into the chat with the manager. Sending stays with the person. */
  onAsk?: (question: string) => void;
}) {
  const language = useUiLanguage(), fieldId = useId();
  const t = (key: AtlasText, value?: string | number) => (net ? netText : atlasText)(language, key, value);
  const everything = useSettled(source);
  const [{ filter, query, selected, around }, setState] = useState<AtlasSession>(() => session?.current ?? newSession);
  const change = (next: Partial<AtlasSession>) => setState(old => ({ ...old, ...next }));
  useEffect(() => { if (session) session.current = { filter, query, selected, around }; }, [session, filter, query, selected, around]);
  const [display, setDisplay] = useState(() => readAtlasDisplay(projectId));
  const adjust = (next: Partial<AtlasDisplay>) => { const all = { ...display, ...next }; setDisplay(all); saveAtlasDisplay(projectId, all); };
  const [group, setGroup] = useState<string | null>(null);
  const [longList, setLongList] = useState(false);
  const [controls, setControls] = useState(false);
  const canvas = useRef<AtlasCanvasHandle>(null), details = useRef<HTMLElement>(null);
  const narrow = useSyncExternalStore(watchWidth, () => narrowWindow()?.matches === true, () => false);

  const words = useMemo(() => atlasWords(everything.nodes), [everything]);
  const allAlike = useMemo(() => atlasAlike(words), [words]);
  const grouping = useMemo(() => display.grouping ?? usualGrouping(everything, words), [display.grouping, everything, words]);
  const hubKinds = useMemo<ReadonlySet<NetHubKind>>(() => net ? display.hubs ? new Set(display.hubs) : usualHubs(everything) : new Set(), [net, display.hubs, everything]);
  // Whatever the filter hides, topics keep their name, colour and members of the whole project.
  const possibleHubs = useMemo(() => net ? netHubs(everything, words, allHubKinds, display.detail) : noHubs, [net, everything, words, display.detail]);
  const allGroups = useMemo<Group[]>(() => net ? netHubs(everything, words, hubKinds, display.detail) : atlasGroups(everything, words, grouping, display.detail), [net, everything, words, hubKinds, grouping, display.detail]);
  const allTones = useMemo(() => groupTones(allGroups.filter(item => item.kind !== 'person')), [allGroups]);
  const agents = useMemo(() => agentTones(everything), [everything]);
  // Minutes do not matter for a filter of days.
  const today = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const filtered = useMemo(() => filterAtlas(everything, filter, today), [everything, filter, today]);
  const root = around ? filtered.nodes.find(node => node.id === around) : undefined;
  const data = useMemo(() => root ? atlasAround(filtered, root.id, allAlike) : filtered, [filtered, root?.id, allAlike]);
  const { groups, alike, tones } = useMemo(() => {
    const shown = new Set(data.nodes.map(node => node.id)), alike = allAlike.filter(pair => shown.has(pair.from) && shown.has(pair.to));
    // Regions are named and coloured like in the whole project, whatever the filter hides.
    const groups = allGroups.flatMap((item): Group[] => { const members = item.members.filter(id => shown.has(id)); return members.length ? [{ ...item, members, ...(item.direct && { direct: item.direct.filter(id => shown.has(id)) }) }] : []; });
    const groupOf = new Map<string, AtlasTone | undefined>();
    for (const item of groups) for (const id of item.members) if (!groupOf.has(id)) groupOf.set(id, allTones.get(item.id));
    return { groups, alike, tones: new Map<string, AtlasTone>(data.nodes.map(node => [node.id, toneOf(node, display.colour, groupOf.get(node.id), agents)])) };
  }, [data, allGroups, display.colour, allAlike, allTones, agents]);
  const wide = narrow ? .9 : 1.7, hubs = net ? groups as NetHub[] : noHubs;
  const layout = useMemo(() => net ? null : layoutAtlas(data, groups, alike, wide), [net, data, groups, alike, wide]);
  const shownNet = useMemo(() => ({ data, hubs, links: netLinks(data, hubs, noAlike) }), [data, hubs]);
  const wholeNet = useMemo(() => {
    if (!net) return null;
    const data = filterAtlas(everything, { ...emptyAtlasFilter, archived: filter.archived }, 0), shown = new Set(data.nodes.map(node => node.id));
    const hubs = (allGroups as NetHub[]).flatMap(item => { const direct = item.direct.filter(id => shown.has(id)); return direct.length ? [{ ...item, direct }] : []; });
    return { data, hubs, links: netLinks(data, hubs, noAlike) };
  }, [net, everything, allGroups, filter.archived]);
  const kind = [...hubKinds, display.detail, wide, filter.archived].join(' ');
  const places = useNetLayout(wholeNet, shownNet, { kind, wide, alone: !!root });
  const lines = useMemo(() => display.alike ? netLinks(data, hubs, alike) : shownNet.links, [shownNet, display.alike, alike]);

  const node = selected ? data.nodes.find(item => item.id === selected) : undefined;
  const factHits = useFactMatches(everything.nodes.length ? query : undefined, data.nodes);
  const hits = useMemo(() => searchAtlas(data.nodes, query), [data, query]);
  const [longer, setLonger] = useState({ query: '', count: hitsShown });
  const count = longer.query === query ? longer.count : hitsShown;
  const listed = useMemo(() => hits.slice(0, count).map(hit => ({ hit, place: searchPlace(hit, query) })), [hits, count, query]);
  const list = useRef<HTMLUListElement>(null);
  // The button that asked for more moves away. The keyboard goes on at the first new result.
  useEffect(() => { if (longer.count > hitsShown) list.current?.querySelectorAll<HTMLElement>('button')[longer.count - hitsMore]?.focus(); }, [longer]);
  const near = useMemo(() => node ? [...data.links.filter(link => link.from === node.id || link.to === node.id), ...alike.filter(pair => pair.from === node.id || pair.to === node.id).map(({ from, to }) => ({ from, to, alike: true }))] : [], [data, alike, node?.id]);
  const lit = useMemo(() => node ? new Set([node.id, ...(net ? lines.filter(link => link.from === node.id || link.to === node.id) : near).flatMap(link => [link.from, link.to])]) : query.trim() ? new Set(hits.map(hit => hit.id))
    : group ? new Set([group, ...groups.find(item => item.id === group)?.members ?? []]) : null, [node?.id, net, lines, near, query, hits, group, groups]);

  const dates = useMemo(() => new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' }), [language]);
  const when = useCallback((date: string) => Number.isNaN(Date.parse(date)) ? '' : dates.format(new Date(date)), [dates]);
  const nameOf = useCallback((item: AtlasNode) => item.kind === 'run' ? [item.agent?.name || kindName(language, 'run'), when(item.date)].filter(Boolean).join(' · ') : item.title, [language, when]);
  const describe = useCallback((item: AtlasNode) => item.kind === 'run' ? [item.agent?.name, item.state && stateName(language, item.state), item.title].filter(Boolean).join(' · ') : `${kindName(language, item.kind)}: ${item.title}`, [language]);
  const regionName = (id: string, title: string) => id === 'rest' ? t((net ? !hubKinds.has('topic') && !hubKinds.has('words') : grouping === 'column') ? 'noColumn' : 'noGroup') : title;
  const describeHub = useCallback((hub: NetHub) => hub.kind === 'rest' ? '' : `${hubName(language, hub.kind)}: ${hub.title} (${hub.direct.length})`, [language]);
  const hubTones = useMemo(() => new Map<string, AtlasTone>(hubs.map(hub => [hub.id, hub.kind === 'person' || display.colour !== 'group' ? 'plain' : allTones.get(hub.id) ?? 'plain'])), [hubs, allTones, display.colour]);
  const light = (id: string) => { const next = group === id ? null : id; setGroup(next); change({ selected: null, query: '' }); return next; };
  const toggleHubs = (kind: NetHubKind) => { setGroup(null); adjust({ hubs: netHubKinds.filter(item => item === kind ? !hubKinds.has(item) : hubKinds.has(item)) }); };
  const select = (id: string | null, find = false) => { change({ selected: id }); if (id && find) canvas.current?.showNode(id); };
  useEffect(() => { if (node && narrow) details.current?.scrollIntoView?.({ block: 'nearest' }); }, [node?.id, narrow]);
  const toggleKind = (kind: AtlasNode['kind']) => { const kinds = atlasKinds.filter(item => item === kind ? !filter.kinds.includes(item) : filter.kinds.includes(item)); change({ filter: { ...filter, kinds } }); };

  const open = node && (node.kind === 'note' ? onOpenNote : node.kind === 'run' && !team ? onOpenRun : onOpenTask);
  const opened = node && (node.kind === 'run' && team ? node.parent?.slice('task:'.length) : node.source);
  const counts = new Map(atlasKinds.map(kind => [kind, everything.nodes.filter(item => item.kind === kind && (filter.archived || !item.archived)).length]));
  const states = (['running', 'exited', 'failed', 'stopped'] as const).filter(state => state === filter.state || everything.nodes.some(item => item.state === state));
  const changed = filter.kinds.length < atlasKinds.length || filter.days > 0 || filter.state !== 'all' || filter.archived;
  if (!everything.nodes.length) return factHits.length ? <KnowledgeFacts /> : <div className="feature-empty"><h3>{t('empty')}</h3><p>{t('emptyHint')}</p></div>;

  const choice = <T extends string | number>(label: string, value: T, options: ReadonlyArray<readonly [T, string]>, pick: (value: T) => void) => <label className="atlas-choice"><span>{label}</span>
    <select value={value} onChange={event => { const found = options.find(([item]) => String(item) === event.target.value); if (found) pick(found[0]); }}>{options.map(([item, name]) => <option key={item} value={item}>{name}</option>)}</select></label>;
  const block = (title: AtlasText, children: ReactNode) => <section aria-labelledby={`${fieldId}-${title}`}><h3 id={`${fieldId}-${title}`}>{t(title)}</h3>{children}</section>;
  // Members are named in the net itself. The list keeps to what a card is about.
  const topics = groups.filter(item => item.kind !== 'person');
  const legend: Array<[string, AtlasTone, string]> = display.colour === 'agent' ? [...agents.values()].slice(0, 9).map((agent, index) => [String(index), agent.tone, agent.name || kindName(language, 'run')])
    : display.colour === 'state' ? states.map(state => [state, toneOfState(state), stateName(language, state)]) : [];
  return <div className="knowledge-atlas" data-detail={node ? '' : undefined}>
    <div className="atlas-side" data-open={controls || undefined}>
      <div className="atlas-search" role="search">
        <label><Search size={16} aria-hidden="true" /><input type="search" value={query} aria-label={t('search')} placeholder={t('search')} maxLength={500} onChange={event => change({ query: event.target.value, selected: null })}
          onKeyDown={event => { if (event.key === 'Enter' && hits[0]) { event.preventDefault(); select(hits[0].id, true); } }} />
          {query && <button type="button" aria-label={t('clear')} title={t('clear')} onClick={() => change({ query: '' })}><X size={15} aria-hidden="true" /></button>}</label>
        <button type="button" className="secondary-button atlas-toggle" aria-expanded={controls} onClick={() => setControls(old => !old)}><SlidersHorizontal size={15} aria-hidden="true" />{t('controls')}</button>
        {query.trim() && <div className="atlas-hits">{!!hits.length || !factHits.length ? <p role="status">{hits.length ? t('hits', hits.length) : t('noHits')}</p> : null}
          <ul ref={list}>{listed.map(({ hit, place }) => <li key={hit.id}><button type="button" aria-current={hit.id === selected || undefined} onClick={() => select(hit.id, true)}>
            <i className="atlas-dot" data-kind={hit.kind} data-tone={tones.get(hit.id)} data-state={hit.state} aria-hidden="true" /><span>{nameOf(hit)}{place && <small>{place}</small>}</span></button></li>)}</ul>
          {hits.length > count && <button type="button" className="text-button" onClick={() => setLonger({ query, count: count + hitsMore })}>{t('more', Math.min(hitsMore, hits.length - count))}</button>}
          {!hits.length && changed && searchAtlas(everything.nodes, query).length > 0 && <button type="button" className="text-button" onClick={() => change({ filter: emptyAtlasFilter })}>{t('reset')}</button>}
          <RelatedFacts key={query} matches={factHits} />
          {onAsk && <button type="button" className="secondary-button" onClick={() => onAsk(query.trim())}><MessageCircleQuestion size={15} aria-hidden="true" />{t('ask')}</button>}</div>}
      </div>
      <div className="atlas-controls">
        {block('topics', <>
          {!net && choice(t('groupBy'), grouping, (['topic', 'words', 'column'] as const).map(item => [item, groupingName(language, item)] as const), next => { setGroup(null); adjust({ grouping: next }); })}
          {(net ? hubKinds.has('words') : grouping === 'words') && choice(t('detail'), display.detail, (['coarse', 'medium', 'fine'] as const).map(item => [item, detailName(language, item)] as const), next => { setGroup(null); adjust({ detail: next }); })}
          <ul className="atlas-groups">{(longList ? topics : topics.slice(0, groupsShown)).map(item => <li key={item.id}><button type="button" aria-pressed={group === item.id} onClick={() => {
            const next = light(item.id);
            if (next) canvas.current?.showRegion(next); else canvas.current?.showAll();
          }}><i className="atlas-dot" data-tone={allTones.get(item.id) ?? 'plain'} aria-hidden="true" /><span>{regionName(item.id, item.title)}</span><b>{(item.direct ?? item.members).length}</b></button></li>)}</ul>
          {!longList && topics.length > groupsShown && <button type="button" className="text-button" onClick={() => setLongList(true)}>{t('more', topics.length - groupsShown)}</button>}
        </>)}
        {block('show', <>
          <div className="atlas-kinds">{atlasKinds.filter(kind => counts.get(kind) || (kind !== 'note' || !team)).map(kind => <label key={kind}><input type="checkbox" checked={filter.kinds.includes(kind)} onChange={() => toggleKind(kind)} />
            <i className="atlas-dot" data-kind={kind} data-tone={display.colour === 'kind' ? toneOfKind(kind) : 'plain'} aria-hidden="true" /><span>{kindNames(language, kind)}</span><b>{counts.get(kind)}</b></label>)}
            {netHubKinds.map(kind => { const count = possibleHubs.filter(hub => hub.kind === kind).length; return count > 0 && <label key={kind}><input type="checkbox" checked={hubKinds.has(kind)} onChange={() => toggleHubs(kind)} />
              <i className="atlas-dot" data-kind={kind} data-tone="plain" aria-hidden="true" /><span>{hubNames(language, kind)}</span><b>{count}</b></label>; })}</div>
          {choice(t('period'), filter.days, [[0, t('allTime')], ...([7, 30, 90] as const).map(days => [days, t('days', days)] as const)], days => change({ filter: { ...filter, days } }))}
          {states.length > 0 && choice(t('result'), filter.state, [['all' as const, t('allRuns')], ...states.map(state => [state, stateName(language, state)] as const)], state => change({ filter: { ...filter, state } }))}
          {everything.nodes.some(item => item.archived) && <SettingSwitch label={t('archive')} checked={filter.archived} onChange={archived => change({ filter: { ...filter, archived } })} />}
          {changed && <button type="button" className="text-button" onClick={() => change({ filter: emptyAtlasFilter })}>{t('reset')}</button>}
        </>)}
        {block('display', <>
          {choice(t('colour'), display.colour, (['group', 'kind', 'agent', 'state'] as const).map(item => [item, colourName(language, item)] as const), colour => adjust({ colour }))}
          {legend.length > 0 && <ul className="atlas-legend">{legend.map(([id, tone, name]) => <li key={id}><i className="atlas-dot" data-tone={tone} aria-hidden="true" />{name}</li>)}</ul>}
          <SettingSwitch label={t('labels')} checked={display.labels} onChange={labels => adjust({ labels })} />
          {!net && <SettingSwitch label={t('links')} checked={display.links} onChange={links => adjust({ links })} />}
          <SettingSwitch label={t('alike')} hint={t('alikeHint')} checked={display.alike} onChange={value => adjust({ alike: value })} />
        </>)}
      </div>
    </div>
    <div className="atlas-main" data-links={net || display.links ? undefined : 'off'}>
      {root && <p className="atlas-around"><span>{t('around', root.title)}</span><button type="button" onClick={() => change({ around: null })}>{t('wholeProject')}<X size={14} aria-hidden="true" /></button></p>}
      {data.nodes.length && places ? <KnowledgeNetCanvas ref={canvas} data={data} hubs={hubs} layout={places} shape={`${kind} ${JSON.stringify(filter)} ${root?.id ?? ''}`} links={lines} tones={tones} hubTones={hubTones} lit={lit} selected={node?.id ?? null} labels={display.labels} language={language}
        describe={describe} describeHub={describeHub} onSelect={id => { if (!id) setGroup(null); select(id); }} onHub={light} />
        : data.nodes.length && layout ? <KnowledgeAtlasCanvas ref={canvas} data={data} layout={layout} alike={display.alike ? alike : noAlike} near={near} tones={tones} regionTones={allTones} regionName={regionName}
        lit={lit} selected={node?.id ?? null} labels={display.labels} language={language} describe={describe} onSelect={select} />
        : <div className="feature-empty"><h3>{t('filtered')}</h3><button type="button" className="secondary-button" onClick={() => change({ filter: emptyAtlasFilter })}>{t('reset')}</button></div>}
      {everything.partial && <p className="atlas-partial">{t('partial')}</p>}
    </div>
    {node && <KnowledgeAtlasDetail ref={details} key={node.id} node={node} data={data} alike={alike} tones={tones} team={team} language={language} when={when} exploring={around === node.id} nameOf={nameOf}
      onSelect={id => select(id, true)} onExplore={() => { setGroup(null); change({ around: node.id, query: '' }); }} onOpen={open && opened ? () => open(opened) : undefined} onClose={() => select(null)} />}
  </div>;
}
