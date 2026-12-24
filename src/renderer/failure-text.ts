/** Calls to the main process arrive with a technical wrapper. People only need the reason itself. */
export const failureText = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^(?:Error: )?Error invoking remote method '[^']+': /u, '').replace(/^Error: /u, '');

/** The team server did not answer at all. This says nothing about the rights of the member. */
export const isTransportOutage = (message: string): boolean => /(?:^|: )Coordinator is unavailable\.$/.test(message);
