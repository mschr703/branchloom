import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FEATURE_BODY, FEATURE_TITLE } from '../../shared/brainstorm';
import './hosted-draft.css';

interface Props {
  projectId: string; workspaceId: string;
  title: string; body: string;
  onDismiss: () => void;
  onShared: (nodeId: string) => void;
}

async function resolveTarget(projectId: string, workspaceId: string) {
  const linked = await window.studio.teamProjectLink(projectId);
  if (linked?.workspaceId !== workspaceId) throw new Error();
  // Previewing private text must not resume a stopped coordinator.
  const workspace = await window.studio.teamWorkspace(workspaceId);
  const target = workspace.projects.find(item => item.id === projectId);
  const { member } = workspace;
  if (!target || !member?.id || member.workspaceId !== workspaceId || member.role !== 'owner') throw new Error();
  return { name: target.name, team: workspace.workspaceName, memberId: member.id, writable: target.canEditDraft };
}

/** A reviewed copy. Local source references, transcripts and note IDs stay off the shared canvas. */
export function HostedDraftPreview({ projectId, workspaceId, title, body, onDismiss, onShared }: Props) {
  const [heading, setHeading] = useState(title);
  const [content, setContent] = useState(body);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof resolveTarget>>>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [mutationId] = useState(() => crypto.randomUUID());
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const live = useRef(false);
  const label = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    live.current = true;
    let active = true;
    node.showModal();
    void resolveTarget(projectId, workspaceId).then(target => {
      if (active) setAccess(target);
    }, () => {
      if (active) setProblem('Teamzugriff nicht bestätigt. Öffne das gemeinsame Whiteboard und prüfe die Verbindung.');
    });
    return () => { live.current = active = false; node.close(); };
  }, [projectId, workspaceId]);

  const t = heading.trim(), b = content.trim();
  const valid = t && b && t.length <= FEATURE_TITLE && b.length <= FEATURE_BODY;
  async function share() {
    if (!access?.writable || !valid || pending.current || !live.current) return;
    pending.current = true;
    setBusy(true);
    setProblem('');
    try {
      const current = await resolveTarget(projectId, workspaceId);
      if (!live.current) return;
      if (!current.writable || current.memberId !== access.memberId || current.name !== access.name) {
        setProblem('Der Zugang oder das Projekt hat sich geändert. Prüfe den Entwurf erneut.');
        return;
      }
      setSubmitted(true);
      const id = await window.studio.shareBrainstormFeature({
        projectId, workspaceId, expectedMemberId: access.memberId, mutationId, title: t, body: b,
      });
      if (live.current) onShared(id);
    } catch {
      if (live.current) setProblem('Teilen nicht bestätigt. Prüfe das Whiteboard und offene Änderungen, bevor du den Entwurf erneut teilst.');
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }

  return createPortal(<dialog className="team-access-dialog hosted-draft" ref={dialog} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); if (!pending.current) onDismiss(); }}>
    <header>
      <div><h2 id={label}>Entwurf fürs Team prüfen</h2>
        {access ? <p>{[access.team, access.name].filter(Boolean).join(' / ')} · Whiteboard</p> : null}
      </div>
    </header>
    {access?.writable ? <>
      <p>Alle im Projekt sehen nur diese Kopie. Verlauf und Quellenliste werden nicht angehängt.</p>
      <label>Titel<input value={heading} readOnly={submitted || busy} onChange={event => setHeading(event.target.value)} /></label>
      <label>Text<textarea rows={6} value={content} readOnly={submitted || busy} onChange={event => setContent(event.target.value)} /></label>
      <small aria-live="polite">{t.length > FEATURE_TITLE ? `Titel bitte auf ${FEATURE_TITLE} Zeichen kürzen.`
        : b.length > FEATURE_BODY ? `Text bitte um ${b.length - FEATURE_BODY} Zeichen kürzen.`
        : !t || !b ? 'Titel und Text ergänzen.' : `${b.length} / ${FEATURE_BODY} Zeichen`}</small>
    </> : !problem && <p role="status">{access ? 'Du hast hier keine Schreibrechte.' : 'Projektzugriff prüfen …'}</p>}
    {problem && <p className="inline-error" role="alert">{problem}</p>}
    <footer>
      <button type="button" className="secondary-button" disabled={busy} onClick={onDismiss}>{submitted ? 'Schließen' : 'Abbrechen'}</button>
      {access?.writable && <button type="button" className="primary-button" disabled={busy || !valid}
        onClick={() => void share()}>{busy ? 'Wird geteilt …' : submitted ? 'Erneut versuchen' : 'Im Team-Whiteboard teilen'}</button>}
    </footer>
  </dialog>, document.body);
}
