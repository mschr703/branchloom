import type Database from 'better-sqlite3';
import type { PlanningColumn } from '../shared/project-planning';
import { columnPurposes } from './column-plan';
import { scanModelContext } from './sensitive-content';

/** A purpose with protected text counts as not written, also if a team server has already replaced it. */
export const openPurpose = (purpose = '') =>
  purpose === '[Sensitive title hidden]' || scanModelContext([{ field: 'label', text: purpose }]).length ? '' : purpose;

/** Adds what each column is for. It guides a proposal and is no part of the compared board. */
export function withPurpose(db: Database.Database, projectId: string, columns: { id: string; name: string }[]): PlanningColumn[] {
  const purposes = new Map(columnPurposes(db, projectId).filter(({ purpose }) => openPurpose(purpose)).map(({ id, purpose }) => [id, purpose]));
  return columns.map(({ id, name }) => ({ id, name, ...(purposes.has(id) && { purpose: purposes.get(id)! }) }));
}
