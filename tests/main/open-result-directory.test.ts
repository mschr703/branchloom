import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { openResultDirectory } from '../../src/main/open-result-directory';
import type { StudioStore } from '../../src/main/store';

it('opens only the stored local folder and refuses a missing project, plain file, URL or share', async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-project-folder-')));
  try {
    const file = join(root, 'index.html');
    writeFileSync(file, 'sample');
    const open = vi.fn(async (_: string) => '');
    let path = root;
    const store = { project(id: string) {
      if (id !== 'selected') throw Error('missing');
      return { path };
    } } as Pick<StudioStore, 'project'>;
    await expect(openResultDirectory(store, 'other', open)).rejects.toThrow();
    for (path of ['https://example.invalid/', '//example.invalid/shared', 'relative', file, join(root, 'absent')]) {
      await expect(openResultDirectory(store, 'selected', open)).rejects.toThrow();
    }
    expect(open).not.toHaveBeenCalled();
    path = root;
    await openResultDirectory(store, 'selected', open);
    expect(open).toHaveBeenCalledExactlyOnceWith(root);
    open.mockResolvedValue('No handler');
    await expect(openResultDirectory(store, 'selected', open)).rejects.toThrow();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
