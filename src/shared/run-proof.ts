/** Where an agent says that a point can be seen. Branchloom looks every one of them up itself. */
export const PROOF_SOURCES = ['file', 'command', 'picture', 'playtest'] as const;
export type ProofSource = typeof PROOF_SOURCES[number];

/** What an agent wrote about one point at the end of its run. `point` is the number of a listed one or, on a card without any, the words of the agent. */
export interface ProofClaim { point: number | string; state: 'shown' | 'open'; source: ProofSource | null; /** The file or the command. */ where: string; /** Copied from there, or what is missing. */ words: string }

export interface ProofPoint {
  /** Null for a point that no person has written or taken over. */
  criterionId: string | null;
  text: string;
  /** 'shown': found where the agent said. 'unproven': it says so, but nothing is there. 'silent': it did not mention the point. */
  state: 'shown' | 'unproven' | 'open' | 'silent';
  source: ProofSource | null;
  where: string;
  words: string;
  /** Why a command shows nothing: its last try ended with an error, or this kind of run does not tell its commands apart. */
  why?: 'failed' | 'unseen';
}
/** What the last run that was asked left about the points of its card. */
export interface CardProof {
  sessionId: string; agentName: string; at: string;
  /** Someone has worked on the card since. */
  outdated: boolean;
  points: ProofPoint[];
}
export interface ProofCount { shown: number; of: number; /** Present on counts from a saved run. */ sessionId?: string }

export const MAX_OWN_POINTS = 4, MAX_PROOF_POINTS = 30;
const MAX_POINT = 300, MAX_WHERE = 300, MAX_WORDS = 300;

const heading = /^[\s#*_-]*proof[\s*_:]*$/i;
const shown = /^(?:shown|show|done|met|yes|ok|proven)$/i, missing = /^(?:open|missing|unproven|no|not (?:done|shown|met))$/i;
const place = /^(file|command|picture|play[ -]?test)\b\s*:?\s*(.*)$/i;
const bare = (text: string) => text.trim().replace(/^\*\*(.*)\*\*$/, '$1').replace(/^(`+)(.*)\1$/, '$2').trim();
/** The marks around copied words, not marks inside of them. */
const copied = (text: string) => { const inner = bare(text); return /^(?:"[^"]*"|“[^”]*”|„[^“”]*[“”]|«[^»]*»)$/.test(inner) ? inner.slice(1, -1).trim() : inner; };

/** One line of the list, or null when it is none. A quote may hold the sign that divides the line. */
export function proofLine(line: string): ProofClaim | null {
  const parts = line.trim().replace(/^[-*•]\s+/, '').replace(/^\||\|$/g, '').split('|');
  if (parts.length < 2) return null;
  const about = bare(parts[0]!), said = bare(parts[1]!), number = /^(?:point\s*)?(\d{1,2})[.:)]?$/i.exec(about);
  if (!about || about.length > MAX_POINT || !shown.test(said) && !missing.test(said)) return null;
  const point = number ? Number(number[1]) : about.replace(/\s+/g, ' ');
  if (missing.test(said)) return { point, state: 'open', source: null, where: '', words: parts.slice(2).join('|').trim().slice(0, MAX_WORDS) };
  const from = place.exec(bare(parts[2] ?? ''));
  return { point, state: 'shown', source: from ? from[1]!.toLowerCase().replace(/[ -]/, '') as ProofSource : null, where: bare(from ? from[2]! : parts[2] ?? '').slice(0, MAX_WHERE),
    words: copied(parts.slice(3).join('|')).slice(0, MAX_WORDS) };
}

/** Takes the list of an agent out of its last message. The rest is for people and for the next agent, who read the points on the card. */
export function takeProof(message: string): { claims: ProofClaim[]; rest: string } {
  const lines = message.replace(/\r\n?/g, '\n').split('\n'), at = lines.map(line => heading.test(line)).lastIndexOf(true);
  if (at < 0) return { claims: [], rest: message };
  const claims: ProofClaim[] = [];
  let end = at + 1;
  for (; end < lines.length; end++) {
    const line = lines[end]!, claim = proofLine(line);
    if (claim) claims.push(claim);
    // The frame and the head of a table, and the fence around a block.
    else if (line.trim() && !/^\s*(?:`{3}\w*|\|?[\s:|-]+\|[\s:|-]*|\|?\s*(?:point|#|no\.?)\s*\|.*)\s*$/i.test(line)) break;
  }
  return claims.length ? { claims: claims.slice(0, MAX_PROOF_POINTS), rest: [...lines.slice(0, at), ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n').trim() } : { claims, rest: message };
}

export const proofCount = (points: readonly Pick<ProofPoint, 'state'>[]): ProofCount => ({ shown: points.filter(point => point.state === 'shown').length, of: points.length });

/** Keep agent-defined points separate. A new criterion with the same wording has its own identity. */
export function currentProof(points: readonly ProofPoint[], criteria: readonly { id: string; text: string }[]) {
  const matching = criteria.length
    ? criteria.flatMap(({ id, text }) => points.find(point => point.criterionId === id && point.text === text) ?? [])
    : points.filter(point => point.criterionId === null);
  const count = { shown: matching.filter(point => point.state === 'shown').length, of: criteria.length || matching.length };
  return { points: matching, count };
}
