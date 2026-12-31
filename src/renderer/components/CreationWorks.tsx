import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Check, ChevronDown, CircleAlert } from 'lucide-react';
import type { CreationOrder, CreationScope, CreationsView } from '../../shared/creations';
import { aboutWork, running, WANTED, type Work } from '../creation-works';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import { kindIcons, kindNames, SuggestionThing } from './CreationThing';

const SHOWN = 5, TICK_MS = 5_000;

/** Often enough for what is said in minutes, and only while somebody can see it. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); }, timer = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  return now;
}
function scroller(node: HTMLElement): Element | null {
  for (let box = node.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box;
  return document.scrollingElement;
}
/** Tells somebody who does not look what came of an order. What was called off is no news. */
function useNews(view: CreationsView): { at: number; text: string } | undefined {
  const t = creationPhrases.useText(), before = useRef<CreationOrder[]>([]), [news, setNews] = useState<{ at: number; text: string }>();
  useEffect(() => {
    const { asking = [], failed = [], rounds } = view, over = before.current.filter(({ id }) => !asking.some(order => order.id === id));
    before.current = asking;
    const text = over.flatMap(({ id, wish }) => rounds.some(round => round.id === id) ? [t('„{0}“ ist fertig.', wish)] : failed.some(order => order.id === id) ? [t('„{0}“ hat nicht geklappt.', wish)] : []).join(' ');
    if (text) setNews({ at: Date.now(), text });
  }, [view]);
  return news;
}

interface Props { scope: CreationScope; view: CreationsView; works: readonly Work[]; /** The cards that wait for something, by what they miss. */ cards: ReadonlyMap<string, string>; /** Where agents built something, by the piece of work. */ origins: ReadonlyMap<string, string>; open?: string; isNew: (stepId: string) => boolean; onTurn: (work: Work) => void; onCancel: (order: CreationOrder) => void; /** What is in the open one. */ children: ReactNode }
/** One piece of work after the other, the latest first. Only one of them is open, so that the page stays short. */
export function CreationWorks({ scope, view, works, cards, origins, open, isNew, onTurn, onCancel, children }: Props) {
  const t = creationPhrases.useText(), now = useNow(), news = useNews(view), base = useId(), kept = new Set(view.collection.map(({ id }) => id));
  const list = useRef<HTMLElement>(null), held = useRef<{ head: HTMLElement; top: number; lines: Map<Element, number> }>(undefined), settled = useRef(false);
  useEffect(() => { settled.current = true; }, []);
  const places = () => new Map([...list.current!.querySelectorAll('.creation-works > li')].map(line => [line, line.getBoundingClientRect().top]));
  const turn = ({ currentTarget: head }: MouseEvent<HTMLElement>, work: Work) => { held.current = { head, top: head.getBoundingClientRect().top, lines: places() }; onTurn(work); };
  /** The one above closes at the same time. What somebody clicked on stays under the pointer. */
  useLayoutEffect(() => {
    const { current } = held;
    held.current = undefined;
    if (!current) return;
    const moved = current.head.getBoundingClientRect().top - current.top;
    if (moved) scroller(current.head)?.scrollBy({ top: moved, behavior: 'instant' });
    // Near the top of the page there is nothing to scroll. Then one can at least see where the lines go.
    if (!reducedMotion()) for (const [line, top] of places()) {
      const by = (current.lines.get(line) ?? top) - top;
      if (by) line.animate?.([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    }
  }, [open]);

  const line = (work: Work) => {
    const { id, kind, wish, steps } = work, about = aboutWork(work, now, t), Sign = kindIcons[kind], isOpen = id === open, names = `${base}${id}`, orders = running(work), last = steps.flatMap(({ round }) => round ?? []).at(-1);
    const card = steps.flatMap(({ needId }) => cards.get(needId ?? '') ?? [])[0], fresh = !isOpen && steps.some(step => (step.round || step.failure !== undefined) && isNew(step.id));
    const words = [...about.words, ...steps.some(({ round }) => round?.icons.some(icon => kept.has(icon.id))) ? [t('in der Sammlung')] : [], ...card ? [t('für „{0}“', card)] : [], ...origins.has(id) ? [origins.get(id)!] : []];
    return <li key={id} data-state={about.state} data-new={fresh || undefined}>
      <div className="creation-works-head">
        <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${names}-in` : undefined} aria-labelledby={`${names}-kind ${names}-wish`} aria-describedby={`${names}-state`} onClick={event => turn(event, work)}>
          <Sign size={16} role="img" id={`${names}-kind`} aria-label={t(kindNames[kind])} />
          <span><b id={`${names}-wish`}><bdi>{wish}</bdi></b>
            <small id={`${names}-state`}>{about.state === 'running' ? <i aria-hidden /> : about.state === 'failed' ? <CircleAlert size={14} aria-hidden /> : fresh && <Check size={14} aria-hidden />}{words.join(' · ')}</small></span>
          {!isOpen && (last ? <span className="creation-works-look" aria-hidden>{last.icons.slice(0, WANTED.icon).map(icon => <i key={icon.id}><SuggestionThing scope={scope} icon={icon} /></i>)}</span>
            : orders.length > 0 && <span className="creation-works-look" aria-hidden>{Array.from({ length: WANTED[kind] }, (_, at) => <i key={at} data-waiting style={{ '--at': at } as CSSProperties} />)}</span>)}
        </button>
        {!isOpen && orders.length === 1 && <button type="button" className="text-button" aria-label={t('„{0}“ abbrechen', wish)} onClick={() => onCancel(orders[0]!)}>{t('Abbrechen')}</button>}
        <ChevronDown size={16} aria-hidden />
      </div>
      {isOpen && <Opened id={`${names}-in`} unfolds={settled.current}>{children}</Opened>}
    </li>;
  };
  const own = works.filter(({ cardId }) => !cardId), built = works.filter(({ cardId }) => cardId), stays = (work: Work) => work.id === open || running(work).length > 0;
  return <section ref={list} aria-label={t('Aufträge')}>
    {own.length > 0 && <Lines works={own} {...{ line, stays }} />}
    {built.length > 0 && <>
      <h3 className="creation-works-from">{t('Aus Karten')}{scope.team && <> <small>{t('nur auf diesem Gerät')}</small></>}</h3>
      <Lines works={built} {...{ line, stays }} /></>}
    <div className="creation-works-news sr-only" aria-live="polite">{news && <p key={news.at}>{news.text}</p>}</div>
  </section>;
}
/** Only the latest ones at first, and whatever has to stay in sight. */
function Lines({ works, line, stays }: { works: readonly Work[]; line: (work: Work) => ReactNode; stays: (work: Work) => boolean }) {
  const t = creationPhrases.useText(), [all, setAll] = useState(false), shown = all ? works : works.filter((work, at) => at < SHOWN || stays(work));
  return <><ul className="creation-works">{shown.map(line)}</ul>
    {shown.length < works.length && <button type="button" className="text-button" onClick={() => setAll(true)}>{t('Alle {0} zeigen', works.length)}</button>}</>;
}
/** The one that is open from the start is simply there. */
function Opened({ id, unfolds, children }: { id: string; unfolds: boolean; children: ReactNode }) {
  const [moves] = useState(unfolds);
  return <div id={id} className="creation-works-body" data-unfolds={moves || undefined}>{children}</div>;
}
