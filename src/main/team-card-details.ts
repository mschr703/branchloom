import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CARD_DETAILS_INVALID, checkedCardDetails, emptyCardDetails, type TeamCardDetails } from '../shared/new-card';
import { READ_DESCRIPTION, withheldCardDescription } from './team-card-brief';
import { sharedLabelNames } from './team-labels';
import { requireTeamProjectCapability } from './team-workspace';

export function installCardDetails(db: Database.Database): void {
  const columns = db.pragma('table_info(team_card_creations)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'details_hash'))
    db.exec("ALTER TABLE team_card_creations ADD COLUMN details_hash TEXT NOT NULL DEFAULT ''");
}

/** Checks what a member wants a new card to start with. The hash tells a repeated request from a different one. */
export function newCardDetails(db: Database.Database, credential: string, projectId: string, value: unknown): TeamCardDetails & { hash: string } {
  const details = value === undefined ? { description: '', priority: 'none' as const } : checkedCardDetails(value);
  if (details.description) {
    // Whoever may not read descriptions could not check what they wrote either.
    requireTeamProjectCapability(db, credential, projectId, READ_DESCRIPTION);
    if (withheldCardDescription(details.description)) throw Error(CARD_DETAILS_INVALID);
  }
  return { ...details, hash: emptyCardDetails(details) ? '' :
    createHash('sha256').update(JSON.stringify([details.description, details.priority, ...(details.labelIds ? [details.labelIds] : [])])).digest('hex') };
}

/** The fields for the new card. A label that is no longer shared refuses the card, so it never starts with fewer. */
export const newCardFields = (db: Database.Database, projectId: string, { labelIds, ...fields }: TeamCardDetails) =>
  labelIds ? { ...fields, labels: sharedLabelNames(db, projectId, labelIds) } : fields;
