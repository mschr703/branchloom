import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Bot, Check } from 'lucide-react';
import { MANAGER, insertMention, mentionMatches, mentionParts, mentionQuery, mentions, type Mentionable, type MentionQuery } from '../team-mentions';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import { teamMentionText } from './team-mentions-language';
import './team-mentions.css';

export interface TeamPerson extends Mentionable { owner: boolean; /** Owner or admin. Only these can speak for the manager. */ leads?: boolean }

/** Everybody in this project, for the list after an @ and for the names in messages. Without an answer only the authors are known. */
export function useTeamPeople(active: boolean, workspaceId: string, projectId: string, memberId: string, messages: TeamProjectMessage[]): TeamPerson[] {
  const key = JSON.stringify([workspaceId, projectId, memberId]);
  const [roster, setRoster] = useState<{ key: string; people: TeamPerson[] }>();
  useEffect(() => {
    if (!active || typeof window.studio?.teamProjectMembers !== 'function') return;
    let live = true;
    const read = () => {
      if (document.hidden) return;
      void window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: memberId }).then(rows => {
        if (live) setRoster({ key, people: rows.map(row => ({ id: row.id, name: row.displayName, owner: row.role === 'owner', leads: row.role === 'owner' || row.role === 'admin' })) });
      }).catch(() => { /* The last list stays. The chat itself reports a lost connection or access. */ });
    };
    read();
    const timer = setInterval(read, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [active, key]);
  const people = roster?.key === key ? roster.people : [];
  const known = new Set(people.map(person => person.id));
  const authors = new Map(messages.filter(message => !known.has(message.authorId)).map(message => [message.authorId, message.authorName]));
  return [...people, ...[...authors].map(([id, name]) => ({ id, name, owner: false }))];
}

export function MentionText({ text, people, me }: { text: string; people: readonly Mentionable[]; me: string }) {
  const own = people.find(person => person.id === me);
  return <>{mentionParts(text, people).map(({ text: part, mention }, index) => !mention ? part
    : <span key={index} className={`team-mention${own && mentions(part, own, people) ? ' is-me' : ''}`}>{part}</span>)}</>;
}

export type MentionOption = Mentionable & { note?: string };
type Props = { text: string; people: readonly MentionOption[]; /** Not offered to themselves. */ me?: string;
  /** Puts the manager in front of the people. Without it `people` says whether there is one. */ manager?: boolean; managerNote?: string;
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>; onChange: (text: string) => void;
  /** Tells who was chosen from the list. Text that only looks like a name says nothing. */ onPick?: (option: MentionOption) => void };

/** The list after an @. It stays closed while nothing fits, so an ordinary @ never gets in the way. */
export function useMentionList({ text, people, me, manager = true, managerNote, field, onChange, onPick }: Props) {
  const id = useId();
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [index, setIndex] = useState(0);
  /** Escape closes the list for this @. A chosen name does as long as it stands there. */
  const closed = useRef<{ start: number; name: string } | undefined>(undefined);
  const caret = useRef<number | undefined>(undefined);
  const everyone: MentionOption[] = [...(manager ? [{ ...MANAGER, note: managerNote }] : []), ...people.filter(person => person.id !== me)];
  // The text may change without a key, for example when a message was sent.
  const current = query && text[query.start] === '@' && text.slice(query.start + 1, query.end) === query.text ? query : null;
  const options = current ? mentionMatches(current.text, everyone).slice(0, 8) : [];
  const active = Math.min(index, options.length - 1);
  const open = options.length > 0;
  function look() {
    const input = field.current;
    if (!input || input.selectionStart === null || input.selectionStart !== input.selectionEnd) { setQuery(null); return; }
    const next = mentionQuery(input.value, input.selectionStart);
    if (!next?.text || !next.text.startsWith(closed.current?.name ?? '')) closed.current = undefined;
    const shown = next && next.start !== closed.current?.start ? next : null;
    if (shown?.text !== query?.text || shown?.start !== query?.start) setIndex(0);
    setQuery(shown);
  }
  function put(next: { text: string; caret: number }) {
    caret.current = next.caret;
    onChange(next.text);
  }
  useLayoutEffect(() => {
    const input = field.current;
    if (caret.current === undefined || !input) return;
    input.focus();
    input.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
    look();
  }, [text]);
  function pick(option: MentionOption) {
    if (!current) return;
    // A name that no longer fits stays out of the text. Whoever was chosen still counts.
    const next = insertMention(text, current, option), limit = field.current?.maxLength ?? -1, fits = limit < 0 || next.text.length <= limit;
    closed.current = { start: current.start, name: fits ? option.name : '' };
    setQuery(null);
    if (fits) put(next);
    onPick?.(option);
  }
  /** Puts an @ at the caret and opens the list. */
  function start() {
    const input = field.current, at = input?.selectionStart ?? text.length;
    const space = at > 0 && !/\s/.test(text[at - 1]!) ? ' ' : '';
    closed.current = undefined;
    put({ text: `${text.slice(0, at)}${space}@${text.slice(input?.selectionEnd ?? at)}`, caret: at + space.length + 1 });
  }
  /** True when the key belonged to the list. */
  function onKeyDown(event: KeyboardEvent) {
    if (!open || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setIndex((active + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) pick(options[active]!);
    else if (event.key === 'Escape') { closed.current = { start: current!.start, name: '' }; setQuery(null); }
    else return false;
    event.preventDefault(); event.stopPropagation();
    return true;
  }
  return { open, options, active, id, pick, start, look, onKeyDown, close: () => setQuery(null),
    field: { 'aria-autocomplete': 'list', 'aria-controls': open ? id : undefined, 'aria-activedescendant': open ? `${id}-${active}` : undefined } as const };
}

export interface MentionListView { open: boolean; options: readonly MentionOption[]; active: number; id: string; pick: (option: MentionOption) => void;
  /** Where several can be chosen: everybody who already is. */ chosen?: ReadonlySet<string> }

export function MentionList({ list, label }: { list: MentionListView; label?: string }) {
  const t = teamMentionText.useText();
  const { chosen: several } = list;
  const chosen = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => { chosen.current?.scrollIntoView?.({ block: 'nearest' }); }, [list.active]);
  if (!list.open) return null;
  return <ul className="team-mention-list" id={list.id} role="listbox" aria-multiselectable={several && true} aria-label={label ?? t('Jemanden erwähnen')}>
    {list.options.map((option, index) => <li key={option.id} id={`${list.id}-${index}`} role="option"
      aria-selected={several ? several.has(option.id) : index === list.active} data-active={index === list.active || undefined}
      ref={index === list.active ? chosen : undefined}
      // The field keeps the focus and the caret.
      onMouseDown={event => { event.preventDefault(); list.pick(option); }}>
      <span aria-hidden="true">{option.id === MANAGER.id ? <Bot size={15} /> : [...option.name.trim()][0]?.toLocaleUpperCase()}</span>
      <bdi>{option.name}</bdi>{option.note && <small>{option.note}</small>}{several && <Check className="team-mention-check" size={15} aria-hidden="true" />}
    </li>)}
  </ul>;
}
