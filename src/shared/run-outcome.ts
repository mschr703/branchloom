import type { HandoffNotes } from './run-handoff';

/** What a handoff says to somebody who does not program. */
export interface RunOutcome {
  /** One plain sentence of the agent. Null when it left none, then only the title of the card is known. */
  sentence: string | null;
  /** What exactly is new, one thought each. */
  points: string[];
  /** What is still missing, in the words of the agent. */
  open: string[];
}

const LONGEST = 160;
/** Names and signs from code. Whoever meets them in a headline stops reading. */
const code = /[`{}<>\\|]|=>|::|\w\(|\w_\w|\b[a-z]{2,}[A-Z]\w*|\b[0-9a-f]{8,}\b|(?:^|\s)(?:\.{0,2}\/)?[\w-]+\/[\w-]+[/.]|\.(?:[cm]?[jt]sx?|luau?|py|rb|go|rs|java|kt|cs|cpp|php|gd|css|html?|json|ya?ml|toml|sql|sh|ps1|md)\b/;
const nothing = /^(?:[-–—]+|n\/a|no(?:ne|thing)(?: (?:is )?(?:missing|open|left))?|nichts(?: (?:mehr )?offen)?|keine?s?|rien|aucune?|无|没有|нет|ничего)[.!。]?$/i;

const plain = (line: string) => line.replace(/\*\*|__(?=\S)|`/g, '').trim();
function lines(text: string): string[] {
  return text.split('\n').map((line) => line.trim().replace(/^(?:[-*•–]|\d{1,2}[.)])\s+/, '')).map(plain).filter((line) => line && !nothing.test(line));
}

/** Only sorts the words of the agent. Nothing is written for it, and code never becomes a headline. */
export function runOutcome(notes: HandoffNotes | null | undefined): RunOutcome {
  if (!notes) return { sentence: null, points: [], open: [] };
  const said = lines(notes.new), first = notes.new.trim().split('\n')[0]!.trim();
  const headline = said[0] !== undefined && said[0].length <= LONGEST && !/^(?:[-*•–#]|\d{1,2}[.)])\s/.test(first) && !code.test(first) && !/[:：,]$/.test(said[0]);
  return { sentence: headline ? said[0]!.replace(/(?<![.。])[.。]$/, '') : null, points: headline ? said.slice(1) : said, open: lines(notes.open) };
}
