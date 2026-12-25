import type { BlockDraftFile, BlockFileKind, BlockRefusal } from '../shared/building-blocks';
import { blockLimits, REMOVED } from '../shared/building-blocks';
import { ASSET, branchloomAccessCode, containsKnownCredential, PROGRAM, programStart, sensitivePath } from './team-member-content-scan';

/**
 * What of a file may go into a building block. A block travels from project to project, so it is stricter than a run:
 * whole files that hold credentials or private data never go along, and single places in the others are taken out.
 * Known patterns only. That nothing is left can never be proven, which is why the person sees every file before it is saved.
 */
type Checked = Pick<BlockDraftFile, 'kind' | 'refused' | 'removed' | 'places' | 'closed'> & { bytes: Buffer };

const EXAMPLE = /(?:^|\/)\.env\.(?:example|sample|template|dist)$/i;
const SECRET_FILE = /(?:^|\/)(?:\.netrc|\.htpasswd|\.pgpass|\.dockercfg|\.roblosecurity|cookies?(?:\.(?:txt|json))?|.*service[-_]?account.*\.json|.*firebase-adminsdk.*\.json|.*\.(?:ppk|kdbx|ovpn|asc|gpg|crt|cer|der|p8|mobileprovision))$/i;
const SECRET_FOLDER = /(?:^|\/)(?:\.git|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.azure)\//i;
/** What a running app wrote down: customers, messages, orders. */
const PRIVATE_DATA = /\.(?:sqlite3?|db3?|mdb|accdb|dump|bak|log|har|mbox|pst|eml)(?:-(?:wal|shm|journal))?$/i;
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico)$/i;
const MEDIA = /\.(?:woff2?|ttf|otf|eot|pdf|mp4|webm|mov|m4v|spine|skel|fbx|dds|ase)$/i;
/** Containers that can hold scripts and settings of their own. */
const CLOSED = /\.(?:rbx[lm]|psd|blend|pdf|unitypackage)$/i;

