import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import type { TeamWhiteboardNode } from '../../shared/team-whiteboard';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamKnowledgeText } from './team-knowledge-language';
import { readConfirmedProject, useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import './shared-idea-list.css';

type Scope = Required<TeamReadScope>;
type Props = Scope & {
  disabled: boolean;
  /** Changes with every refresh of the whole app. The search stays. */
  refreshed?: number;
  /** The button here refreshes the whole page. */
  onReload?: () => void;
  onOpenWhiteboard(id: string): void;
  onOpenCard?: (id: string) => void;
};

function sharedText(node: TeamWhiteboardNode) {
  return !node.subBoard && !node.localAttachment && !node.materialUrl && node.contentKind !== 'image'
    && (!node.reference || node.reference.kind === 'card' || node.reference.kind === 'idea');
}

/** Shared boxes have no reliable “created in Ideas” flag. Never follow a local
 * idea reference, resolve a file or infer a card link from matching titles. */
async function readBoxes(scope: Scope) {
  const { workspaceId, projectId } = scope;
  const snapshot = await window.studio.teamWhiteboard({ workspaceId, projectId, levels: true });
  if (snapshot.projectId !== projectId || snapshot.nodes.some(node => node.projectId !== projectId)
    || new Set(snapshot.nodes.map(node => node.id)).size !== snapshot.nodes.length) throw Error();
  const nodes = snapshot.nodes.filter(sharedText);
  const board = nodes.some(node => node.reference?.kind === 'card') ? await window.studio.teamBoard(scope) : null;
  const visible = new Map(board?.cards.map(card => [card.id, card]));
  const rows = nodes.flatMap(node => {
    const key = node.reference?.kind === 'card' ? node.reference.cardId : null;
    const card = key ? visible.get(key) : undefined;
    if (key && (!card || node.linkedTask?.archived || (node.linkedTask && node.linkedTask.cardId !== key))) return [];
    return [{ id: node.id, revision: node.revision, title: card?.title ?? node.title, body: node.description,
      status: node.planState, cardId: card?.id, updatedAt: Date.parse(node.updatedAt) }];
  });
  rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id));
  return { rows, partial: !!board?.truncated };
}

export function SharedIdeaList(props: Props) {
  const [epoch, setEpoch] = useState(0);
  return <SharedBoxes {...props} key={epoch} reload={() => { setEpoch(value => value + 1); props.onReload?.(); }} />;
}

function SharedBoxes(props: Props & { reload(): void }) {
  const { workspaceId, projectId, expectedMemberId, disabled, onOpenWhiteboard, onOpenCard } = props;
  const language = useUiLanguage();
  const t = teamKnowledgeText(language);
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium' });
  const scope = { workspaceId, projectId, expectedMemberId };
  const { data, error, refresh } = useTeamProjectRead(scope, readBoxes);
  const seen = useRef(props.refreshed);
  useEffect(() => {
    if (seen.current === props.refreshed) return;
    seen.current = props.refreshed;
    refresh();
  }, [props.refreshed]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [limit, setLimit] = useState(20);
  const [opening, setOpening] = useState(false);
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    setOpening(false);
    return () => { ++generation.current; };
  }, [workspaceId, projectId, expectedMemberId, disabled, error]);
  const term = query.trim().toLowerCase();
  const hits = data?.rows.filter(item => (status === 'all' || status === item.status) &&
    [item.title, item.body, '#' + item.id, item.cardId && '#' + item.cardId].some(text => text?.toLowerCase().includes(term))) ?? [];
  async function open(id: string, destination: 'box' | 'card') {
    const source = data?.rows.find(row => row.id === id);
    if (!source || disabled || opening || stale || error) return;
    const ticket = ++generation.current;
    setOpening(true);
    try {
      // The list may have been open across a session or membership change.
      const { data: current } = await readConfirmedProject(scope, readBoxes);
      if (ticket !== generation.current) return;
      const item = current.rows.find(row => row.id === id);
      if (!item || item.revision !== source.revision || item.cardId !== source.cardId || item.title !== source.title
        || item.body !== source.body || item.status !== source.status) throw Error();
      if (destination === 'box') onOpenWhiteboard(id);
      else if (item.cardId) onOpenCard?.(item.cardId);
    } catch { if (ticket === generation.current) setStale(true); }
    finally { if (ticket === generation.current) setOpening(false); }
  }

  return <section className="shared-boxes" aria-label={t('whiteboard')}>
    <header>
      <h2>{t('whiteboard')}</h2>
      <button type="button" className="icon-button" disabled={opening} onClick={props.reload}
        aria-label={t('refresh')} title={t('refresh')}><RefreshCw size={15} aria-hidden /></button>
    </header>
    {error || stale ? <p role="alert">{t('unavailable')}</p> : !data ? <p role="status">{t('load')}</p> : <>
      {data.partial && <small>{t('partial')}</small>}
      {data.rows.length === 0 ? <p>{t('noBoxes')}</p> : <>
        <div className="shared-box-filter">
          <label><Search size={16} aria-hidden /><input type="search" value={query} placeholder={t('ideasSearch')}
            aria-label={t('ideasSearch')} onChange={event => { setQuery(event.target.value); setLimit(20); }} /></label>
          <select aria-label={t('status')} value={status} onChange={event => { setStatus(event.target.value); setLimit(20); }}>
            <option value="all">{t('all')}</option>
            <option value="draft">{t('drafts')}</option>
            <option value="accepted">{t('accepted')}</option>
          </select>
        </div>
        {!hits.length && <p role="status">{t('noMatch')} <button type="button" className="text-button"
          onClick={() => { setQuery(''); setStatus('all'); setLimit(20); }}>{t('reset')}</button></p>}
        <ul>{hits.slice(0, limit).map(item => <li key={item.id}>
          <div>
            <button type="button" disabled={opening || disabled} className="text-button shared-box-title"
              title={t('source')} onClick={() => void open(item.id, 'box')}>
              <bdi>{item.title}</bdi><ArrowUpRight size={14} aria-hidden /><span className="sr-only">{t('source')}</span>
            </button>
            {item.body && <p><bdi>{item.body}</bdi></p>}
          </div>
          <div className="shared-box-origin">
            <small>{t(item.status)}{Number.isFinite(item.updatedAt) && <> · <time dateTime={new Date(item.updatedAt).toISOString()}>
              {date.format(item.updatedAt)}</time></>}</small>
            {item.cardId && onOpenCard && <button className="text-button" type="button" disabled={opening || disabled}
              onClick={() => void open(item.id, 'card')}>{t('card')} #{item.cardId.slice(0, 6)}</button>}
          </div>
        </li>)}
        {hits.length > limit && <li><button type="button" className="text-button"
          onClick={() => setLimit(value => value + 20)}>{t('more')}</button></li>}</ul>
      </>}
    </>}
  </section>;
}
