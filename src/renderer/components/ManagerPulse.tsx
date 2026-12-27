import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, X } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { AgentFeed } from '../use-agent-feed';
import type { AgentFeedItem } from '../agent-feed-types';
import { acceptsNotice, allowedTeamNotices, canReact, completed, groupUpdates, liveProgress, noticeKey, pulseLevels } from '../manager-pulse';
import { feedCopy, managerStatus } from './agent-feed-copy';
import './manager-pulse.css';

type Settings = NonNullable<AgentFeed['pulse']>;
interface Props {
  language: LanguagePreference;
  feed: AgentFeed;
  hidden: boolean;
  onOpen: () => void;
  onResult?: (item: AgentFeedItem) => void;
  local?: boolean;
  onWork?: (item: AgentFeedItem, intent: 'revise' | 'why') => void;
  onCard?: (cardId: string) => void;
}

export function ManagerPulseLevel({ pulse, language }: { pulse: Settings; language: LanguagePreference }) {
  const t = feedCopy(language);
  const title = t('noticeLevel') + ' · ' + t('noticeHint');
  return <label className="manager-pulse-level" title={title}>
    <Bell size={14} aria-hidden />
    <select value={pulse.level} aria-label={t('noticeLevel')} aria-description={t('noticeHint')}
      onChange={event => {
        const picked = pulseLevels.find(level => level === event.currentTarget.value);
        if (picked) pulse.choose(picked);
      }}>
      {pulseLevels.map(level => <option key={level} value={level}>{t(level)}</option>)}
    </select>
  </label>;
}

/** Leaving the project or opening a chat cancels pending notices. A new mount silently
 * establishes its own baseline. Only the feed itself records visits. */
export function ManagerPulse(props: Props) {
  const { pulse } = props.feed;
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
  useLayoutEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  if (!visible || props.hidden || !pulse) return null;
  return <Notices key={pulse.key + pulse.level} {...props} pulse={pulse} />;
}

function Notices({ feed, pulse, language, onOpen, onResult, onWork, onCard, local = true }: Props & { pulse: Settings }) {
  const t = feedCopy(language);
  const observed = useRef(new Set<string>());
  const [batch, setBatch] = useState<string[]>([]);
  const [shown, setShown] = useState<string[]>([]);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const initialized = useRef(false);
  const teamReader = useRef<string | undefined>(undefined);
  const progressSince = useRef(Date.now());
  const quietUntil = useRef(0);
  const live = pulse.level === 'live';
  const current = feed.items.filter(item => !item.superseded && (feed.fresh.has(item.id)
    || live && item.source === 'local' && item.state === 'running' && !item.questionId && !item.stuck)
    && (item.source === 'local' || (!feed.unavailable && pulse.team?.projectId === item.projectId)));

  useLayoutEffect(() => {
    const reader = pulse.team?.expectedMemberId;
    const added: string[] = [];
    const active = new Set<string>();
    const progress: string[] = [];
    const now = Date.now();
    let newest = progressSince.current;
    for (const item of current) {
      const key = noticeKey(item);
      active.add(key);
      if (initialized.current && feed.fresh.has(item.id) && (item.source === 'local' || reader === teamReader.current) &&
        !observed.current.has(key) && acceptsNotice(item, pulse.level)) added.push(key);
      const event = live && liveProgress(item, feed.evidence, now);
      if (event && event.time > progressSince.current) {
        newest = Math.max(newest, event.time);
        if (initialized.current && now >= quietUntil.current) progress.push(key);
      }
    }
    // Reuse the active-run evidence refresh. Do not replay old activity on a timer
    // or interrupt a result with an immediately following command.
    progressSince.current = newest;
    if (!added.length) added.push(...progress);
    if (added.length) quietUntil.current = now + 60_000;
    initialized.current = true;
    teamReader.current = reader;
    // Keep a bounded history for reconnects. Only IDs are retained, never message bodies.
    observed.current = new Set([...active, ...observed.current].slice(0, Math.max(active.size, 800)));
    if (added.length || batch.some(key => !active.has(key))) {
      setBatch([...new Set([...batch.filter(key => active.has(key)), ...added])]);
    }
  }, [feed, batch]);

  // Debounce a burst into one notice. A pending policy read can never republish a
  // replaced batch or a team item that disappeared from the authorized feed.
  useEffect(() => {
    if (!batch.length) { setShown([]); setHovering(false); setFocused(false); return; }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const items = current.filter(item => batch.includes(noticeKey(item)));
      const local = items.filter(item => item.source === 'local').map(noticeKey);
      const team = items.filter(item => item.source === 'team');
      if (local.length) setShown(local);
      if (team.length && pulse.team) {
        const allowed = await allowedTeamNotices(pulse.team, team).catch(() => []);
        if (cancelled) return;
        const visible = [...local, ...allowed];
        setShown(visible);
        // A later successful check for another update must never revive
        // dismissed, muted or unavailable entries from the previous batch.
        if (visible.length < batch.length) setBatch(visible);
      }
    }, 1200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [batch]);

  const dismiss = () => { setBatch([]); setShown([]); setHovering(false); setFocused(false); };
  useEffect(() => {
    if (!shown.length || hovering || focused) return;
    const timer = window.setTimeout(dismiss, 10_000);
    return () => window.clearTimeout(timer);
  }, [batch, shown, hovering, focused]);

  const groups = groupUpdates(current.filter(item => shown.includes(noticeKey(item))));
  if (!groups.length) return null;
  const single = groups.length === 1 && groups[0]?.length === 1 ? groups[0][0] : undefined;
  return <aside className="manager-pulse" aria-label="Branchloom Manager" aria-live="polite" aria-atomic="true"
    onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <button className="manager-pulse-open" type="button" onClick={onOpen}>
      <span className="manager-pulse-title">Branchloom Manager <ArrowRight size={14} aria-hidden /></span>
      <span>
        {groups.slice(0, 2).map(group => {
          const item = group[0]!;
          const progress = live ? liveProgress(item, feed.evidence, Date.now()) : undefined;
          return <span className="manager-pulse-line" key={item.id}>
            <strong><bdi>{managerStatus(item, language, progress?.kind)}</bdi></strong>
            {(item.limit ?? item.stuck?.text) && <span>{item.limit ?? item.stuck?.text}</span>}
            <bdi>{item.cardTitle}</bdi>
          </span>;
        })}
        {groups.length > 2 && <span>+{groups.length - 2}</span>}
      </span>
    </button>
    <button className="manager-pulse-close" type="button" onClick={dismiss} aria-label={t('dismiss')} title={t('dismiss')}>
      <X size={16} aria-hidden />
    </button>
    {single && onResult && completed(single) && canReact(single, local, feed.unavailable) &&
      <button className="manager-pulse-result" type="button" aria-description={single.cardTitle}
        onClick={() => { dismiss(); onResult(single); }}>{t('seeResult')}</button>}
    {single && onWork && canReact(single, local, feed.unavailable) &&
      <button className="manager-pulse-revise" type="button" aria-description={single.cardTitle}
        onClick={() => onWork(single, 'revise')}>{t('revise')}</button>}
    {(single?.limit || single?.stuck) && onCard && single.canOpenCard !== false &&
      <button className="manager-pulse-revise" type="button" aria-description={single.cardTitle}
        onClick={() => { dismiss(); onCard(single.cardId); }}>{t('openCard')}</button>}
  </aside>;
}
