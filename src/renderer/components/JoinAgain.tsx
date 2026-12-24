import { useContext } from 'react';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { AccountActions } from './AccountEntry';

/** The way back for someone who lost the access to a team. */
export function JoinAgain() {
  const language = useUiLanguage();
  const account = useContext(AccountActions);
  return account && <button type="button" className="secondary-button" onClick={() => account.open({ page: 'join' })}>
    {languageText(language, 'redeemInvitation')}</button>;
}
