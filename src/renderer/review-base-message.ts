import { jointMessage } from '../shared/team-joint-messages';
import { isTeamOutage } from '../shared/team-outage';
import { reviewBaseMessages } from '../shared/team-review-base';

const known = new Set<string>([...Object.values(reviewBaseMessages), ...Object.values(jointMessage)]);
/** Error data from a Git process, a remote coordinator or an IPC wrapper may contain a private path. */
export function reviewBaseMessage(reason: unknown, fallback: string = reviewBaseMessages.unconfirmed) {
  const value = (reason instanceof Error ? reason.message : String(reason))
    .replace(/^Error invoking remote method '[\w:-]+':\s*/, '').replace(/^Error:\s*/, '');
  if (known.has(value)) return value;
  if (isTeamOutage(value)) return 'Der Teamserver ist nicht erreichbar. Prüfe den Projektstand nach dem Verbinden.';
  return fallback;
}
