import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FEATURE_BODY, FEATURE_TITLE } from '../../shared/brainstorm';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';
import './hosted-draft.css';

type Props = {
  projectId: string; workspaceId: string;
  onDismiss: () => void;
} & (
  | { source?: 'local'; title: string; body: string; expectedMemberId?: never; onShared: (nodeId: string) => void }
  | { source: 'manual'; expectedMemberId: string; title?: never; body?: never; onShared: (nodeId: string, title: string) => void }
);

async function resolveTarget({ projectId, workspaceId, source, expectedMemberId }: Props) {
  if (source !== 'manual') {
    // Previewing a local source must not resume a stopped coordinator or bypass its project link.
    const linked = await window.studio.teamProjectLink(projectId);
    if (linked?.workspaceId !== workspaceId) return null;
  }
  const workspace = await window.studio.teamWorkspace(workspaceId);
  const target = workspace.projects.find(item => item.id === projectId);
  const { member } = workspace;
  if (!target || !member?.id || member.revokedAt || member.workspaceId !== workspaceId ||
    (source === 'manual' ? member.id !== expectedMemberId : member.role !== 'owner')) return null;
  return { name: target.name, team: workspace.workspaceName, memberId: member.id, writable: target.canEditDraft };
}

/** Only the linked owner can start from a local source. Other team members always start with blank fields. */
export function HostedDraftPreview(props: Props) {
  const key = JSON.stringify([props.workspaceId, props.projectId, props.source, props.expectedMemberId]);
  return <DraftDialog key={key} {...props} />;
}

function DraftDialog(props: Props) {
  const { projectId, workspaceId, onDismiss } = props;
  const manual = props.source === 'manual';
  const t = useTeamRunText();
  const [heading, setHeading] = useState(manual ? '' : props.title);
  const [content, setContent] = useState(manual ? '' : props.body);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof resolveTarget>>>();
  const [problem, setProblem] = useState<TeamRunPhrase | ''>('');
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
    void resolveTarget(props).catch(() => null).then(target => {
      if (!active) return;
      if (target) setAccess(target);
      else setProblem('Teamzugriff nicht bestätigt. Öffne das gemeinsame Whiteboard und prüfe die Verbindung.');
    });
    return () => { live.current = active = false; node.close(); };
  }, [projectId, workspaceId]);

  const title = heading.trim(), body = content.trim();
  const valid = title && body && title.length <= FEATURE_TITLE && body.length <= FEATURE_BODY;
  function deny() {
    setAccess(undefined);
    setProblem('Der Zugang oder das Projekt hat sich geändert. Prüfe den Entwurf erneut.');
  }
  function dismiss() {
    if (pending.current) return;
    if (manual && access?.writable && !submitted && (title || body) && !window.confirm(t('Ungespeicherte Idee verwerfen?'))) return;
    onDismiss();
  }
  async function share() {
    if (!access?.writable || !valid || pending.current || !live.current) return;
    pending.current = true;
    setBusy(true);
    setProblem('');
    try {
      const current = await resolveTarget(props);
      if (!live.current) return;
      if (!current?.writable || current.memberId !== access.memberId || current.name !== access.name || current.team !== access.team) {
        deny();
        return;
      }
      setSubmitted(true);
      const id = await window.studio.shareBrainstormFeature({
        projectId, workspaceId, expectedMemberId: access.memberId, mutationId, title, body,
      });
      if (!live.current) return;
      if (!id?.trim()) throw new Error();
      if (manual) props.onShared(id, title);
      else props.onShared(id);
    } catch (reason) {
      if (!live.current) return;
      if (/access was revoked|not permitted|account changed|not saved on this device|Teamkonto hat sich geändert|Keine Berechtigung|HTTP 40[13]/i.test(String(reason))) deny();
      else setProblem('Teilen nicht bestätigt. Prüfe das Whiteboard und offene Änderungen, bevor du den Entwurf erneut teilst.');
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }

  return createPortal(<dialog className="team-access-dialog hosted-draft" ref={dialog} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header>
      <div><h2 id={label}>{manual ? t('Eigene Idee fürs Team') : t('Entwurf fürs Team prüfen')}</h2>
        {access ? <p>{[access.team, access.name].filter(Boolean).join(' / ')} · {t('Whiteboard')}</p> : null}
      </div>
    </header>
    {access?.writable ? <>
      <p>{manual ? t('Erst beim Teilen sehen alle im Projekt Titel und Text als Entwurf. Das private Gespräch bleibt bei dir.')
        : t('Alle im Projekt sehen nur diese Kopie. Verlauf und Quellenliste werden nicht angehängt.')}</p>
      <label>{t('Titel')}<input autoFocus={manual} value={heading} readOnly={submitted || busy} onChange={event => setHeading(event.target.value)} /></label>
      <label>{t('Text')}<textarea rows={6} value={content} readOnly={submitted || busy} onChange={event => setContent(event.target.value)} /></label>
      <small aria-live="polite">{title.length > FEATURE_TITLE ? t('Titel bitte auf {0} Zeichen kürzen.', FEATURE_TITLE)
        : body.length > FEATURE_BODY ? t('Text bitte um {0} Zeichen kürzen.', body.length - FEATURE_BODY)
        : !title || !body ? t('Titel und Text ergänzen.') : t('{0} / {1} Zeichen', body.length, FEATURE_BODY)}</small>
    </> : !problem && <p role="status">{access ? t('Du hast hier keine Schreibrechte.') : t('Projektzugriff prüfen …')}</p>}
    {problem && <p className="inline-error" role="alert">{t(problem)}</p>}
    <footer>
      <button type="button" className="secondary-button" disabled={busy} onClick={dismiss}>{submitted ? t('Schließen') : t('Abbrechen')}</button>
      {access?.writable && <button type="button" className="primary-button" disabled={busy || !valid}
        onClick={() => void share()}>{busy ? t('Wird geteilt …') : submitted ? t('Erneut versuchen') : t('Im Team-Whiteboard teilen')}</button>}
    </footer>
  </dialog>, document.body);
}
