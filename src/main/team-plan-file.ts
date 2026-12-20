import { constants, lstatSync, openSync, fstatSync, readSync, writeFileSync, fsyncSync, closeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { TEAM_PLAN_SNAPSHOT_LIMIT, type TeamPlanSnapshot } from '../shared/team-plan-snapshot';
import { parseTeamPlanSnapshot } from './team-plan-copy';

function checkPath(file: string) {
  if (!isAbsolute(file) || !file.toLowerCase().endsWith('.json') || file.includes('\0') ||
    (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(file) || file.slice(2).includes(':'))))
    throw new Error('PLAN_COPY_FILE');
}

/** A plain document. No repo is opened and no links or embedded instructions are interpreted. */
export function openPlanFile(file: string): TeamPlanSnapshot {
  checkPath(file);
  const known = lstatSync(file);
  if (!known.isFile() || known.size < 2 || known.size > TEAM_PLAN_SNAPSHOT_LIMIT) throw new Error('PLAN_COPY_FILE');
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== known.size || known.dev !== stat.dev || known.ino !== stat.ino)
      throw new Error('PLAN_COPY_FILE');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const amount = readSync(fd, data, offset, data.length - offset, offset);
      if (!amount) break;
      offset += amount;
    }
    if (offset !== stat.size) throw new Error('PLAN_COPY_FILE');
    return parseTeamPlanSnapshot(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, offset)));
  } finally { closeSync(fd); }
}

export function savePlanFile(file: string, value: TeamPlanSnapshot) {
  checkPath(file);
  const snapshot = parseTeamPlanSnapshot(JSON.stringify(value));
  const content = Buffer.from(JSON.stringify(snapshot), 'utf8');
  if (content.byteLength > TEAM_PLAN_SNAPSHOT_LIMIT) throw new Error('PLAN_COPY_FILE');
  // Create only. An existing backup, a symlink or another process's file is never overwritten.
  const fd = openSync(file, 'wx', 0o600);
  try { writeFileSync(fd, content); fsyncSync(fd); }
  finally { closeSync(fd); }
  return { cards: snapshot.cards.length, nodes: snapshot.whiteboard.nodes.length, omissions: snapshot.omissions };
}
