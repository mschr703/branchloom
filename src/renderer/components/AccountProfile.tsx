import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import type { AccountAction, AccountInvitation, PersonalProfile } from '../../shared/personal-account';
import { validProfileName } from '../../shared/team-profile';
import { validBackupCode, validTotp, type PersonalMfaAction } from '../../shared/account-security';
import { FactorField } from './AccountMfa';
import { factorText } from './factor-language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';
import { AccountGithub, type GithubAccount } from './AccountGithub';
import { githubText } from './account-github-language';
import { readCloudCredentials, TeamCloudAccountFields, useCloudOrigin } from './TeamCloudAccount';
import { InvitationSummary } from './TeamInvitationCheck';
import { usePreviewExpiry } from './useAccountExpiry';
import { makePortrait, memberMonogram, Portrait } from './TeamProfile';

type Action = { busy: boolean; submit: (action: AccountAction, challenge?: () => void) => Promise<boolean> };

export function PersonalLogin({ register, change, busy, submit, reset, clearError, known, invited }: Action & {
  known?: string | null; invited: boolean;
  register: boolean; change: () => void; clearError: () => void;
  reset: (action: Extract<PersonalMfaAction, { action: 'reset' }>) => Promise<boolean>;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const origin = useCloudOrigin(true);
  const [problem, setProblem] = useState('');
  const [stage, setStage] = useState<'login' | 'factor' | 'reset' | 'done'>('login');
  const f = factorText(language);
  function restart() { setProblem(''); clearError(); setStage('login'); }
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy || !origin) return;
    const values = readCloudCredentials(form, language);
    if ('error' in values) { setProblem(values.error); return; }
    const displayName = form.querySelector<HTMLInputElement>('[name="displayName"]')?.value.trim();
    if (register && !validProfileName(displayName)) { setProblem(a.yourName); return; }
    setProblem(''); clearError();
    if (stage === 'reset') {
      const field = form.querySelector<HTMLInputElement>('[name="backupCode"]')!;
      const backupCode = field.value.trim();
      if (!validBackupCode(backupCode)) { setProblem(f('retry')); field.focus(); return; }
      form.reset();
      if (await reset({ action: 'reset', ...values, backupCode })) setStage('done');
      return;
    }
    const field = form.querySelector<HTMLInputElement>('[name="totp"]');
    const totp = field?.value;
    if (stage === 'factor' && !validTotp(totp)) { setProblem(f('fresh')); field?.focus(); return; }
    if (field) field.value = '';
    if (!await submit(register ? { action: 'register', ...values, displayName: displayName! }
      : { action: 'login', ...values, ...(totp ? { totp } : {}) }, () => setStage('factor'))) {
      form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(field => { field.value = ''; });
    }
  }
  return <section className="team-workspace-settings account-form">
    {invited && stage === 'login' && <p>{t('inviteSignIn')}</p>}
    {stage === 'done' && <p role="status">{f('done')}</p>}
    <form key={stage === 'reset' ? 'reset' : 'login'} method="post" className="team-workspace-form" noValidate onSubmit={event => void connect(event)}>
      <TeamCloudAccountFields origin={origin} busy={busy} signingIn={!register} rejoin={false} known={known}
        onRejoin={() => undefined} personal={t('register')} problem={null} submitLabel={stage === 'reset' ? f('reset') : undefined}>
        {stage === 'factor' && <FactorField disabled={busy} focus />}
        {stage === 'reset' && <><label>{f('backup')}<input type="password" autoComplete="off" disabled={busy}
          spellCheck={false} required name="backupCode" maxLength={48} /></label><small>{f('warn')}</small></>}
      </TeamCloudAccountFields>
      {problem && <p className="inline-error" role="alert">{problem}</p>}
    </form>
    {stage === 'factor' && <button className="text-button" type="button" disabled={busy}
      onClick={() => { setProblem(''); clearError(); setStage('reset'); }}>{f('lost')}</button>}
    {stage === 'reset' || stage === 'factor'
      ? <button className="text-button" type="button" disabled={busy} onClick={restart}>{f('back')}</button>
      : <button className="text-button" type="button" disabled={busy} onClick={change}>{register ? t('login') : t('register')}</button>}
    <p>{t('privacy')}</p>
  </section>;
}

export function ProfileFace({ name, photo }: { name: string; photo: string | null }) {
  return <span aria-hidden="true" className="account-face">{photo ? <Portrait value={photo} /> : memberMonogram(name)}</span>;
}

