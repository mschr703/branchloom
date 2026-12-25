import { setAskBeforeStart, useAskBeforeStart } from '../ask-before-start';
import { cardQuestionText } from './card-questions-language';
import { SettingSwitch } from './SettingRows';

export function AskBeforeStartSetting() {
  const t = cardQuestionText.useText();
  return <SettingSwitch className="ask-before-start-settings" label={t('Vor dem Start nachfragen')} checked={useAskBeforeStart()} onChange={setAskBeforeStart}
    hint={t('Sagt eine Karte nur wenig, liest der Manager sie nach deinem Klick auf Starten und stellt höchstens zwei kurze Fragen. Klare Karten starten sofort.')} />;
}
