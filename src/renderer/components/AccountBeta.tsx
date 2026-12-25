import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { betaTeamCode, type AccountAction, type BetaTeamPreview, type PersonalProfile } from '../../shared/personal-account';
import { normalizeCloudInviteCode } from '../../shared/team-invite-code';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';
import { invitationText } from './TeamInvitationCheck';
import { usePreviewExpiry } from './useAccountExpiry';

export function AccountBeta({ profile, origin, busy, submit, clearError, join }: {
  profile: PersonalProfile; origin: string | null | undefined; busy: boolean;
  submit: (action: Extract<AccountAction, { action: 'activateBeta' }>, workspaceId: string) => Promise<boolean>;
  clearError: () => void; join: (invitation: string | null) => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const input = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const changeCode = useRef<HTMLButtonElement>(null);
  const issueId = useId();
  const [preview, setPreview] = useState<BetaTeamPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [expired, setExpired] = useState(false);
  const withinDeadline = usePreviewExpiry(preview?.redeemBy, () => setExpired(true));
  // An invitation entered here goes on to joining, so nobody has to paste it twice.
  const [invitation, setInvitation] = useState<string | null>(null);
  const [issue, setIssue] = useState<'' | 'betaWrongCode' | 'betaUnavailable' | 'betaCheckFailed' | 'betaLimit'>('');

  // A replaced or disabled control can leave focus on the document. Keep a deliberate move to the dialog header.
  useLayoutEffect(() => {
    if (busy || checking) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== checkButton.current) return;
    const target = !preview ? input : expired ? changeCode : summary;
    target.current?.focus();
  }, [busy, checking, preview, expired, issue]);

  async function check(event: FormEvent) {
    event.preventDefault();
    if (!input.current || busy || checking) return;
    clearError();
    const code = input.current.value.trim();
    input.current.value = '';
    if (!betaTeamCode(code)) {
      const invited = normalizeCloudInviteCode(code);
      setInvitation(invited);
      setIssue(invited || code.startsWith('BL1.') ? 'betaWrongCode' : 'betaUnavailable');
      return;
    }
    setChecking(true);
    setIssue('');
    try {
      const current = await window.studio.inspectAccountInvitation(profile.id, code);
      if (current.kind !== 'beta') setIssue('betaUnavailable');
      else { setExpired(false); setPreview(current); }
    } catch (reason) {
      setIssue(String(reason).includes('CLOUD_INVALID') ? 'betaUnavailable' :
        String(reason).includes('CLOUD_LIMIT') ? 'betaLimit' : 'betaCheckFailed');
    } finally { setChecking(false); }
  }

  if (!preview) return <form className="account-form" onSubmit={check} autoComplete="off">
    <p>{t('betaPurpose')}</p>
    <label>{t('betaCode')}
      <input ref={input} type="password" autoComplete="off" spellCheck={false} required maxLength={500}
        aria-invalid={issue === 'betaWrongCode' || issue === 'betaUnavailable' ? true : undefined}
        aria-describedby={issue ? issueId : undefined}
        disabled={checking} onChange={() => setIssue('')}
        onPaste={event => {
          // Parse a copied invitation before the password field strips its line breaks.
          const text = event.clipboardData.getData('text');
          if (!/[\r\n]/.test(text.trim())) return;
          event.preventDefault();
          const invitation = invitationText(text, origin);
          event.currentTarget.value = invitation ?? '';
          setInvitation(null);
          setIssue(invitation ? '' : 'betaUnavailable');
        }} />
    </label>
    {issue && <p id={issueId} role="alert">{t(issue)}</p>}
    {issue === 'betaWrongCode' && <button className="text-button" type="button" onClick={() => join(invitation)}>{t('join')}</button>}
    <button ref={checkButton} className="secondary-button" disabled={checking || busy} type="submit">{checking ? t('checking') : t('betaCheck')}</button>
  </form>;

  const deadline = new Intl.DateTimeFormat(languageLocale(language), { dateStyle:'medium', timeStyle:'short' });
  return <div className="account-form">
    <div ref={summary} className="account-primary" tabIndex={-1} role="heading" aria-level={3}>
      <strong>{t('betaOwnTeam')} · <bdi>{preview.workspaceName}</bdi></strong>
      <small><bdi>{preview.projectName}</bdi> · @{profile.username}</small>
    </div>
    <p>{t('betaTerms')}</p>
    <p>{t('betaDeadline')} <time dateTime={preview.redeemBy}>{deadline.format(new Date(preview.redeemBy))}</time></p>
    <p>{t('betaTermEnds')}</p>
    {expired ? <p role="alert">{t('betaExpired')}</p> :
      <button className="primary-button" disabled={busy} type="button" onClick={() => {
        if (!withinDeadline()) return;
        summary.current?.focus();
        void submit({
          action:'activateBeta', accountId:profile.id, previewId:preview.previewId, confirmed:true,
        }, preview.workspaceId);
      }}>{t('betaStart')}</button>}
    <button ref={changeCode} className="text-button" type="button" onClick={() => { clearError(); setPreview(null); }}>{a.changeCode}</button>
  </div>;
}
