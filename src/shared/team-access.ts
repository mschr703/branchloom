/** The team server or the saved connection said no. An outage is something else, it must not close anything. */
export const teamAccessDenied = (reason: unknown): boolean =>
  /Team access was revoked|Team account changed|team workspace is not saved|HTTP 40[13]/i.test(String(reason));
