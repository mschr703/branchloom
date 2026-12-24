import { Cloud } from 'lucide-react';
import { languageLocale } from '../language';
import type { CloudPlan } from '../use-cloud-plan';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import './cloud-plan-badge.css';

/** For example "Cloud access until 3 Feb 2027". */
export function useCloudPlanText(plan: CloudPlan | null | undefined) {
  const language = useUiLanguage();
  if (!plan) return '';
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium' }).format(new Date(plan.endsAt));
  return accountText(language)(plan.kind === 'beta' ? 'betaUntil' : 'accessUntil').replace('{date}', date);
}

export function CloudPlanBadge({ plan }: { plan: CloudPlan }) {
  const t = accountText(useUiLanguage());
  return <span className="cloud-plan-badge"><Cloud size={13} aria-hidden="true" />
    <span>{t(plan.kind === 'beta' ? 'planBeta' : 'planCloud')}</span></span>;
}
