import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { openPlanFile, savePlanFile } from '../../src/main/team-plan-file';
import { TEAM_PLAN_SNAPSHOT_LIMIT, type TeamPlanSnapshot } from '../../src/shared/team-plan-snapshot';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'plan-document-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(dir, 'plan.json');
  const columnId = randomUUID();
  const doc: TeamPlanSnapshot = {
    format: 'branchloom-team-snapshot', version: 1, workspaceId: randomUUID(), projectId: randomUUID(),
    projectName: 'Hafen', exportedAt: new Date().toISOString(), columns: [{ id: columnId, name: 'In Arbeit' }],
    cards: [{ id: randomUUID(), columnId, title: 'Anzeige', priority: 'none', labels: [],
      planningArea: null, nextStep: 'Darstellung prüfen', completedAt: null, plannedDueDate: null }],
    agreements: [], whiteboard: { nodes: [], edges: [], sections: [], lines: [] }, omissions: [],
  };
  return { dir, file, doc };
}

it('opens an offline project document and never overwrites it', () => {
  const { file, doc } = fixture();
  expect(savePlanFile(file, doc)).toEqual({ cards: 1, nodes: 0, omissions: [] });
  expect(openPlanFile(file)).toEqual(doc);
  expect(() => savePlanFile(file, { ...doc, projectName: 'New' })).toThrow();
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(doc);
});

it('bounds input and rejects wrong formats, unsupported fields and damaged encodings', () => {
  const { file, dir, doc } = fixture();
  expect(() => savePlanFile(join(dir, 'test.txt'), doc)).toThrow();
  expect(() => savePlanFile('relative.json', doc)).toThrow();
  expect(() => savePlanFile(file, Object.assign({}, doc, { extra: 'unexpected' }))).toThrow();
  writeFileSync(file, Buffer.alloc(TEAM_PLAN_SNAPSHOT_LIMIT + 1), { flag: 'wx' });
  expect(() => openPlanFile(file)).toThrow();
  writeFileSync(file, Buffer.from(JSON.stringify(doc).replace('Hafen', 'Häfen'), 'latin1'));
  expect(() => openPlanFile(file)).toThrow();
  writeFileSync(file, JSON.stringify({ ...doc, format: 'branchloom-project' }));
  expect(() => openPlanFile(file)).toThrow();
});
