import type { LanguagePreference } from './language';
import { teamRunText } from './components/team-run-phrases-language';

const unconfirmed = 'Die Bestätigung des Teamservers steht aus.';

/** What the agent on this device last reported. A failed run may carry a second sentence about the team server. */
export function memberRunReport(language: LanguagePreference, report: string): string {
  const own = report.endsWith(` ${unconfirmed}`) ? report.slice(0, -unconfirmed.length - 1) : report;
  const said = teamRunText.message(language, own);
  return own === report ? said : `${said} ${teamRunText.message(language, unconfirmed)}`;
}
