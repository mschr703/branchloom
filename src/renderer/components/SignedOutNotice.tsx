import { lastProject } from '../last-project';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { signedOutText } from './signed-out-language';
import './signed-out.css';

export function SignedOutReason() {
  const t = signedOutText(useUiLanguage());
  return <p>{t('reason')}{lastProject()?.workspaceId && ' ' + t('next')}</p>;
}

/** The team is still there. Without this line the app looks as if it had never known one. */
export function SignedOutNotice({ onSignIn, onHide }: { onSignIn: () => void; onHide: () => void }) {
  const language = useUiLanguage();
  const t = signedOutText(language);
  return <div className="signed-out-notice" role="status">
    <div><strong>{t('title')}</strong><SignedOutReason /></div>
    <button type="button" className="primary-button" onClick={onSignIn}>{accountText(language)('login')}</button>
    <button type="button" className="text-button" onClick={onHide}>{t('hide')}</button>
  </div>;
}
