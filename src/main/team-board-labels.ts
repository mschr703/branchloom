import { cardLabels } from '../shared/card-metadata';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

/** Call only after checking sharing rights. Omit an unsafe list without losing the board. */
export function checkedTeamLabels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  try {
    const labels = cardLabels(value);
    if (labels.length !== value.length || labels.some((label, index) => label !== value[index]
      || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(label) || suspiciousTeamPlanText(label))) return undefined;
    return labels;
  } catch {
    // Validation errors and raw text must not cross the projection boundary.
    return undefined;
  }
}