export function PersonalEditor({ profile, busy, submit }: Action & { profile: PersonalProfile }) {
  const t = accountText(useUiLanguage());
  const a = teamAccessText[useUiLanguage()];
  const [name, setName] = useState(profile.displayName);
  const [picture, setPicture] = useState(profile.picture);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const dirty = name.trim() !== profile.displayName || picture !== profile.picture;
  async function choose(file: File) {
    setReading(true); setError(false);
    try { setPicture(await makePortrait(file)); }
    catch { setError(true); }
    finally { setReading(false); }
  }
  return <form className="account-form" onSubmit={event => {
    event.preventDefault();
    if (!busy && !reading && dirty && validProfileName(name.trim())) void submit({ action: 'profile',
      accountId: profile.id, displayName: name.trim(), picture, expectedRevision: profile.revision });
  }}>
    <div className="account-line">
      <ProfileFace name={name} photo={picture} />
      <input ref={picker} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void choose(file);
      }} />
      <button type="button" className="text-button" disabled={reading} onClick={() => picker.current?.click()}><Camera size={16} />{t('photo')}</button>
      {picture && <button type="button" className="text-button" disabled={reading} onClick={() => setPicture(null)}>
        <Trash2 size={16} />{t('remove')}</button>}
    </div>
    {error && <p className="inline-error" role="alert">{t('photoError')}</p>}
    <label>{a.yourName}<input value={name} onChange={event => setName(event.target.value)} required maxLength={80} /></label>
    <p>{t('private')}</p>
    <button className="primary-button" disabled={busy || reading || !dirty || !validProfileName(name.trim())}>{t('save')}</button>
  </form>;
}

export function PersonalInvite({ profile, code, github, back, busy, onBusy, submit, clearError, showTeams }: {
  busy: boolean; submit: (action: AccountAction, invited: { workspaceId: string; projectName: string }) => Promise<boolean>;
  profile: PersonalProfile; code: string; github: GithubAccount; onBusy: (pending: boolean) => void;
  back: () => void; clearError: () => void; showTeams: () => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const [preview, setPreview] = useState<Exclude<AccountInvitation, { kind:'beta' }> | null>(null);
  const [error, setError] = useState<'' | 'inviteFull' | 'inviteMember' | 'inviteConflict' | 'invalidCode' | 'checkFailed' | 'inviteExpired'>('');
  const withinDeadline = usePreviewExpiry(preview?.expiresAt, () => setError('inviteExpired'));
  const [name, setName] = useState(profile.displayName);
  const [picture, setPicture] = useState(false);
  const [retry, setRetry] = useState(0);
  const login = github.status?.connection?.login;
  const nameField = useRef<HTMLInputElement>(null);
  const connecting = useRef(false);
  const missing = !!preview?.githubRequired && !!github.status && !login;
  // The confirmed account answers the refusal that asked for it, and the name is the next step.
  useEffect(() => {
    if (missing) connecting.current = true;
    else if (login && connecting.current) {
      connecting.current = false;
      clearError(); nameField.current?.focus();
    }
  }, [missing, login, clearError]);
  useEffect(() => {
    let live = true;
    setPreview(null); setError(''); setPicture(false);
    void window.studio.inspectAccountInvitation(profile.id, code).then(invitation => {
      if (invitation.kind === 'beta') throw new Error('CLOUD_INVALID');
      if (live) setPreview(invitation);
    }).catch(reason => {
      if (!live) return;
      // When acceptance and its fresh preview both fail, the preview supplies the current recovery actions.
      if (retry > 0) clearError();
      const message = String(reason);
      setError(message.includes('CLOUD_INVITE_FULL') ? 'inviteFull' : message.includes('CLOUD_INVITE_MEMBER') ? 'inviteMember' :
        message.includes('CLOUD_CONFLICT') ? 'inviteConflict' : message.includes('CLOUD_INVALID') ? 'invalidCode' : 'checkFailed');
    });
    return () => { live = false; };
  }, [code, profile.id, retry, a, clearError]);
  if (error) return <div className="account-form">
    <p role="alert">{error === 'invalidCode' || error === 'checkFailed' || error === 'inviteExpired' ? a[error] : t(error)}</p>
    {error === 'inviteMember' && <button className="secondary-button" type="button" onClick={showTeams}>{t('profileTeams')}</button>}
    {(error === 'inviteConflict' || error === 'checkFailed') &&
      <button className="secondary-button" type="button" onClick={() => setRetry(v => v + 1)}>{a.retry}</button>}
    <button className="text-button" type="button" onClick={back}>{a.changeCode}</button></div>;
  if (!preview) return <p role="status">{t('checking')}</p>;
  const summary = <InvitationSummary preview={preview} busy={busy} onChange={back} />;
  if (preview.githubRequired && !login) return <div className="account-form">{summary}
    <AccountGithub accountId={profile.id} github={github} busy={onBusy} invited /></div>;
  const [joining, end] = githubText(language)('joinAs').split('{login}');
  return <form className="account-form" onSubmit={event => {
    event.preventDefault();
    if (busy || !withinDeadline() || !validProfileName(name.trim())) return;
    void submit({ action: 'accept', accountId: profile.id, previewId: preview.previewId,
      displayName: name.trim(), sharePicture: picture }, preview).then(success => {
      if (success) return;
      setRetry(v => v + 1);
      if (preview.githubRequired) github.reload();
    });
  }}>
    {summary}
    {preview.githubRequired && <p>{joining}<bdi>{login}</bdi>{end}</p>}
    <label>{t('asName')}<input ref={nameField} value={name} maxLength={80} required onChange={event => setName(event.target.value)} /></label>
    {profile.picture && <label className="account-checkbox"><input type="checkbox" checked={picture}
      onChange={event => setPicture(event.currentTarget.checked)} />{t('usePhoto')}</label>}
    <button className="primary-button" disabled={busy || !validProfileName(name.trim())}>{preview.role === 'owner' ? a.activate : t('join')}</button>
  </form>;
}
