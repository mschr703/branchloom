import type Database from 'better-sqlite3';
import type { PlanningColumn } from '../shared/project-planning';
import { columnPurposes } from './column-plan';
import { scanModelContext, sharedTeamTitle } from './sensitive-content';

/** Adds what each column is for. A purpose with protected text counts as not written. It guides a proposal and is no part of the compared board. */
export function withPurpose(db: Database.Database, projectId: string, columns: { id: string; name: string }[]): PlanningColumn[] {
  const purposes = new Map(columnPurposes(db, projectId).filter(({ purpose }) => sharedTeamTitle(purpose) === purpose &&
    !scanModelContext([{ field: 'label', text: purpose }]).length).map(({ id, purpose }) => [id, purpose]));
  return columns.map(({ id, name }) => ({ id, name, ...(purposes.has(id) && { purpose: purposes.get(id)! }) }));
}
