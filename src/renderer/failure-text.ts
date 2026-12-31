/** Calls to the main process arrive with a technical wrapper. People only need the reason itself. */
export const failureText = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^(?:Error: )?Error invoking remote method '[^']+': /u, '').replace(/^Error: /u, '');

/** Nothing answered at all, so the connection itself is worth a look. */
export const isConnectionLost = (message: string): boolean => /(?:^|: )Coordinator is unavailable\.$/.test(message);

/** The team server or something in front of it did not answer, so nothing was refused. */
export const isUnanswered = (message: string): boolean => isConnectionLost(message) || /Coordinator request failed \(HTTP 5\d\d\)\.$/.test(message);

/** A read that ends like this says nothing about the rights of the member: nobody answered, or the team server is too busy. */
export const isTransportOutage = (message: string): boolean => isUnanswered(message) || /Coordinator request failed \(HTTP 429\)\.$/.test(message);
