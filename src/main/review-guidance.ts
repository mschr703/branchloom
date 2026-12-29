import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { storedDesignGuide } from './design-guide';
import { projectStyle, styleContext } from './project-style';

export type GuidanceBasis = { rules: number | null; style: number | null; digest: string };

/** A draft cannot replace confirmed guidance. Cache only for one synchronous read of a board. */
export function projectGuidance(db: Database.Database, projectId: string) {
  const { approved, workspaceId, revision } = storedDesignGuide(db, projectId);
  const active = approved && approved.workspaceId === workspaceId ? approved : null;
  const project = projectStyle({ db }, projectId);
  const legacy = workspaceId === null && revision === 0 && project.revision === 0;
  const byStyle = new Map<string, GuidanceBasis>();
  return (cardId: string) => {
    const style = project.card ? styleContext({ db }, projectId, cardId) : '';
    let basis = byStyle.get(style);
    if (!basis) {
      const version = style ? project.card?.revision ?? null : null;
      basis = {
        rules: active?.revision ?? null, style: version,
        digest: createHash('sha256').update(JSON.stringify([workspaceId, active, style, version])).digest('hex'),
      };
      byStyle.set(style, basis);
    }
    const current = (previous?: GuidanceBasis) => previous === undefined ? legacy : previous?.digest === basis.digest;
    return { basis, active, style, current };
  };
}

export const reviewGuidance = (db: Database.Database, projectId: string, cardId: string) => projectGuidance(db, projectId)(cardId);
