/** Nothing answered at the address of a team server. A hosted team is named, because nobody's device has to be on for it. */
const own = 'Coordinator is unavailable.', hosted = 'Hosted team: Coordinator is unavailable.';

export const teamOutage = (coordinatorUrl: string): string => coordinatorUrl.endsWith('/cloud') ? hosted : own;
export const isTeamOutage = (message: string): boolean => message === own || message === hosted;
