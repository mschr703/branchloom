/** Why a question to the team manager ended without an answer. The service names the reason, the app puts it into words. */
export const teamManagerFailures = {
  agent: 'Selected team manager CLI is unavailable or failed.',
  answer: 'Team manager returned an invalid answer.',
  busy: 'A team manager reply is already running for this project.',
  day: 'Daily team manager reply limit reached for this member.',
  project: 'The team manager reply limit is reached.',
  sensitive: 'Model request contains sensitive content.',
} as const;
/** Nothing was saved and nothing is running any more under the same request. */
export const endedWithoutAnswer = (message: string) => Object.values(teamManagerFailures).some(reason => message.includes(reason));
