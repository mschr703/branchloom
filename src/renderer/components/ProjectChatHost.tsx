import { useUiLanguage } from '../ui-language';
import { feedCopy } from './agent-feed-copy';
import { projectChatText } from './project-chat-language';
import { chatWindowText } from './project-chat-window-language';
import { useProjectChatWindow, type ChangeChatSide } from './useProjectChatWindow';
import { chatCount, shortCount } from './ProjectChatLauncher';
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Bot, LockKeyhole, Maximize2, Minimize2, PanelRightClose, PanelRightOpen, UsersRound, X } from 'lucide-react';

interface Props {
  page: boolean;
  open: boolean;
  side?: boolean;
  onSideChange?: ChangeChatSide;
  onClose: () => void;
  children: ReactNode;
  projectName?: string;
  privateManager?: boolean;
  scope?: 'team' | 'private' | 'agents';
  onAgents?: () => void;
  onReturnToTeam?: () => void;
  unread?: number;
  /** New team messages that are meant for this person. */
  mentions?: number;
  /** New messages of other members. */
  teamUnread?: number;
  onScope?: (scope: 'team' | 'private') => void;
}

const keys = 'ArrowLeft ArrowRight ArrowUp ArrowDown Home';

/** Keep one non-modal conversation mounted while the user works on the board. */
export function ProjectChatHost({ page, open, side, onSideChange, onClose, children, scope, onScope, onAgents, onReturnToTeam, unread, teamUnread, mentions, projectName, privateManager }: Props) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  const text = chatWindowText(language);
  const layer = useRef<HTMLDialogElement>(null);
  const hadChatFocus = useRef(false);
  const lastColumn = useRef<DOMRect | null>(null);
  const attached = !!side && open && !page;
  const floating = open && !page && !attached;
  const mode = page ? 'page' : attached ? 'side' : 'dock';
  const frame = useProjectChatWindow(floating || attached, attached, layer, onSideChange);
  const sideAction = text(attached ? 'float' : 'dock');
  const movable = floating && !frame.maximized;
  const maximize = text(frame.maximized ? 'restore' : 'maximize');
  const news = !!teamUnread && <span className="chat-unread" aria-label={t.newTeamMessages + ' · ' + teamUnread}>{chatCount(teamUnread, mentions)}</span>;
  useLayoutEffect(() => {
    const dialog = layer.current!;
    const previous = document.activeElement;
    const focusChat = (floating && !frame.isPulling()) || (attached && (hadChatFocus.current || dialog.contains(previous)));
    hadChatFocus.current = false;
    if (page) dialog.show?.();
    else if ((floating || attached) && !dialog.open) {
      // show() normally focuses its first control. An automatically opened
      // column must leave an ongoing edit on the board undisturbed.
      if (!focusChat) dialog.inert = true;
      try { dialog.show?.(); } finally { dialog.inert = false; }
      if (!focusChat && previous instanceof HTMLElement && document.activeElement !== previous)
        previous.focus({ preventScroll: true });
    }
    if (floating) {
      const from = lastColumn.current;
      const panel = dialog.querySelector<HTMLElement>('.project-chat-host')!;
      panel.toggleAttribute('data-drag-out', frame.isPulling());
      // Slide the title bar from the former column to the saved floating frame.
      const dx = from ? from.left + from.width / 2 - panel.offsetLeft - panel.offsetWidth / 2 : 0;
      const dy = from ? from.top - panel.offsetTop : 3;
      panel.style.setProperty('--chat-entry', dx + 'px ' + dy + 'px');
    }
    lastColumn.current = null;
    if (focusChat) {
      // Prefer the composer, or a toolbar control while a team is checking access.
      const fields = dialog.querySelectorAll<HTMLElement>('.wb-chat-private textarea:enabled, .wb-chat-private select:enabled, #work-message:enabled, #project-chat-message:enabled, #cloud-private-message:enabled, #team-discussion-body:enabled');
      const composer = Array.from(fields).find(field => !field.closest('[hidden], [inert]'));
      const target = composer ?? dialog.querySelector<HTMLElement>('.project-chat-scope button[aria-current], .project-chat-close');
      target?.focus({ preventScroll: true });
    }
    return () => {
      hadChatFocus.current = (page || floating || attached) && dialog.contains(document.activeElement);
      if (dialog.open && !frame.isPulling()) dialog.close();
      // React may restore the old selection during this commit. Return focus
      // afterwards, unless another dialog or a new destination took it.
      if (floating && previous instanceof HTMLElement) queueMicrotask(() => {
        if (!dialog.open && !dialog.querySelector('.project-chat-host:not([hidden])') && previous.isConnected &&
            (document.activeElement === document.body || dialog.contains(document.activeElement)))
          previous.focus({ preventScroll: true });
      });
    };
  }, [page, floating, attached]);

  // At cleanup React has already switched the dialog to its full-screen layer.
  // Read the column while it is visible, including after a resize.
  useLayoutEffect(() => {
    if (attached) lastColumn.current = layer.current!.getBoundingClientRect();
  }, [attached, frame.column.width, frame.view]);

  function innerPanel() {
    const overlays = layer.current?.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], .project-chat-info[aria-expanded="true"]');
    return overlays && Array.from(overlays).some(item => !item.closest('[hidden]'));
  }
  function closeOrCancelDrag() {
    if ((!floating && !attached) || innerPanel()) return;
    if (!frame.cancel()) onClose();
  }

  return <dialog ref={layer} className={`project-chat-layer ${mode}`} aria-label={t.chat} aria-description={projectName || undefined}
    style={attached ? { '--project-chat-side-width': frame.column.width + 'px' } as CSSProperties : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || (!floating && !attached)) return;
      event.stopPropagation();
      if (event.defaultPrevented || event.nativeEvent.isComposing || innerPanel()) return;
      event.preventDefault();
      closeOrCancelDrag();
    }}
    onCancel={event => {
      if (event.target !== layer.current || event.defaultPrevented) return;
      event.preventDefault();
      if (event.currentTarget.contains(document.activeElement)) closeOrCancelDrag();
    }}>
    {frame.preview && floating && <div className="project-chat-snap-preview" aria-hidden="true" style={frame.preview} />}
    <div className={`project-chat-host ${mode}`} hidden={!page && !open}
      style={floating ? frame.rect : undefined} data-maximized={floating && frame.maximized ? 'true' : undefined}>
      <div className="project-chat-bar">
        {scope && <nav className="project-chat-scope" aria-label={t.chatScope}>
          {onScope ? <>
            <button type="button" aria-current={scope === 'private' ? 'page' : undefined} title={t.privateTab} onClick={() => onScope('private')}>
              <LockKeyhole size={15} aria-hidden="true" />{t.private}</button>
            <button type="button" aria-current={scope === 'team' ? 'page' : undefined} onClick={() => onScope('team')}>
              <UsersRound size={16} aria-hidden="true" />{t.team}{news}</button>
          </> : scope === 'agents' ? <button type="button" onClick={onReturnToTeam}>
            <UsersRound size={16} aria-hidden />{t.team}{news}</button> : privateManager ? <strong><LockKeyhole size={15} aria-hidden="true" />{t.privateManager}</strong>
            : <strong><UsersRound size={17} aria-hidden="true" />{t.teamChat}</strong>}
          {onAgents && <button className="agent-feed-tab" type="button" aria-current={scope === 'agents' ? 'page' : undefined}
            onClick={onAgents}><Bot size={16} aria-hidden />{feedCopy(language)('agents')}
            {!!unread && <span className="agent-tab-unread">{shortCount(unread)}</span>}</button>}
        </nav>}
        {(floating || (attached && onSideChange)) && <div className="project-chat-drag" role="group" tabIndex={movable ? 0 : undefined}
          aria-label={attached ? text('pull') : movable ? text('move') : undefined} aria-keyshortcuts={movable ? keys : undefined}
          aria-description={movable ? text('moveKeys') : undefined}
          title={attached ? text('pull') : movable ? text('move') + ' · ' + text('moveKeys') : maximize}
          onPointerDown={event => frame.begin('move', event)} onDoubleClick={attached ? () => onSideChange?.(false) : frame.toggle}
          onKeyDown={movable ? event => frame.keyboard('move', event) : undefined}>
          {(movable || attached) && <span className="chat-window-grip" aria-hidden="true" />}
        </div>}
        {(floating || attached) && <div className="project-chat-window-actions">
          {onSideChange && <button type="button" className="project-chat-side-toggle icon-button" aria-label={sideAction}
            title={sideAction} onClick={() => onSideChange(!attached)}>
            {attached ? <PanelRightClose size={17} aria-hidden /> : <PanelRightOpen size={17} aria-hidden />}
          </button>}
          {floating && <button type="button" className="project-chat-maximize icon-button" aria-label={maximize}
            title={maximize} onClick={frame.toggle}>
            {frame.maximized ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
          </button>}
          <button type="button" className="project-chat-close icon-button" aria-label={t.closeChat}
            title={t.closeChat} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>}
      </div>
      {children}
      {attached && <span className="project-chat-side-resize" role="separator" aria-orientation="vertical" tabIndex={0}
        aria-valuemin={frame.column.min} aria-valuemax={frame.column.max} aria-valuenow={frame.column.width}
        aria-label={text('width')} aria-description={text('widthKeys')} aria-keyshortcuts="ArrowLeft ArrowRight Home"
        title={text('width') + ' · ' + text('widthKeys')} onDoubleClick={() => frame.resetWidth()}
        onPointerDown={event => frame.begin('side', event)} onKeyDown={event => frame.keyboard('side', event)} />}
      {movable && <>
        {(['left', 'top', 'right', 'bottom'] as const).map(edge =>
          <span key={edge} className="project-chat-edge" data-edge={edge} aria-hidden="true"
            onPointerDown={event => frame.begin(edge, event)} />)}
        <span className="project-chat-resize" role="group" tabIndex={0} aria-keyshortcuts={keys}
          aria-label={text('resize')} aria-description={text('resizeKeys')} title={text('resize') + ' · ' + text('resizeKeys')}
          onPointerDown={event => frame.begin('resize', event)} onKeyDown={event => frame.keyboard('resize', event)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round"><path d="M3 13 13 3M8 13 13 8" /></svg>
        </span>
      </>}
    </div>
  </dialog>;
}
