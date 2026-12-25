import { useUiLanguage } from '../ui-language';
import { githubCondition, teamAccessText, teamRoleName } from './team-access-language';
import { languageLocale, type LanguagePreference } from '../language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ClipboardPaste, Eye, EyeOff, X } from 'lucide-react';
import type { CloudInvitationPreview } from '../../shared/cloud-account';
import { cloudInvitePattern, normalizeCloudInviteCode } from '../../shared/team-invite-code';
import { betaTeamCode } from '../../shared/personal-account';
import { accountText } from './account-language';
import { cloudAccountError } from './TeamCloudAccount';

export function useInvitationCheck(code: string, origin: string | null) {
  const language = useUiLanguage();
  const t = teamAccessText[language];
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
      else { setPreview(null); setProblem(t.expired); }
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
      if (!(Date.parse(result.expiresAt) > Date.now())) setProblem(t.expired);
      else setPreview(result);
    } catch (reason) {
      if (request.current !== token) return;
      const message = reason instanceof Error ? reason.message : '';
      setProblem(message.endsWith('CLOUD_INVALID')
        ? t.invalidCode
        : /CLOUD_(FULL|LIMIT|LOCKED|UPDATE)$/.test(message) ? cloudAccountError(reason, false, false, language)
          : t.checkFailed);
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
  const t = teamAccessText[useUiLanguage()];
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    const timer = window.setTimeout(hide, 15_000);
    window.addEventListener('blur', hide);
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide); };
  }, [visible]);
  const label = visible ? t.hideCode : t.showCode;
  const toggle = <button type="button" className="icon-button" aria-label={label} title={label}
    onClick={() => setVisible(!visible)}>
    {visible ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
  </button>;
  return { visible, toggle, hide: () => setVisible(false) };
}

export function InvitationCodeField({ value, busy, canPaste, origin, onChange }: {
  value: string; busy: boolean; canPaste: boolean; origin?: string | null; onChange: (value: string) => void;
}) {
  const t = teamAccessText[useUiLanguage()];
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
    const parsed = origin && text.length <= 500 && betaTeamCode(text.trim()) ? text.trim() : invitationText(text, origin);
    visibility.hide();
    edit(parsed ?? '');
    if (!parsed) setFailure(t.unknownCode);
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
        setFailure(t.clipboardError);
        field.current.focus();
      }
    } finally { if (token.current === current && field.current) setReading(false); }
  }
  return <div className="team-code-field">
    <label>{t.invitationCode}<input ref={field} autoFocus type={visibility.visible ? 'text' : 'password'} disabled={busy}
      onChange={event => edit(event.target.value)}
      onPaste={event => {
        const raw = event.clipboardData.getData('text');
        if (value && !/[\r\n:/]/.test(raw)) { visibility.hide(); return; }
        event.preventDefault();
        insert(raw);
      }}
      required maxLength={500} autoComplete="off" autoCorrect="off" spellCheck={false} autoCapitalize="none" placeholder={t.codePlaceholder} /></label>
    {value && visibility.toggle}
    {canPaste && (value ? <button type="button" className="icon-button" disabled={busy} aria-label={t.removeCode}
        onClick={() => { edit(''); field.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
      : <button type="button" className="secondary-button" disabled={reading || busy} onClick={() => void paste()}>
        <ClipboardPaste size={15} aria-hidden="true" />{reading ? t.reading : t.paste}</button>)}
    {failure && <p className="team-workspace-code-error" role="alert">{failure}</p>}
  </div>;
}

export function InvitationSummary({ preview, onChange, busy }: { preview: CloudInvitationPreview; onChange: () => void; busy: boolean }) {
  const language = useUiLanguage();
  const t = teamAccessText[language];
  const { projectName, workspaceName, role, planningOnly, githubRequired, expiresAt } = preview;
  return <div className="team-code-summary" role="status">
    <div><bdi>{projectName}</bdi> <span>{teamRoleName(language, preview)}</span>
      <button disabled={busy} className="text-button team-invitation-change" type="button" onClick={onChange}>{t.changeCode}</button>
    </div>
    {workspaceName !== projectName && <span>{t.team} <bdi>{workspaceName}</bdi></span>}
    <span>{t.validUntil} <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
    {role === 'viewer' && <span>{t.viewerHint}</span>}
    {planningOnly ? <span>{t.plannerHint}</span> : (role === 'developer' || role === 'editor') && <span>{t.agentApproval}</span>}
    {githubRequired !== undefined && <span>{githubCondition(language, githubRequired)}</span>}
  </div>;
}

function entryHint(code: string, language: LanguagePreference): string {
  const t = teamAccessText[language];
  if (/^blc1\./i.test(code)) return t.longCode;
  if (/[ilou]/i.test(code)) return t.ambiguous;
  const count = code.replace(/[ \t-]/g, '').length;
  if (count < 16) return `${count} ${t.progress}`;
  return t.groups;
}

export function CheckInvitationButton({ incompleteCode, problem, busy, origin, blocked, onRedeemBeta }: {
  incompleteCode: string; problem: string | null; busy: boolean; origin: string | null | undefined; blocked: boolean;
  onRedeemBeta?: () => void;
}) {
  const language = useUiLanguage();
  const t = teamAccessText[language];
  if (origin === undefined) return <p role="status">{t.checkingCloud}</p>;
  if (!origin) return <p className="team-workspace-code-error" role="alert">{t.wrongApp}</p>;
  if (incompleteCode.startsWith('BLB1.')) {
    const account = accountText(language);
    return <>
      <p className="team-workspace-code-destination" role="status">{account('betaPurpose')}</p>
      {onRedeemBeta && <button type="button" className="text-button" disabled={busy} onClick={onRedeemBeta}>
        {account('redeemBeta')}
      </button>}
    </>;
  }
  return <>
    {incompleteCode
      ? <p className="team-workspace-code-destination" role="status">{entryHint(incompleteCode, language)}</p>
      : <p className="team-workspace-code-destination">{t.checkAt} <strong>{origin}</strong>{language === 'de' ? ' ' : ''}{t.checkHint}</p>}
    {problem && <p className="team-workspace-code-error" role="alert">{problem}</p>}
    <button type="submit" className="primary-button team-preview-invitation" disabled={busy || blocked}>
      {busy ? t.checkingInvite : t.checkInvite}<ArrowRight size={16} aria-hidden="true" />
    </button>
  </>;
}
