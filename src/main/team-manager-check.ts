import { createHash } from 'node:crypto';
import { readTeamResultFile as snapshot } from './team-result-file';
import type { TeamManagerCheck, TeamManagerProof } from '../shared/team-manager-coordination';
import { MAX_MANAGER_FIELDS, validManagerCheck, validManagerId, validManagerProof } from '../shared/team-manager-check-validation';
import { scanModelContext } from './sensitive-content';
import { containsKnownCredential } from './team-member-content-scan';

import { dimensions, joinTarget, validPoint } from '../shared/team-join-point';

export { validManagerCheck, validManagerProof };

type Role = TeamManagerProof['role'];
type Issue = NonNullable<TeamManagerProof['issue']>;
const failed = (role: Role, issue: Issue): TeamManagerProof => ({ role, issue, keys: [], digest: null });
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

// JSON.parse keeps just the last occurrence of a repeated key. Each unquoted colon in valid JSON
// denotes one entry, so the count must agree with the parsed flat objects, including escaped keys.
function entryCount(text: string): number {
  let quoted = false, count = 0;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') count++;
  }
  return count;
}

const fieldName = (value: unknown): value is string => typeof value === 'string' && value.length > 0
  && value.length <= 128 && value.trim() === value && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value);
const sensitiveName = /^(?:password|passwd|passwort|kennwort|authorization|cookie|secret|token|(?:api|private)[ _-]?key|(?:access|refresh|id)[ _-]?token|client[ _-]?secret)$/i;
function sensitive(text: string): boolean {
  text = text.replace(/\s+/g, ' ');
  return containsKnownCredential(text) || scanModelContext([{ field: 'JSON', text }]).length > 0
    || /(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i.test(text)
    || /\bbearer\s+\S+|(?:password|passwort|kennwort|secret|token|x-amz-signature|x-goog-signature)\s*[:=]\s*\S/i.test(text);
}

export function checkedManagerFields(bytes: Buffer, role: Role): string[] | Issue {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parsed: unknown = JSON.parse(text);
  const rows = role === 'mapping' ? [parsed] : parsed;
  if (!Array.isArray(rows) || rows.length === 0) return 'invalid';
  const seen = new Set<string>();
  const targets = new Set<string>();
  const common = new Map<string, string>();
  let count = 0;
  for (const [i, row] of rows.entries()) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return 'invalid';
    const keys = Object.keys(row);
    if (!keys.length || keys.length > MAX_MANAGER_FIELDS) return 'invalid';
    count += keys.length;
    for (const key of keys) {
      const value: unknown = row[key];
      if (!fieldName(key) || seen.add(key).size > MAX_MANAGER_FIELDS) return 'invalid';
      if (sensitiveName.test(key) || sensitive(key) || typeof value === 'string' && sensitive(value)) return 'unsafe';
      if (role === 'mapping') {
        if (!fieldName(value) || targets.has(value)) return 'invalid';
        if (sensitiveName.test(value)) return 'unsafe';
        targets.add(value);
      } else {
        if (value !== null && typeof value === 'object' || typeof value === 'number' && !Number.isFinite(value)) return 'invalid';
        if (i === 0 && value !== null) common.set(key, typeof value);
      }
    }
    if (i > 0) for (const [key, type] of common) {
      if (!Object.hasOwn(row, key) || row[key] === null || typeof row[key] !== type) common.delete(key);
    }
  }
  const names = role === 'mapping' ? [...targets] : [...common.keys()];
  return names.length && count === entryCount(text) ? names : 'invalid';
}

type CheckScope = { check: TeamManagerCheck; groupId: string; revision: number };

function joinKey(scope: CheckScope, role: Role, digest: string) {
  const { check, groupId, revision } = scope;
  return hash(JSON.stringify([check.kind, groupId, revision, role, check.mappingCardId, check.recordsCardId,
    check.mappingFile, check.recordsFile, joinTarget(check, role), digest]));
}

/** A matching pair alone does not establish that either side used the approved target. */
export function matchesJoin(scope: CheckScope, proof: TeamManagerProof): boolean {
  return scope.check.kind === 'join-point' && proof.issue === null && !!proof.digest &&
    proof.keys.length === 1 && proof.keys[0] === joinKey(scope, proof.role, proof.digest);
}

