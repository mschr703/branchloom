import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ClipboardPaste, Eye, EyeOff, X } from 'lucide-react';
import type { CloudInvitationPreview } from '../../shared/cloud-account';
import { cloudInvitePattern, normalizeCloudInviteCode } from '../../shared/team-invite-code';
import { cloudAccountError } from './TeamCloudAccount';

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
    if (!origin || !cloudInvitePattern.test(code) || checking.current) return;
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
  if (text.length > 500) return null;
  const raw = text.trim();
  if (/^BL1\.[a-zA-Z0-9_-]{1,400}\.[a-zA-Z0-9_-]{43}$/.test(raw)) return raw;
  const lines = raw.split(/\r?\n/);
  if (lines.length === 1) return normalizeCloudInviteCode(raw);
  if (!origin || lines.length !== 2 || lines[0] !== origin + '/cloud/join') return null;
  return normalizeCloudInviteCode(lines[1]!);
}

export function useCodeVisibility() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    const timer = window.setTimeout(hide, 15_000);
    window.addEventListener('blur', hide);
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide); };
  }, [visible]);
  const label = visible ? 'Code verbergen' : 'Code für 15 Sekunden zeigen';
  const toggle = <button type="button" className="icon-button" aria-label={label} title={label}
    onClick={() => setVisible(!visible)}>
    {visible ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
  </button>;
  return { visible, toggle, hide: () => setVisible(false) };
}

export function InvitationCodeField({ value, busy, canPaste, origin, onChange }: {
  value: string; busy: boolean; canPaste: boolean; origin?: string | null; onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const token = useRef(0);
  const [failure, setFailure] = useState('');
  const [reading, setReading] = useState(false);
  const visibility = useCodeVisibility();
  // Keep the secret in the input property, out of the HTML value attribute.
  useLayoutEffect(() => {
    const input = field.current;
    if (input && input.value !== value) input.value = value;
  }, [value]);
  useLayoutEffect(() => {
    const input = field.current;
    return () => { if (input) input.value = ''; };
  }, []);
  const edit = (value: string) => {
    token.current++;
    if (!value) visibility.hide();
    setFailure('');
    setReading(false);
    onChange(value);
  };
  function insert(text: string) {
    const parsed = invitationText(text, origin);
    visibility.hide();
    edit(parsed ?? '');
    if (!parsed) setFailure('Einladung nicht erkannt. Prüfe, ob der Code vollständig ist und die Cloud-Adresse stimmt.');
    field.current?.focus();
  }
  async function paste() {
    const current = ++token.current;
    setReading(true);
    try {
      const text = await navigator.clipboard.readText();
      if (!field.current || token.current !== current || field.current.disabled) return;
      insert(text);
    } catch {
      if (token.current === current && field.current) {
        setFailure('Zwischenablage nicht verfügbar. Gib den Code ein oder füge ihn mit Strg+V ein.');
        field.current.focus();
      }
    } finally { if (token.current === current && field.current) setReading(false); }
  }
  return <div className="team-code-field">
    <label>Einladungscode<input ref={field} autoFocus type={visibility.visible ? 'text' : 'password'} disabled={busy}
      onChange={event => edit(event.target.value)}
      onPaste={event => {
        const raw = event.clipboardData.getData('text');
        if (value && !/[\r\n:/]/.test(raw)) { visibility.hide(); return; }
        event.preventDefault();
        insert(raw);
      }}
      required maxLength={500} autoComplete="off" autoCorrect="off" spellCheck={false} autoCapitalize="none" placeholder="Eingeben oder einfügen" /></label>
    {value && visibility.toggle}
    {canPaste && (value ? <button type="button" className="icon-button" disabled={busy} aria-label="Code entfernen"
        onClick={() => { edit(''); field.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
      : <button type="button" className="secondary-button" disabled={reading || busy} onClick={() => void paste()}>
        <ClipboardPaste size={15} aria-hidden="true" />{reading ? 'Lese…' : 'Einfügen'}</button>)}
    {failure && <p className="team-workspace-code-error" role="alert">{failure}</p>}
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

function entryHint(code: string): string {
  if (/^blc1\./i.test(code)) return 'Füge den langen Code vollständig ein. Achte auf Groß- und Kleinschreibung.';
  if (/[ilou]/i.test(code)) return 'Im Kurzcode kommen I, L, O und U nicht vor. Prüfe besonders die Ziffern 1 und 0.';
  const count = code.replace(/[ \t-]/g, '').length;
  if (count < 16) return `${count} von 16 Zeichen. Bindestriche sind optional.`;
  return 'Prüfe die vier Gruppen mit je vier Buchstaben oder Ziffern.';
}

export function CheckInvitationButton({ incompleteCode, problem, busy, origin, blocked }: {
  incompleteCode: string; problem: string | null; busy: boolean; origin: string | null | undefined; blocked: boolean;
}) {
  if (origin === undefined) return <p role="status">Cloud-Adresse wird geprüft…</p>;
  if (!origin) return <p className="team-workspace-code-error" role="alert">Die Cloud-Anmeldung ist in dieser App nicht eingerichtet. Verwende die Teamversion, für die du den Code erhalten hast.</p>;
  return <>
    {incompleteCode
      ? <p className="team-workspace-code-destination" role="status">{entryHint(incompleteCode)}</p>
      : <p className="team-workspace-code-destination">Code bei <strong>{origin}</strong> prüfen. Du siehst zuerst Projekt und Rolle.</p>}
    {problem && <p className="team-workspace-code-error" role="alert">{problem}</p>}
    <button type="submit" className="primary-button team-preview-invitation" disabled={busy || blocked}>
      {busy ? 'Einladung wird geprüft…' : 'Einladung prüfen'}<ArrowRight size={16} aria-hidden="true" />
    </button>
  </>;
}
