/** Nothing answered at the address of a team server. A hosted team is named, because nobody's device has to be on for it. */
const own = 'Coordinator is unavailable.', hosted = 'Hosted team: Coordinator is unavailable.';

export const teamOutage = (coordinatorUrl: string): string => coordinatorUrl.endsWith('/cloud') ? hosted : own;
export const isTeamOutage = (message: string): boolean => message === own || message === hosted;

/** Nobody answered, or the server restarts or is too busy. This says nothing about the team, its data or the access. */
export const isTeamSilence = (reason: unknown): boolean => reason instanceof Error &&
  (isTeamOutage(reason.message) || /^Coordinator request failed \(HTTP (?:429|5\d\d)\)\.$/.test(reason.message));
