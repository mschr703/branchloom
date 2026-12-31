import { branchloomAccessCode } from './team-member-content-scan';

/** Small, deliberately conservative check at the point where local text leaves for an agent. */
export interface ModelContextField { field: string; text: string }
export interface SensitiveFinding { field: string; line: number; category: string }

/** A disk of Windows, or a backslash that does not end a line in JSON. */
const windows = /(?:^|[^\p{L}\p{N}])[A-Za-z]:\\|\\(?![nrt"])/u;
/** Above the folders of all users, or where other disks are. Also without the first slash, and the name of a disk can hold any sign. */
const above = /(?:^|[^\p{L}\p{N}_.@-])(?:var|usr|export|mnt|Volumes|Macintosh HD)(?:\/|$)/u;
/** A path from the root of a computer that may still go on, because a folder can have a space in its name. */
const going = /(?:^|[^\p{L}\p{N}_.@-])(?:\$[\p{L}\p{N}_]+)?\/[^\s/*](?:[^"'`(\[{<>,;=|*„“‚‘«»:.]|\.(?! ))*$/u;
/** A folder of the project can be called like the one above all user folders, as in `src/views/home/parts`. Its path begins with a name, or with what stands for the project in an import. */
function inProject(text: string, at: number): boolean {
  const before = (at > 400 ? '~' : '') + text.slice(Math.max(0, at - 400), at), whole = before.slice(before.lastIndexOf('\n') + 1).replace(/\bhttps?:\/\/[^\s\\]+/g, ' ');
  // In JSON the end of a line is a backslash and a letter.
  const line = whole.split(/\\[nrt]/).at(-1)!;
  const path = /(?:(?:^|\s)\+?|["'`(\[{<>,;=|*„“‚‘«»])((?:[\p{L}\p{N}.@]|~(?=\/)|\$lib(?=\/|$))[\p{L}\p{N}_.@-]*(?:\/(?:[\p{L}\p{N}_.@-]+|\([\p{L}\p{N}_-]+\)|\[[\p{L}\p{N}_-]+\]))*)$/u.exec(line)?.[1];
  return path !== undefined && /(?:^|\/)(?=[^/]*[\p{L}\p{N}])[^/]{2,}$/u.test(path) && !windows.test(whole) && !above.test(line) && !going.test(line.slice(0, -path.length));
}

const patterns: readonly { category: string; pattern: RegExp; /** What stands before a match can tell that it is none. */ except?: (text: string, at: number) => boolean }[] = [
  { category: 'Branchloom-Zugangscode', pattern: new RegExp(branchloomAccessCode.source, branchloomAccessCode.flags + 'g') },
  { category: 'Privatschlüssel', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { category: 'API-Schlüssel', pattern: /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/g },
  { category: 'API-Schlüssel-Zuweisung', pattern: /\b(?:OPENROUTER_API_KEY|ANTHROPIC_API_KEY|OPENAI_API_KEY)\s*[:=]\s*["']?[^\s"'#]{16,}/gi },
  { category: 'privater Benutzerpfad', pattern: /[A-Za-z]:\\Users\\[^\\/\s]+[\\/]/g },
  // The slash behind it can be the first one of the next path.
  { category: 'privater Benutzerpfad', pattern: /\/(?:Users|home)\/[^\\/\s]+(?:(?=\/(?:Users|home)\/)|[\\/])/g, except: inProject },
];

export function scanModelContext(fields: readonly ModelContextField[]): SensitiveFinding[] {
  const findings: SensitiveFinding[] = [];
  for (const { field, text } of fields) {
    for (const { category, pattern, except } of patterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) {
        if (except?.(text, match.index)) continue;
        findings.push({ field, line: 1 + (text.slice(0, match.index).match(/\n/g)?.length ?? 0), category });
        if (findings.length >= 20) return findings;
      }
    }
  }
  return findings.sort((a, b) => a.field.localeCompare(b.field) || a.line - b.line);
}

/** Never include matched text in errors, logs, or renderer data. */
export function assertSafeModelContext(fields: readonly ModelContextField[]): void {
  const findings = scanModelContext(fields);
  if (!findings.length) return;
  const places = findings.map(({ field, line, category }) => `${field}, Zeile ${line} (${category})`).join('; ');
  throw new Error(`Modellübergabe gesperrt: ${places}. Inhalt prüfen oder bereinigen und erneut starten.`);
}

/** A preview may be shown before the stored source is cleaned. Never return the match. */
export function redactSensitiveText(text: string): { text: string; redacted: boolean } {
  let safe = text;
  let redacted = false;
  for (const { category, pattern, except } of patterns) {
    pattern.lastIndex = 0;
    const whole = safe;
    safe = safe.replace(pattern, (match, at: number) => {
      if (except?.(whole, at)) return match;
      redacted = true;
      return `[ausgeblendet: ${category}]`;
    });
  }
  return { text: safe, redacted };
}

/** Use the same bounded, fail-closed title projection for every shared team view. */
export function sharedTeamTitle(value: string): string {
  // Check the whole credential before shortening a title through the middle of it.
  if (branchloomAccessCode.test(value.slice(0, 620))) return '[Sensitive title hidden]';
  const bounded = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160);
  const checked = redactSensitiveText(bounded);
  return checked.redacted ? '[Sensitive title hidden]' : checked.text;
}
