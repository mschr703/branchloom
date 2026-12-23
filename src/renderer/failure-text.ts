/** Calls to the main process arrive with a technical wrapper. People only need the reason itself. */
export const failureText = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^(?:Error: )?Error invoking remote method '[^']+': /u, '').replace(/^Error: /u, '');