export function collectManagerProof(input: { check: TeamManagerCheck; groupId: string; revision: number;
  cardId: string; worktreePath: string; changedPaths: string[] }): TeamManagerProof | null {
  const { check, groupId, revision, cardId, worktreePath, changedPaths } = input;
  if (!check || (cardId !== check.mappingCardId && cardId !== check.recordsCardId)) return null;
  const role = cardId === check.mappingCardId ? 'mapping' : 'records';
  if (!validManagerCheck(check, [check.mappingCardId, check.recordsCardId]) || !validManagerId(groupId)
    || !Number.isSafeInteger(revision) || revision < 1) return failed(role, 'unsafe');
  const file = role === 'mapping' ? check.mappingFile : check.recordsFile;
  if (!Array.isArray(changedPaths) || !changedPaths.includes(file)) return failed(role, 'missing');
  let bytes: Buffer | Issue;
  try { bytes = snapshot(worktreePath, file); }
  catch (error) { return failed(role, (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unsafe'); }
  if (typeof bytes === 'string') return failed(role, bytes);
  try {
    if (check.kind === 'join-point') {
      if (bytes.length > 1024) return failed(role, 'invalid');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      // Reject exponents and fractional spellings before parsing can round to an agreed integer.
      if (/:(?!\s*(?:"(?:stud|m|cm)"|-?\d{1,7})\s*[,}])/.test(text)) return failed(role, 'invalid');
      const measured: unknown = JSON.parse(text);
      if (!validPoint(measured) || entryCount(text) !== 7) return failed(role, 'invalid');
      const target = joinTarget(check, role);
      const digest = hash(bytes);
      const scope = { check, groupId, revision };
      const correct = target.unit === measured.unit && dimensions.every(key => measured[key] === target[key]);
      return { role, issue: null, keys: [correct ? joinKey(scope, role, digest) : hash('different-' + digest)], digest };
    }
    const names = checkedManagerFields(bytes, role);
    if (typeof names === 'string') return failed(role, names);
    return { role, issue: null, keys: names.map((name) => hash(JSON.stringify([groupId, revision, name]))).sort(),
      digest: hash(bytes) };
  } catch { return failed(role, 'invalid'); }
}

export function compareManagerProofs(mapping: TeamManagerProof, records: TeamManagerProof, scope?: CheckScope): { passed: boolean; detail: string } {
  if (!validManagerProof(mapping) || !validManagerProof(records) || mapping.role !== 'mapping' || records.role !== 'records')
    return { passed: false, detail: 'Die Prüfnachweise sind unvollständig oder falsch zugeordnet.' };
  if (scope?.check.kind === 'join-point') {
    for (const proof of [mapping, records]) {
      const file = proof.role === 'mapping' ? 'Übergang' : 'Gegenseite';
      if (proof.issue) return { passed: false, detail: file + ' · Messdatei fehlt oder ist nicht sicher lesbar.' };
      if (!matchesJoin(scope, proof)) return { passed: false, detail: file + ' · Maße, Position, Einheit oder Richtung weichen vom vereinbarten Anschluss ab.' };
    }
    return { passed: true, detail: 'Beide Messdateien passen zum vereinbarten Anschluss. Ein Test im Projekt steht noch aus.' };
  }
  for (const proof of [mapping, records]) {
    const file = proof.role === 'mapping' ? 'Zuordnungsdatei' : 'Datensatzdatei';
    if (proof.issue === 'missing') return { passed: false, detail: `Die ${file} fehlt oder wurde nicht als geändert gemeldet.` };
    if (proof.issue === 'unsafe') return { passed: false, detail: `Die ${file} ist nicht sicher lesbar. Bitte Dateipfad, Verknüpfungen und vertrauliche Inhalte prüfen.` };
    if (proof.issue === 'invalid') return { passed: false, detail: `Die ${file} muss gültiges UTF-8-JSON mit höchstens 256 KiB und ${MAX_MANAGER_FIELDS} Feldern enthalten. `
      + (proof.role === 'mapping' ? 'Erwartet wird ein flaches Objekt mit eindeutigen Feldnamen als Textwerten.'
        : 'Erwartet wird eine nicht leere Liste flacher Objekte mit gemeinsamen Feldern desselben Typs ohne null.') };
  }
  const missing = mapping.keys.filter((key) => !records.keys.includes(key)).length;
  if (missing) return { passed: false, detail: `Bei ${missing} von ${mapping.keys.length} Zuordnungen fehlt das Feld in mindestens einer Zeile, ist null oder hat unterschiedliche Datentypen.` };
  return { passed: true, detail: 'Alle zugeordneten Felder sind in jedem Datensatz mit einheitlichem Datentyp und ohne null vorhanden.' };
}