type What = 'credential' | 'path';
/** How code reads a value that stands somewhere else. That is no secret, it is how it should be. */
const READ_ELSEWHERE = '(?:process|import|os|Deno|Bun|config|env|options|settings|props|self|this|game|script)\\b[.:]';
const elsewhere = new RegExp(`^${READ_ELSEWHERE}`, 'i'), references = new RegExp(`\\b${READ_ELSEWHERE}[\\w.$]+`, 'gi');
/** Without a group the whole match goes, otherwise only the part named `secret`. */
const patterns: readonly { what: What; pattern: RegExp }[] = [
  { what: 'credential', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*)/g },
  { what: 'credential', pattern: new RegExp(branchloomAccessCode.source, 'gi') },
  // The cookie that signs in to Roblox.
  { what: 'credential', pattern: /_\|WARNING:-DO-NOT-SHARE-THIS[^"'\s]*/g },
  // Discord, and the services that pass the same address on for games.
  { what: 'credential', pattern: /https?:\/\/[^\s"'`<>/]+\/(?:[^\s"'`<>]*\/)?webhooks\/\d{10,}\/[\w-]{20,}/gi },
  { what: 'credential', pattern: /https:\/\/hooks\.slack\.com\/(?:services|workflows)\/[\w/-]{20,}/gi },
  { what: 'credential', pattern: /\b(?:sk-[\w-]{20,}|(?:sk|rk)_(?:live|test)_\w{16,}|whsec_[\w+/=-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_[A-Za-z0-9]{30,}|AIza[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[abeoprs]-[\w-]{10,}|SG\.[\w-]{16,}\.[\w-]{16,}|hf_[A-Za-z0-9]{30,})/g },
  { what: 'credential', pattern: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g },
  { what: 'credential', pattern: /\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g },
  { what: 'credential', pattern: /\b\d{8,10}:AA[\w-]{32,}/g },
  { what: 'credential', pattern: /\bAuthorization["'\]]*\s*[:=]\s*["'`]?(?:Bearer|Basic)\s+(?<secret>[\w.~+/=-]{12,})/gi },
  { what: 'credential', pattern: /\b[a-z][a-z0-9+.-]*:\/\/(?<secret>[^\s:/@"'`<>{}$]+:[^\s/@"'`<>{}$]+)@/gi },
  { what: 'credential', pattern: new RegExp(`\\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?key)["']?\\s*[:=]\\s*["'\`]?(?!${READ_ELSEWHERE})(?<secret>[\\w.~+/-]{20,})`, 'gi') },
  { what: 'path', pattern: /(?:[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)|(?<![\w.%-])\/(?:Users|home)\/)(?<secret>[^\\/\s"'`<>|:*?]+)(?=[\\/])/g },
];
/** A name that says it holds something secret, and a fixed value next to it. */
const NAMED = /(?<name>[\w$.-]*(?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|passw(?:or)?d|passwort|kennwort|passphrase|webhook|credential)[\w$-]*)["'\]]*\s*(?:[:=]|=>|:=)\s*(?:(?<quote>["'`])(?<quoted>[^"'`\r\n]{6,}?)\k<quote>|(?<bare>[^\s"'`#;,(){}[\]<>$]{8,})\s*(?:#.*)?$)/gim;
const PASSWORD = /(?:passw(?:or)?d|passwort|kennwort|passphrase|pwd)$/i;
/** Words for a person or for a program, not a value anybody made up as a secret. */
const looksMade = (name: string, value: string): boolean => !/\s/.test(value) && !/^(?:https?:|\.{0,2}\/|\{|<|\$)/.test(value) && !elsewhere.test(value)
  && !value.includes(REMOVED) && (/\d/.test(value) && /[a-z]/i.test(value) && value.length >= 12 || PASSWORD.test(name) && /\d|[^\w-]/.test(value) || /^(?=.*[A-Z])(?=.*[a-z])[A-Za-z0-9+/=_-]{24,}$/.test(value) && !/^[A-Z]?[a-z]+(?:[A-Z][a-z]+)+$/.test(value));

interface Cut { from: number; to: number; what: What }
function cuts(text: string): Cut[] {
  const found: Cut[] = [];
  for (const { what, pattern } of patterns) for (const match of text.matchAll(pattern)) {
    const secret = match.groups?.secret, from = match.index + (secret ? match[0].indexOf(secret) : 0);
    if (secret === REMOVED) continue;
    found.push({ from, to: from + (secret ?? match[0]).length, what });
  }
  for (const match of text.matchAll(NAMED)) {
    const { name = '', quoted, bare } = match.groups!, value = quoted ?? bare!;
    if (!looksMade(name, value)) continue;
    const from = match.index + match[0].lastIndexOf(value);
    found.push({ from, to: from + value.length, what: 'credential' });
  }
  const joined: Cut[] = [];
  for (const cut of found.sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = joined.at(-1);
    if (last && cut.from < last.to) { last.to = Math.max(last.to, cut.to); if (cut.what === 'credential') last.what = 'credential'; } else joined.push({ ...cut });
  }
  return joined;
}

/** The text without what must not travel. Line breaks inside of it stay, so that every other line keeps its number. */
export function cleanedText(text: string): { text: string; places: NonNullable<BlockDraftFile['places']> } {
  const places: NonNullable<BlockDraftFile['places']> = [];
  let clean = '', at = 0, line = 1;
  for (const { from, to, what } of cuts(text)) {
    const before = text.slice(at, from), gone = text.slice(from, to), breaks = gone.match(/\r?\n/g) ?? [];
    line += before.match(/\n/g)?.length ?? 0;
    places.push({ line, what });
    clean += before + REMOVED + breaks.join('');
    line += breaks.length; at = to;
  }
  return { text: clean + text.slice(at), places };
}

/** Text only counts as text when all of it can be read. */
export function readText(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8_000).includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; }
}

const refused = (reason: BlockRefusal, kind: BlockFileKind = 'binary'): Checked => ({ kind, refused: reason, bytes: Buffer.alloc(0) });

export function checkBlockFile(path: string, bytes: Buffer): Checked {
  if (!EXAMPLE.test(path) && (sensitivePath(path) || SECRET_FILE.test(path) || SECRET_FOLDER.test(path))) return refused('secret-file');
  if (PRIVATE_DATA.test(path)) return refused('private-data');
  if (PROGRAM.test(path) || programStart.test(bytes.subarray(0, 4).toString('hex'))) return refused('program');
  if (bytes.length > blockLimits.fileBytes) return refused('too-large');
  const text = readText(bytes);
  if (text === null) {
    if (!ASSET.test(path) && !MEDIA.test(path)) return refused('unknown');
    return { kind: PICTURE.test(path) ? 'picture' : 'binary', bytes, ...(CLOSED.test(path) && { closed: true as const }) };
  }
  const clean = cleanedText(text);
  // Whatever only a second look finds would otherwise go along unseen.
  if (containsKnownCredential(clean.text.replace(references, ''))) return refused('secret', 'text');
  return { kind: 'text', bytes: clean.places.length ? Buffer.from(clean.text) : bytes, ...(clean.places.length && { removed: clean.places.length, places: clean.places }) };
}

/** Words of the person for the block itself. The agent of another project reads them. */
export const cleanWords = (text: string): string => cleanedText(text).text;
