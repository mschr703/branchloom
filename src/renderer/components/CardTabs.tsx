import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { shortCount } from './ProjectChatLauncher';
import './card-tabs.css';

export interface CardTab<Id extends string> {
  id: Id; label: string; icon: LucideIcon; content: ReactNode;
  /** Open items behind this tab. The label names them for everyone who cannot see the number. */
  count?: number; countLabel?: string;
  /** Something is going on behind this tab right now. The text says what. */
  live?: string;
  /** New messages of other people behind this tab. */
  news?: number; newsLabel?: string;
  /** Shown while the content has nothing to say. */
  empty?: string;
}

const Label = ({ icon: Icon, label, count, countLabel, live, news, newsLabel }: Pick<CardTab<string>, 'icon' | 'label' | 'count' | 'countLabel' | 'live' | 'news' | 'newsLabel'>) => <>
  <Icon size={15} aria-hidden />{label}{live && <><span className="card-tab-live" aria-hidden /><span className="sr-only">{live}</span></>}{!!news && <><span className="chat-unread" aria-hidden>{shortCount(news)}</span><span className="sr-only">{newsLabel}</span></>}{!!count && <><span className="card-tab-count" aria-hidden>{count}</span><span className="sr-only">{countLabel}</span></>}
</>;

/** One bar for all parts of a card. Every panel stays mounted, so an unfinished input survives a switch. */
export function CardTabs<Id extends string>({ tabs, selected, onSelect, label, more }: {
  tabs: CardTab<Id>[]; selected: Id; onSelect: (id: Id) => void; label: string; more: string;
}) {
  const id = useId();
  const bar = useRef<HTMLDivElement>(null), measure = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [fitting, setFitting] = useState(tabs.length);
  const [open, setOpen] = useState(false);
  const focusNext = useRef(false);
  const names = tabs.map(tab => tab.label + (tab.count ?? '') + '/' + (tab.news ?? '') + !!tab.live).join('\n');
  useLayoutEffect(() => {
    const fit = () => {
      const width = bar.current?.offsetWidth ?? 0;
      const widths = [...measure.current?.children ?? []].map(item => (item as HTMLElement).offsetWidth);
      const moreWidth = widths.pop() ?? 0;
      // Without a layout, as in a hidden window, nothing is moved away.
      if (!width || widths.reduce((sum, item) => sum + item, 0) <= width) return setFitting(widths.length);
      let count = 0, used = moreWidth;
      while (count < widths.length && used + widths[count]! <= width) used += widths[count++]!;
      setFitting(Math.max(1, count));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(bar.current!);
    return () => observer.disconnect();
  }, [names]);
  useLayoutEffect(() => {
    // Below a stuck bar the next part would otherwise open somewhere in its middle.
    const box = bar.current?.parentElement;
    if (box && box.getBoundingClientRect().top < bar.current!.getBoundingClientRect().top) box.scrollIntoView?.({ block: 'start' });
    if (!focusNext.current) return;
    focusNext.current = false;
    document.getElementById(id + selected)?.focus();
  }, [selected, id]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: Event) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside, true); };
  }, [open]);

  const visible = tabs.slice(0, fitting);
  const active = tabs.find(tab => tab.id === selected);
  // The open part never hides behind the menu. It takes the last free place.
  if (active && !visible.includes(active)) visible.splice(-1, 1, active);
  const rest = tabs.filter(tab => !visible.includes(tab));
  const choose = (next: Id) => { setOpen(false); focusNext.current = true; if (next === selected) document.getElementById(id + next)?.focus(); onSelect(next); };
  const move = (event: KeyboardEvent) => {
    const from = visible.findIndex(tab => tab.id === selected);
    const to = event.key === 'ArrowRight' ? from + 1 : event.key === 'ArrowLeft' ? from - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? -1 : null;
    if (to === null) return;
    event.preventDefault();
    choose(visible.at(to % visible.length)!.id);
  };
  const closeMenu = (event: KeyboardEvent) => {
    const items = [...menu.current?.querySelectorAll('button') ?? []];
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step) items.at((items.indexOf(document.activeElement as HTMLButtonElement) + step) % items.length)?.focus();
    else if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    else return;
    // Escape closes only this menu, never the card around it.
    event.preventDefault(); event.stopPropagation();
  };
  return <div className="card-tabs">
    <div ref={bar} className="card-tabs-bar">
      <div role="tablist" aria-label={label} onKeyDown={move}>{visible.map(tab => <button key={tab.id} id={id + tab.id} type="button" role="tab"
        aria-selected={tab.id === selected} aria-controls={id + tab.id + 'panel'} tabIndex={tab.id === selected ? 0 : -1}
        onClick={() => choose(tab.id)}><Label {...tab} /></button>)}</div>
      {rest.length > 0 && <div className="card-tabs-more">
        <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? id + 'menu' : undefined}
          onClick={() => setOpen(!open)}>{more}<ChevronDown size={14} aria-hidden /></button>
        {open && <div ref={menu} id={id + 'menu'} className="card-tabs-menu" role="group" aria-label={label} onKeyDown={closeMenu}>
          {rest.map(tab => <button key={tab.id} type="button" onClick={() => choose(tab.id)}><Label {...tab} /></button>)}</div>}
      </div>}
      <div ref={measure} className="card-tabs-measure" aria-hidden="true">{tabs.map(tab => <span key={tab.id}><Label {...tab} /></span>)}
        <span>{more}<ChevronDown size={14} /></span></div>
    </div>
    {tabs.map(tab => <div key={tab.id} id={id + tab.id + 'panel'} role="tabpanel" aria-labelledby={id + tab.id} hidden={tab.id !== selected}
      className="card-tab-panel">{tab.content}{tab.empty && <p className="card-tab-empty">{tab.empty}</p>}</div>)}
  </div>;
}
