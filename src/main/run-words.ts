import { proofLine } from '../shared/run-proof';
import { DONE_MARKER, REVIEW_PASS_MARKER } from './run-markers';

const markers = [DONE_MARKER, REVIEW_PASS_MARKER].map(marker => marker.slice(1, -1));
const whole = new RegExp(`\\[?\\b(?:${markers.join('|')})\\b\\]?`, 'g');
// A search result is cut between words, also inside a marker.
const opens = /^(\W*)(?:STEP_DONE|DONE|REVIEW_PASS|PASS)\]/;
const ends = /\[(?:JARVIS(?:_STEP)?|BRANCHLOOM(?:_REVIEW)?)(\W*)$/;

/** How the task begins that Branchloom hands to an agent. A conversation shows it as its first message. */
export const START_LINE = 'Work on this card in the current project folder.';

/** What a run printed, in one readable line: no terminal codes, and nothing that Branchloom only asked for to read it itself. */
export function runWords(output: string): string {
  return output.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r+\n?/g, '\n')
    .replace(whole, '').replace(opens, '$1').replace(ends, '$1')
    .replace(/^[ \t#*_-]*(?:handoff|proof)[ \t*_:]*$/gim, '').replace(/^.*\|.*$/gm, line => proofLine(line) ? '' : line)
    .replace(/^[ \t*_-]*(?:new|use|checked|open)[ \t*_]*:[ \t*_]*/gim, '· ')
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:· ?)+|(?: ?·)+$/g, '').replace(/·(?: ·)+/g, '·');
}
