import type Database from 'better-sqlite3';
import type { TeamMemberTransferStore } from './team-member-transfer-store';

/** How long a package stays after the owner decided about it. One that waits for a decision always stays. */
export interface ResultRetention { adoptedDays: number; declinedDays: number }

const DAY = 86_400_000;
/** Often enough that a restart loses little of the time counted so far. */
export const RESULT_CLEANING_PAUSE = 3_600_000;

export function checkedRetention({ adoptedDays, declinedDays }: ResultRetention): ResultRetention {
  for (const days of [adoptedDays, declinedDays]) if (!Number.isInteger(days) || days < 1 || days > 3_650) throw new Error('Member results need a whole number of days, at least one.');
  return { adoptedDays, declinedDays };
}

const LIMIT = "CASE decision.decision WHEN 'adopted' THEN ? ELSE ? END";
const limits = ({ adoptedDays, declinedDays }: ResultRetention) => [adoptedDays * DAY, declinedDays * DAY];

/**
 * Deletes the packages whose time is over. The receipt and the decision stay for good.
 *
 * `passed` is the time in milliseconds that the service measured itself since the last pass. The clock of the server is never asked,
 * so a wrong one deletes nothing too early. Whatever was not measured, for example while the service was off, only makes a package stay longer.
 */
export function cleanMemberResults(db: Database.Database, transfers: TeamMemberTransferStore, keep: ResultRetention, passed: number, at: string): void {
  const counted = Number.isFinite(passed) ? Math.trunc(Math.min(Math.max(passed, 0), DAY)) : 0;
  // The note is on the disk before the file goes. A crash in between leaves a file that the next pass deletes.
  db.transaction(() => {
    // Another decision starts another time.
    db.prepare(`INSERT INTO team_member_result_cleaning (transfer_id, decided_at, kept_ms) SELECT transfer_id, decided_at, 0 FROM team_member_result_decisions WHERE true
      ON CONFLICT(transfer_id) DO UPDATE SET kept_ms = CASE WHEN decided_at = excluded.decided_at THEN kept_ms + ? ELSE 0 END, decided_at = excluded.decided_at WHERE removed_at IS NULL`).run(counted);
    db.prepare(`UPDATE team_member_result_cleaning SET removed_at = ? WHERE removed_at IS NULL AND kept_ms >=
      (SELECT ${LIMIT} FROM team_member_result_decisions decision WHERE decision.transfer_id = team_member_result_cleaning.transfer_id)`).run(at, ...limits(keep));
  }).immediate();
  transfers.deleteRemoved();
}

/** Whole days until a decided package goes, at least one. */
export function daysLeft(db: Database.Database, keep: ResultRetention, transferId: string): number | null {
  const row = db.prepare(`SELECT ${LIMIT} - CASE WHEN cleaning.decided_at = decision.decided_at THEN cleaning.kept_ms ELSE 0 END AS left, cleaning.removed_at AS removed
    FROM team_member_result_decisions decision LEFT JOIN team_member_result_cleaning cleaning ON cleaning.transfer_id = decision.transfer_id
    WHERE decision.transfer_id = ?`).get(...limits(keep), transferId) as { left: number; removed: string | null } | undefined;
  return !row || row.removed ? null : Math.max(1, Math.ceil(row.left / DAY));
}
