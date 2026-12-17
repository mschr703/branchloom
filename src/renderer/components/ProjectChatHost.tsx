import { useUiLanguage } from '../ui-language';
import { projectChatText } from './project-chat-language';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { LockKeyhole, UsersRound, X } from 'lucide-react';

interface Props {
  page: boolean;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  projectName?: string;
  privateManager?: boolean;
  scope?: 'team' | 'private';
  onScope?: (scope: 'team' | 'private') => void;
}

/** Keep drafts mounted. The native modal isolates focus from the underlying card editor. */
export function ProjectChatHost({ page, open, onClose, children, scope, onScope, projectName, privateManager }: Props) {
  const t = projectChatText[useUiLanguage()];
  const layer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = layer.current!;
    if (page) dialog.show?.();
    else if (open) dialog.showModal?.();
    return () => { if (dialog.open) dialog.close(); };
  }, [page, open]);

  useEffect(() => {
    if (page || !open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !layer.current?.querySelector('dialog[open]')) {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [page, open, onClose]);

  return <dialog ref={layer} className={`project-chat-layer ${page ? 'page' : 'dock'}`} aria-label={t.chat}
    onKeyDown={event => {
      if (event.key === 'Escape' && !page) {
        event.stopPropagation();
        if (!event.defaultPrevented && !layer.current?.querySelector('dialog[open]')) {
          event.preventDefault(); onClose();
        }
      }
    }}
    onCancel={event => { event.preventDefault(); if (!page && event.target === layer.current) onClose(); }}>
    {!page && open ? <button className="project-chat-backdrop" type="button" tabIndex={-1}
      aria-label={t.clickOutside} onClick={onClose} /> : null}
    <div className={`project-chat-host ${page ? 'page' : 'dock'}`} hidden={!page && !open}>
      <div className="project-chat-bar">
        {scope && <nav className="project-chat-scope" aria-label={t.chatScope}>
          {onScope ? <>
            <button type="button" aria-current={scope === 'private' ? 'page' : undefined} onClick={() => onScope('private')}>
              <LockKeyhole size={15} aria-hidden="true" />{t.private}</button>
            <button type="button" aria-current={scope === 'team' ? 'page' : undefined} onClick={() => onScope('team')}>
              <UsersRound size={16} aria-hidden="true" />{t.team}</button>
          </> : privateManager ? <strong><LockKeyhole size={15} aria-hidden="true" />{t.privateManager}</strong>
            : <strong><UsersRound size={17} aria-hidden="true" />{t.teamChat}</strong>}
        </nav>}
        <strong className="project-chat-name" title={projectName}>{projectName}</strong>
        {!page && open ? <button type="button" className="project-chat-close icon-button" aria-label={t.closeChat}
          title={t.closeChat} onClick={onClose}><X size={17} aria-hidden="true" /></button> : null}
      </div>
      {children}
    </div>
  </dialog>;
}
