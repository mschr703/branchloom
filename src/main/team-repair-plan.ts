import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, mkdirSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { RepairEvidence, RepairStatus } from '../shared/team-repair';
import type { AgentPreset } from '../shared/types';
import type { CodexTokenUsage } from '../shared/usage';
import { validManagerFile } from '../shared/team-manager-check-validation';
import { checkedManagerFields } from './team-manager-check';
import { readTeamResultFile } from './team-result-file';
import { localMemberWorktreePath } from './team-member-device';
import { collectTeamMemberChangedPaths } from './team-member-changes';
import { jointFiles, jointHash } from './team-joint-files';
import { runIsolatedTextReview } from './device-manager-cli';
import { isVisualReviewer } from './visual-review-cli';

type Field = { target: 'integer' | 'boolean'; native: number; quoted: number };
export type ReadyRepair = RepairStatus & { evidence: RepairEvidence; permitId: string };
const needsReview = 'Datentypen von Hand prüfen. Die Korrektur ist nicht eindeutig.';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A proven mismatch can be a missing key, null, or a mixture of types. Only normalize canonical,
 * quoted integer / boolean literals when the native type already occurs in the same column. */
export function planRecordRepair(bytes: Buffer, groupId: string, revision: number, missing: string[]) {
  if (bytes.length > 256 * 1024 || !missing.length || !Array.isArray(checkedManagerFields(bytes, 'records')))
    throw new Error(needsReview);
  const text = bytes.toString('utf8');
  const rows = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>[];
  const wanted = new Set(missing);
  const fields = new Map<string, Field>();
  for (const name of Object.keys(rows[0]!)) {
    if (!wanted.has(jointHash([groupId, revision, name]))) continue;
    if (/(?:id|key|sku|zip|code|phone|isbn|uuid|number|nummer|postal|serial|barcode)(?:[_-].*)?$/i.test(name))
      throw new Error(needsReview);
    const values = rows.map(row => Object.hasOwn(row, name) ? row[name] : null);
    const native = values.filter(v => typeof v !== 'string');
    const quoted = values.length - native.length;
    if (!native.length || !quoted) throw new Error(needsReview);
    const target = native.every(v => Number.isSafeInteger(v) && !Object.is(v, -0)) ? 'integer'
      : native.every(v => typeof v === 'boolean') ? 'boolean' : null;
    if (!target || values.some(v => typeof v === 'string' && (target === 'integer'
      ? !Number.isSafeInteger(Number(v)) || String(Number(v)) !== v : !['true','false'].includes(v))))
      throw new Error(needsReview);
    fields.set(name, { target, native: native.length, quoted });
  }
  if (fields.size !== missing.length) throw new Error(needsReview);
  // Replace only the changed value tokens. Keep every other byte, including number formatting, CRLF and BOM.
  let count = 0;
  const output = text.replace(/("(?:[^"\\]|\\.)*")(\s*:\s*)("(?:[^"\\]|\\.)*")/g,
    (match, key: string, separator: string, literal: string) => {
      if (!fields.has(JSON.parse(key))) return match;
      const decoded = JSON.parse(literal);
      if (JSON.stringify(decoded) !== literal) throw new Error(needsReview);
      count++;
      return key + separator + decoded;
    });
  const corrected = Buffer.from(output);
  const names = checkedManagerFields(corrected, 'records');
  const columns = [...fields.values()];
  if (!Array.isArray(names) || [...fields.keys()].some(name => !names.includes(name))
    || count !== columns.reduce((n, c) => n + c.quoted, 0)) throw new Error(needsReview);
  return { corrected, count, columns };
}

export function prepareRepair(worktreeBase: string, status: ReadyRepair) {
  const { groupId, revision, check, projectId, evidence } = status;
  const root = localMemberWorktreePath(worktreeBase, projectId, evidence.sourceId);
  const file = check.recordsFile;
  if (check.kind !== 'json-fields' || !root || !validManagerFile(file) || status.cardId !== check.recordsCardId) throw new Error(needsReview);
  const paths = collectTeamMemberChangedPaths(root, evidence.base);
  const bytes = readTeamResultFile(root, file);
  if (paths.length !== 1 || paths[0] !== file || !Buffer.isBuffer(bytes) || digest(bytes) !== evidence.digest)
    throw new Error(needsReview);
  jointFiles([{ path: file, data: bytes.toString('base64') }]);
  const plan = planRecordRepair(bytes, groupId, revision, evidence.missing);
  jointFiles([{ path: file, data: plan.corrected.toString('base64') }]);
  return plan;
}

const schema = {
  type: 'object', additionalProperties: false, required: ['action', 'count'],
  properties: { action: { type: 'string', enum: ['normalize','abstain'] }, count: { type: 'integer' } },
};

export function repairInstructions(columns: Field[]) {
  return 'Audit this prevalidated single-file JSON conversion. Each field must have one consistent primitive type. '
    + 'The owner and device user permit changing only quoted canonical integer or boolean literals to the native type already present. '
    + 'All values round-trip without loss, identifiers were excluded, and no nulls or missing entries are permitted. '
    + 'Return normalize with the exact total count of quoted values to convert if each column has both native and quoted values. '
    + 'Otherwise return abstain with count 0. No tools, no other changes.\n' + JSON.stringify(columns);
}

export async function reviewRepair(agent: AgentPreset, signal: AbortSignal, plan: ReturnType<typeof prepareRepair>,
  usage: (tokens: CodexTokenUsage | null, promptCharacters: number) => void) {
  if (!isVisualReviewer(agent)) throw new Error(needsReview);
  const prompt = repairInstructions(plan.columns);
  const approved = await runIsolatedTextReview(agent, signal, schema, prompt, answer => {
    const row = answer as { action?: string; count?: number };
    return !!row && Object.keys(row).length === 2 && row.action === 'normalize' && row.count === plan.count;
  }, tokens => usage(tokens, prompt.length), () => usage(null, prompt.length));
  if (!approved) throw new Error(needsReview);
}

/** The destination is a new detached-from-user working copy. Never edit the original result. */
export function writeRepair(root: string, status: ReadyRepair, plan: ReturnType<typeof prepareRepair>) {
  const file = status.check.recordsFile;
  if (!validManagerFile(file) || !lstatSync(root).isDirectory() || relative(root, realpathSync.native(root))
    || collectTeamMemberChangedPaths(root, status.evidence.base).length) throw new Error(needsReview);
  let parent = root;
  for (const part of file.split('/').slice(0, -1)) {
    parent = join(parent, part);
    if (!lstatSync(parent, { throwIfNoEntry: false })) mkdirSync(parent);
    if (!lstatSync(parent).isDirectory() || relative(parent, realpathSync.native(parent))) throw new Error(needsReview);
  }
  if (lstatSync(join(root, file), { throwIfNoEntry: false }) && !Buffer.isBuffer(readTeamResultFile(root, file)))
    throw new Error(needsReview);
  const temp = join(parent, '.branchloom-' + randomUUID());
  writeFileSync(temp, plan.corrected, { flag: 'wx', mode: 0o600 });
  try { renameSync(temp, join(root, file)); }
  catch (error) { unlinkSync(temp); throw error; }
  const bytes = readTeamResultFile(root, file);
  const paths = collectTeamMemberChangedPaths(root, status.evidence.base);
  if (paths.length !== 1 || paths[0] !== file || !Buffer.isBuffer(bytes) || !bytes.equals(plan.corrected)) throw new Error(needsReview);
}
