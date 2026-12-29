import { useLayoutEffect, type ReactNode } from 'react';
import { useModalDialog } from '../use-modal-dialog';
import './project-folder-field.css';

export function ProjectFolderDialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const dialog = useModalDialog();
  useLayoutEffect(() => {
    const goal = dialog.current?.querySelector('textarea');
    const field = goal && !goal.value ? goal : dialog.current?.querySelector('input');
    field?.focus({ preventScroll: true });
  }, [dialog]);
  return <dialog ref={dialog} className="project-folder-modal" aria-labelledby="project-folder-heading"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); onClose(); }}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    {children}
  </dialog>;
}
