import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ClipboardPaste, X } from 'lucide-react';
import type { CloudInvitationPreview } from '../../shared/cloud-account';
import { cloudAccountError, cloudInvite } from './TeamCloudAccount';

const roles = { owner: 'Owner', admin: 'Admin', editor: 'Mitglied', developer: 'Entwicklung', viewer: 'Ansicht' };
const expired = 'Diese Einladung ist abgelaufen. Bitte um einen neuen Code.';

export function useInvitationCheck(code: string, origin: string | null) {
  const request = useRef(0);
  const checking = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [preview, setPreview] = useState<CloudInvitationPreview | null>(null);

  useLayoutEffect(() => {
    setPreview(null);
    setProblem('');
    checking.current = false;
    setBusy(false);
    return () => { request.current++; };
  }, [code, origin]);

  useLayoutEffect(() => {
    if (!preview) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const remaining = Date.parse(preview!.expiresAt) - Date.now();
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 60_000));
      else { setPreview(null); setProblem(expired); }
    }
    function visible() { clearTimeout(timer); check(); }
    check();
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [preview]);

  async function inspect() {
    if (!origin || !cloudInvite.test(code) || checking.current) return;
    const token = ++request.current;
    checking.current = true;
    setBusy(true); setProblem('');
    try {
      const result = await window.studio.previewCloudInvitation(code);
      if (request.current !== token) return;
      if (!(Date.parse(result.expiresAt) > Date.now())) setProblem(expired);
      else setPreview(result);
    } catch (reason) {
      if (request.current !== token) return;
      const message = reason instanceof Error ? reason.message : '';
      setProblem(message.endsWith('CLOUD_INVALID')
        ? 'Dieser Code ist ungültig, abgelaufen oder schon eingelöst. Bitte um einen neuen Code.'
        : /CLOUD_(FULL|LIMIT|LOCKED|UPDATE)$/.test(message) ? cloudAccountError(reason, false)
          : 'Die Einladung konnte nicht geprüft werden. Prüfe deine Verbindung und versuche es erneut.');
    } finally {
      if (request.current === token) { checking.current = false; setBusy(false); }
    }
  }

  return { preview, busy, problem, inspect };
}

/** Never follow a supplied URL. Only unpack the two-line message for this configured origin. */
export function invitationText(text: string, origin?: string | null): string | null {
  const raw = text.trim();
  if (raw.length > 500) return null;
  if (/^(?:BLC1|BL1)\.[a-zA-Z0-9._-]+$/.test(raw)) return raw;
  const lines = raw.split(/\r?\n/);
  if (!origin || lines.length !== 2 || lines[0] !== origin + '/cloud/join' || !cloudInvite.test(lines[1]!)) return null;
  return lines[1]!;
}

export function InvitationCodeField({ value, busy, canPaste, origin, onChange }: {
  value: string; busy: boolean; canPaste: boolean; origin?: string | null; onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const token = useRef(0);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const edit = (value: string) => {
    token.current++;
    setFailed(false);
    setReading(false);
    onChange(value);
  };
  async function paste() {
    const current = ++token.current;
    setReading(true);
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!field.current || token.current !== current || field.current.disabled) return;
      const parsed = invitationText(text, origin);
      if (!parsed) throw Error();
      edit(parsed);
    } catch {
      if (token.current === current && field.current) { setFailed(true); field.current.focus(); }
    } finally { if (token.current === current && field.current) setReading(false); }
  }
  return <div className="team-code-field">
    <label>Einladungscode<input ref={field} autoFocus value={value} disabled={busy} onChange={event => edit(event.target.value)}
      onPaste={event => {
        const raw = event.clipboardData.getData('text');
        if (!/https?:|[\r\n]/i.test(raw)) return;
        event.preventDefault();
        const parsed = invitationText(raw, origin);
        if (!parsed) { edit(''); setFailed(true); return; }
        edit(parsed);
      }}
      required maxLength={500} autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="Code einfügen" /></label>
    {canPaste && (value ? <button type="button" className="icon-button" disabled={busy} aria-label="Code entfernen"
        onClick={() => { edit(''); field.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
      : <button type="button" className="secondary-button" disabled={reading || busy} onClick={() => void paste()}>
        <ClipboardPaste size={15} aria-hidden="true" />Einfügen</button>)}
    {failed && <p className="team-workspace-code-error" role="alert">Füge den vollständigen Code direkt ins Feld ein.</p>}
  </div>;
}

export function InvitationSummary({ preview, onChange, busy }: { preview: CloudInvitationPreview; onChange: () => void; busy: boolean }) {
  const { projectName, workspaceName, role, expiresAt } = preview;
  return <div className="team-code-summary" role="status">
    <div><bdi>{projectName}</bdi> <span>{roles[role]}</span>
      <button disabled={busy} className="text-button team-invitation-change" type="button" onClick={onChange}>Code ändern</button>
    </div>
    {workspaceName !== projectName && <span>Team <bdi>{workspaceName}</bdi></span>}
    <span>Gültig bis <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
    {role === 'viewer' && <span>Du kannst das Projekt ansehen. Änderungen und Agentenstarts sind gesperrt.</span>}
    {(role === 'developer' || role === 'editor') && <span>Für eigene Agentenstarts brauchst du eine Freigabe des Owners.</span>}
  </div>;
}

export function CheckInvitationButton({ problem, busy, origin, blocked }: {
  problem: string | null; busy: boolean; origin: string | null | undefined; blocked: boolean;
}) {
  if (origin === undefined) return <p role="status">Cloud-Adresse wird geprüft…</p>;
  if (!origin) return <p className="team-workspace-code-error" role="alert">Die Cloud-Anmeldung ist in dieser App nicht eingerichtet. Verwende die Teamversion, für die du den Code erhalten hast.</p>;
  return <>
    <p className="team-workspace-code-destination">Code bei <strong>{origin}</strong> prüfen. Du siehst zuerst Projekt und Rolle.</p>
    {problem && <p className="team-workspace-code-error" role="alert">{problem}</p>}
    <button type="submit" className="primary-button team-preview-invitation" disabled={busy || blocked}>
      {busy ? 'Einladung wird geprüft…' : 'Einladung prüfen'}<ArrowRight size={16} aria-hidden="true" />
    </button>
  </>;
}
