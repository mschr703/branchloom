import type { AdvisoryUsage } from '../../shared/usage';
import { includeTokens } from '../token-usage';
import { useUiLanguage } from '../ui-language';
import { activityFormats, activityText, displayTokens } from './activity-language';
import { AgentIdentity } from './AgentIdentity';

export function AdvisoryReceipt({ usage }: { usage: AdvisoryUsage }) {
  const language = useUiLanguage();
  const t = activityText[language];
  const { tokens } = usage;
  return <details className="advisory-receipt">
    <summary>
      <AgentIdentity name={usage.name} kind={usage.kind} role={usage.role} />
      {' · '}{tokens ? activityFormats[language].numbers.format(tokens.inputTokens + tokens.outputTokens) + ' ' + t.tokens : t.tokensUnknown}
    </summary>
    {tokens && <p>{displayTokens(includeTokens(undefined, tokens), 1, language)}</p>}
    <p>{t.tokenHint}</p>
  </details>;
}
