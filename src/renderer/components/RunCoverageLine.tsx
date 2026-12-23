import type { RunCoverage } from '../team-run-usage';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';

const shownNames = 4;

/** Whose runs a team figure holds. With one chosen person the names of all others would only be noise. */
export function RunCoverageLine({ coverage, everyone }: { coverage: RunCoverage; everyone: boolean }) {
  const t = projectActivityText[useUiLanguage()];
  const { included, total, without, former } = coverage;
  const names = (list: string[]) => list.length > shownNames
    ? list.slice(0, shownNames - 1).join(', ') + ' +' + (list.length - shownNames + 1) : list.join(', ');
  const parts = [
    everyone || included || !former.length ? t.membersCovered.replace('{0}', String(included)).replace('{1}', String(total)) : '',
    everyone && without.length ? t.withoutRun.replace('{0}', () => names(without)) : '',
    former.length ? t.formerMembers.replace('{0}', () => names(former)) : '',
  ].filter(Boolean);
  return <p className="run-coverage" title={[...without, ...former].length > shownNames ? [...without, ...former].join(', ') : undefined}>{parts.join(' · ')}</p>;
}
