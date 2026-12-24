import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { glideBlocks } from '../block-glide';
import type { IdeaGroup } from '../idea-groups';
import { useUiLanguage } from '../ui-language';
import { ideasCopy } from './ideas-language';
import './idea-groups.css';

/** So many blocks of a group are in view. One more would only trade places with the button for the rest. */
const FIRST = 7;

/** Ideas as blocks under the heading they belong to. `children` returns the list item, which carries `data-idea`. */
export function IdeaGroups<Item extends { id: string }>({ groups, name, className, heading: Heading = 'h3', next, children }: {
  groups: IdeaGroup<Item>[]; name: (key: string) => string; className?: string; heading?: 'h3' | 'h4';
  /** The idea that gets the focus as soon as it is in view. Its group opens for that. */
  next?: RefObject<string | undefined>;
  children: (idea: Item) => ReactNode;
}) {
  const t = ideasCopy[useUiLanguage()], id = useId();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const root = useRef<HTMLDivElement>(null), own = useRef<string>(undefined);
  const glide = (change: () => void) => glideBlocks(root.current, change);
  const visible = ({ key, ideas }: IdeaGroup<Item>) => closed.has(key) ? [] : whole.has(key) || ideas.length <= FIRST + 1 ? ideas : ideas.slice(0, FIRST);

  useLayoutEffect(() => {
    const wanted = own.current ?? next?.current;
    const group = wanted ? groups.find(item => item.ideas.some(idea => idea.id === wanted)) : undefined;
    if (!group) return;
    if (closed.has(group.key)) { setClosed(keys => new Set([...keys].filter(key => key !== group.key))); return; }
    if (!visible(group).some(idea => idea.id === wanted)) { setWhole(keys => new Set([...keys, group.key])); return; }
    own.current = undefined;
    if (next) next.current = undefined;
    const block = [...root.current?.querySelectorAll<HTMLElement>('[data-idea]') ?? []].find(item => item.dataset.idea === wanted);
    (block?.querySelector<HTMLElement>('button[data-open]') ?? block)?.focus();
  });

  return <div ref={root} className="idea-groups">{groups.map((group, index) => {
    const { key, ideas } = group, shown = visible(group), open = !closed.has(key), list = id + index, rest = open ? ideas.length - shown.length : 0;
    return <section key={key} className="idea-group" aria-labelledby={list + 'name'}>
      <Heading id={list + 'name'} className="idea-group-name" data-glide><button type="button" aria-expanded={open} aria-controls={list}
        onClick={() => glide(() => setClosed(keys => open ? new Set([...keys, key]) : new Set([...keys].filter(item => item !== key))))}>
        <ChevronDown size={16} aria-hidden /><bdi>{name(key)}</bdi> <span>{ideas.length}</span></button></Heading>
      <ul id={list} hidden={!open} className={'idea-blocks' + (className ? ' ' + className : '')}>{shown.map(children)}
        {rest > 0 && <li className="idea-more" data-glide><button type="button" onClick={() => { own.current = ideas[FIRST]!.id; glide(() => setWhole(keys => new Set([...keys, key]))); }}>
          {t.moreIdeas.replace('{n}', String(rest))}</button></li>}</ul>
    </section>;
  })}</div>;
}
