import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Bot, X } from 'lucide-react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { memberColor } from '../../shared/team-member-color';
import { MANAGER, mentionMatches, sameName } from '../team-mentions';
import { useUiLanguage } from '../ui-language';
import { useAppointmentText } from './appointment-language';
import { calendarCopy } from './calendar-language';
import { MentionList, type MentionOption } from './TeamMentions';
import { memberMonogram } from './TeamProfile';
import './team-member-color.css';
import './appointment-people.css';

/** Everybody who is in an appointment, in one line. A name comes in with an @ or from the list and leaves with its own button. */
export function AppointmentPeople({ members, me, ids, manager, options, locked, onJoin, onLeave }: {
  members: TeamProjectMember[] | null; me: string; ids: readonly string[]; manager: boolean;
  /** Everybody who can be in it, with a word about who that is. */ options: readonly MentionOption[];
  locked: boolean; onJoin: (id: string) => void; onLeave: (id: string) => void;
}) {
  const t = calendarCopy[useUiLanguage()], text = useAppointmentText(), id = useId();
  const [typed, setTyped] = useState(''), [open, setOpen] = useState(false), [index, setIndex] = useState(-1);
  const field = useRef<HTMLInputElement>(null);
  // Without the roster nobody can say who somebody is.
  const guests = [...(members ? ids : []), ...(manager ? [MANAGER.id] : [])], inside = new Set(guests);
  /** Whoever was in it from the start does not arrive. */
  const before = useRef(inside);
  const roster = new Map(members?.map(member => [member.id, member]));
  const nameOf = (guest: string) => guest === MANAGER.id ? MANAGER.name : roster.get(guest)?.displayName ?? t.memberGone;
  const query = typed.trim().replace(/^@\s*/, '');
  const found = open ? mentionMatches(query, options) : [];
  // A typed name points at the first match. While somebody only looks through the list, Enter does nothing by itself.
  const active = Math.min(query ? Math.max(index, 0) : index, found.length - 1);
  const nobody = !open || found.length ? '' : query ? text('In diesem Projekt heißt niemand so.') : members?.length === 0 ? t.noMembers : '';

  function reset() { setOpen(false); setTyped(''); setIndex(-1); }
  function pick(person: MentionOption) {
    if (!inside.has(person.id)) onJoin(person.id);
    // A typed name means somebody who should be in it. Only the list takes people out again.
    else if (!query) onLeave(person.id);
    setTyped('');
    if (query) setIndex(-1);
  }
  function keys(event: KeyboardEvent) {
    const { key } = event;
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      setOpen(true);
      if (found.length) setIndex(key === 'ArrowDown' ? (active + 1) % found.length : (active <= 0 ? found.length : active) - 1);
    } else if (found[active] && (key === 'Enter' || (key === 'Tab' && query && !event.shiftKey))) pick(found[active]);
    else if (key === 'Escape' && (open || typed)) reset();
    else if (key === 'Backspace' && !typed && !event.repeat && guests.length) onLeave(guests.at(-1)!);
    else return;
    event.preventDefault(); event.stopPropagation();
  }
  /** Only names in the line count. A full name is taken along on the way out, anything else does not stay and look like a guest. */
  function leaveField() {
    const meant = query ? options.filter(({ name }) => sameName(name, query)) : [];
    if (meant.length === 1 && !inside.has(meant[0]!.id)) onJoin(meant[0]!.id);
    reset();
  }

  const label = text('Dabei');
  return <div className="appointment-people">
    {locked ? <span id={id}>{label}</span> : <label id={id} htmlFor={id + 'field'}>{label}</label>}
    <div className="appointment-people-box" data-locked={locked || undefined} onMouseDown={event => {
      // The free space of the line belongs to its field.
      if (event.target !== event.currentTarget || !field.current || field.current.disabled) return;
      event.preventDefault(); field.current.focus(); setOpen(true);
    }}>
      {guests.length > 0 && <ul aria-labelledby={id}>{guests.map(guest => {
        const member = roster.get(guest), name = nameOf(guest);
        return <li key={guest} data-new={!before.current.has(guest) || undefined}>
          {guest === MANAGER.id ? <span className="team-member-avatar" aria-hidden="true"><Bot size={14} /></span>
            : member && <span className="team-member-avatar" aria-hidden="true" data-color={memberColor(member.id, member.colorKey)}>{memberMonogram(name)}</span>}
          <span><bdi>{name}</bdi>{guest === me ? t.you : ''}</span>
          {!locked && <button type="button" aria-label={text('{0} entfernen', name)} title={text('{0} entfernen', name)}
            onClick={() => { onLeave(guest); field.current?.focus(); }}><X size={13} aria-hidden="true" /></button>}
        </li>;
      })}</ul>}
      {!members && <p>{t.membersLoading}</p>}
      {!locked && <input ref={field} id={id + 'field'} role="combobox" aria-expanded={found.length > 0} aria-controls={found.length ? id + 'list' : undefined} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${id}list-${active}` : undefined} autoComplete="off" spellCheck={false} maxLength={120} value={typed}
        placeholder={text('Mit @ jemanden dazuholen')} onClick={() => setOpen(true)} onKeyDown={keys} onBlur={leaveField}
        onChange={event => { setTyped(event.currentTarget.value); setOpen(true); setIndex(-1); }} />}
    </div>
    <MentionList label={label} list={{ open: found.length > 0, options: found, active, id: id + 'list', pick, chosen: inside }} />
    {nobody && <p className="team-mention-list" role="status">{nobody}</p>}
  </div>;
}
