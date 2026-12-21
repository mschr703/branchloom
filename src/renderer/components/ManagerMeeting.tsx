import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, X } from 'lucide-react';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { meetingAction, meetingProposal, type MeetingAction } from '../meeting-proposal';
import { useUiLanguage } from '../ui-language';
import { useTeamProjectRead } from './useTeamProjectRead';
import { calendarCopy } from './calendar-language';
import { meetingCopy } from './meeting-language';
import { TeamCalendarView } from './TeamCalendarView';
import './manager-meeting.css';

type Props = {
  scope: DeviceManagerScope;
  question: string;
  cardId?: string | null;
  disabled: boolean;
  onEditing: (value: boolean) => void;
};

/** Asking for a draft is local. It does not send the question to the model or the team. */
export function ManagerMeeting(props: Props) {
  const action = meetingAction(props.question);
  if (!action || !window.studio.teamCalendarEvents || !window.studio.saveTeamCalendarEvent) return null;
  return <MeetingButton key={JSON.stringify([props.scope, props.cardId, props.question])} {...props} action={action} />;
}

function MeetingButton(props: Props & { action: MeetingAction }) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (saved) return <span role="status">{props.action === 'cancel' ? t.cancelledEvent : t.saved}</span>;
  return <>
    <button className="text-button manager-meeting-button" type="button" disabled={props.disabled} aria-haspopup="dialog"
      onClick={() => setOpen(true)}><CalendarDays size={15} aria-hidden />{meetingCopy(language)(props.action)}</button>
    {open && createPortal(<MeetingDialog {...props} close={() => setOpen(false)} confirm={() => setSaved(true)} />, document.body)}
  </>;
}

function MeetingDialog({ scope, question, cardId, action, onEditing, close, confirm }: Props & {
  action: MeetingAction; close: () => void; confirm: () => void;
}) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const copy = meetingCopy(language);
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const guard = useRef<() => boolean>(undefined);
  const register = useCallback((fn: () => boolean) => {
    guard.current = fn;
    return () => { guard.current = undefined; };
  }, []);
  const dismiss = () => { if (!guard.current || guard.current()) close(); };
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    onEditing(true);
    return () => { node.close(); onEditing(false); };
  }, [onEditing]);

  const { workspaceId, projectId, memberId } = scope;
  const { data, error } = useTeamProjectRead({ workspaceId, projectId, expectedMemberId: memberId },
    async (target, { project, member }) => {
      if (project.archived || !project.canManageTask || !['owner', 'admin'].includes(member.role)) return null;
      const [members, board, calendar] = await Promise.all([
        window.studio.teamProjectMembers(target), window.studio.teamBoard(target),
        action === 'create' ? undefined : window.studio.teamCalendarEvents(target),
      ]);
      if (board.projectPauseState !== 'active' || !members.some(row => row.id === memberId) ||
        (calendar && (calendar.projectId !== projectId || calendar.truncated)) ||
        (cardId && !board.cards.some(row => row.id === cardId))) throw Error();
      const proposal = meetingProposal(question, action, calendar?.events ?? [], { projectId, memberId, cardId });
      return { members, cards: board.cards, proposal };
    });

  return <dialog ref={dialog} className="manager-meeting" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
    <header>
      <h2 id={title}>{copy(action)}</h2>
      <button className="icon-button" type="button" aria-label={copy('dismiss')} onClick={dismiss}>
        <X size={18} aria-hidden /></button>
    </header>
    {error ? <p role="alert">{t.access}</p> : data === undefined ? <p role="status">{t.loadingCalendar}</p>
      : data === null ? <p role="alert">{copy('denied')}</p> : !data.proposal ? <p role="alert">{copy('find')}</p>
      : <>
        <p>{copy('sharing')}</p>
        {data.proposal.original && <p>{t.event} · <bdi>{data.proposal.original.title}</bdi> ·
          {' '}{new Date(data.proposal.original.startsAt).toLocaleString(language)}</p>}
        <TeamCalendarView workspaceId={workspaceId} projectId={projectId} currentMemberId={memberId}
          members={data.members} cards={data.cards} canManage registerLeaveGuard={register}
          proposal={data.proposal} onConfirmed={confirm} onOpenCard={() => {}} />
        <p>{copy('closed')}</p>
      </>}
  </dialog>;
}
