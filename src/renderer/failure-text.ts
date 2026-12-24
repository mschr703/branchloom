/** Calls to the main process arrive with a technical wrapper. People only need the reason itself. */
export const failureText = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^(?:Error: )?Error invoking remote method '[^']+': /u, '').replace(/^Error: /u, '');

/** The team server did not answer at all. This says nothing about the rights of the member. */
export const isTransportOutage = (message: string): boolean => /(?:^|: )Coordinator is unavailable\.$/.test(message);

/** The team server or something in front of it did not answer, so nothing was refused. */
export const isUnanswered = (message: string): boolean => isTransportOutage(message) || /Coordinator request failed \(HTTP 5\d\d\)\.$/.test(message);
