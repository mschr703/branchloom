import { creationLine, NEED_NAME, NEED_PLACE, NEEDS_FOUND, type CreationKind, type FoundNeed } from '../shared/creations';
import { safeReportText } from './local-session-report';
import { clip } from './memory-passage';
import { containsKnownCredential } from './team-member-content-scan';

/** How the agent of a run can name what is still missing: at the end of its last message, or through its local tool. */
export type ReportWay = 'message' | 'tool' | null;
export const NEED_REPORT = {
  message: 'For every placeholder that stays, add one line to your final message, above the handoff:\nMissing: icon, picture, sound, model or map | its short name in the language of the task | file or object that holds the placeholder',
  tool: 'For every placeholder that stays, add it to one POST to the same address as the handoff: {"missing":[{"kind":"icon, picture, sound, model or map","name":"short, in the language of the task","place":"file or object that holds the placeholder"}]}',
} as const;

const line = /^[\s>*_-]*missing[\s*_]*:[\s*_]*([^|]*)\|([^|]*)(?:\|(.*))?$/i;
const kinds: Record<string, CreationKind> = { icon: 'icon', picture: 'picture', image: 'picture', sound: 'sound', audio: 'sound', model: 'model', '3d model': 'model', '3d-model': 'model', map: 'map' };
const plain = (text: string) => text.replace(/[*_`]+/g, match => match.includes('_') && match.length === 1 ? match : '').trim();

/** One thing an agent named, or nothing if it is of no use. Words of an agent go to people and to other agents. */
function found(kind: unknown, name: unknown, place: unknown): FoundNeed | undefined {
  const sort = typeof kind === 'string' ? kinds[plain(kind).toLowerCase()] : undefined, said = typeof name === 'string' ? safeReportText(plain(name)) : undefined;
  if (!sort || !said || containsKnownCredential(said)) return;
  const at = typeof place === 'string' && plain(place) ? safeReportText(plain(place)) : undefined;
  try { return { kind: sort, name: creationLine(clip(said, NEED_NAME), NEED_NAME), ...(at && !containsKnownCredential(at) && { place: creationLine(clip(at, NEED_PLACE), NEED_PLACE) }) }; } catch { return; }
}

/** Takes the lines about missing things out of the last message, so that nobody reads them twice. */
export function readNeeds(message: string | null | undefined): { found: FoundNeed[]; rest: string } {
  const needs: FoundNeed[] = [], rest: string[] = [];
  for (const text of (message ?? '').split(/\r\n?|\n/)) {
    const match = line.exec(text), need = match && found(match[1], match[2], match[3]);
    if (!need) rest.push(text);
    else if (needs.length < NEEDS_FOUND) needs.push(need);
  }
  return { found: needs, rest: needs.length ? rest.join('\n').replace(/\n{3,}/g, '\n\n').trim() : message ?? '' };
}

/** The same from the local tool. There the agent learns what was wrong and can send it again. */
export function toldNeeds(value: unknown): FoundNeed[] {
  if (!Array.isArray(value) || value.length > NEEDS_FOUND) throw new Error(`Send "missing" as a list with at most ${NEEDS_FOUND} entries.`);
  return value.map(item => {
    const need = item && typeof item === 'object' ? found((item as FoundNeed).kind, (item as FoundNeed).name, (item as FoundNeed).place) : undefined;
    if (!need) throw new Error('Every missing thing needs a kind (icon, picture, sound, model or map) and a short name.');
    return need;
  });
}
