import { writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { previewCreation, removePreview } from '../../src/main/creation-studio-preview';
import { writeModel } from '../../src/shared/block-model';

const model = writeModel([{ name: 'roof', shape: 'block', size: [10, 2, 4], at: [0, 0, 0], turn: [0, 0, 0],
  color: '#113355', look: 'metal', mirror: false }]);
const call = { projectId: 'p', creationId: 'v1', expectedModel: model };
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-preview-test-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true, maxRetries: 3 }));
  return { root, find: () => 'editor', launch: vi.fn(async (_exe: string, _path: string) => {}) };
}
it('generates standalone places with anchored geometry and no scripts or project writes', async () => {
  const target = setup(), service = { studioModel: async () => ({ model, name: '<Item class="Script">' }) };
  for (let n = 0; n < 2; n++) expect(await previewCreation(service, call, () => true, target)).toBe('started');
  expect(readdirSync(target.root)).toHaveLength(2);
  for (const [exe, place] of target.launch.mock.calls) {
    expect(exe).toBe('editor');
    expect(dirname(dirname(place))).toBe(target.root);
    expect(place).toMatch(/\.rbxlx$/);
    const xml = readFileSync(place, 'utf8');
    expect(xml.match(/<Item class="([^"]+)"/g)).toEqual(['<Item class="Workspace"', '<Item class="Camera"', '<Item class="Model"', '<Item class="Part"']);
    expect(xml).toContain('<bool name="Anchored">true</bool>');
    expect(xml).not.toContain('class="Script"');
    await removePreview(place, xml);
  }
  expect(readdirSync(target.root)).toHaveLength(0);
});
it('cleans abandoned copies, protects saved changes and rechecks team access before launch', async () => {
  const target = setup(), take = { name: 'Roof', model }, studioModel = vi.fn(async () => take);
  const grant = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
  expect(await previewCreation({ studioModel }, call, grant, target)).toBe('unavailable');
  expect(readdirSync(target.root)).toHaveLength(0);
  const team = { workspaceId: 'w', expectedMemberId: 'm' };
  const lost = vi.fn().mockResolvedValueOnce(take).mockResolvedValue(null);
  expect(await previewCreation({ studioModel: lost }, { ...call, team }, () => true, target)).toBe('changed');
  expect(readdirSync(target.root)).toHaveLength(0);
  target.launch.mockRejectedValueOnce(Error('failed'));
  expect(await previewCreation({ studioModel }, call, () => true, target)).toBe('failed');
  expect(readdirSync(target.root)).toHaveLength(0);
  let cleanup: (() => Promise<void>) | undefined, path = '';
  await previewCreation({ studioModel }, call, () => true, { ...target, launch: async (_, file, closed) => { path = file; cleanup = closed; } });
  writeFileSync(path, 'personal edits');
  await cleanup!();
  expect(readFileSync(path, 'utf8')).toBe('personal edits');
});

it('starts nothing without current access, a verified model and an installed editor', async () => {
  const target = setup(), studioModel = vi.fn(async () => ({ model, name: 'Roof' }));
  expect(await previewCreation({ studioModel }, call, () => false, target)).toBe('unavailable');
  expect(await previewCreation({ studioModel }, call, () => true, { ...target, find: () => null })).toBe('missing');
  expect(studioModel).not.toHaveBeenCalled();
  expect(await previewCreation({ studioModel: async () => null }, call, () => true, target)).toBe('changed');
  expect(await previewCreation({ studioModel }, call, vi.fn().mockReturnValueOnce(true).mockReturnValue(false), target)).toBe('changed');
  await expect(previewCreation({ studioModel: async () => { throw Error('revoked'); } }, call, () => true, target)).rejects.toThrow('revoked');
  expect(readdirSync(target.root)).toHaveLength(0);
  expect(target.launch).not.toHaveBeenCalled();
});
