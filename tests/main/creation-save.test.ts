import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

const { showSaveDialog, showOpenDialog } = vi.hoisted(() => ({ showSaveDialog: vi.fn(), showOpenDialog: vi.fn() }));
vi.mock('electron', () => ({ dialog: { showSaveDialog, showOpenDialog } }));
import { addCreationFile, saveCreationFile } from '../../src/main/creation-save';
import { removeFolder } from '../../src/main/remove-folder';

it('asks where the picture belongs and writes nothing when the person closes the dialog', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-save-')), window = { isDestroyed: () => false } as Electron.BrowserWindow;
  onTestFinished(() => removeFolder(root));
  const call = { projectId: 'p', creationId: 'c', format: 'png' as const }, service = { file: vi.fn(async () => ({ name: 'muenze.png', bytes: Buffer.from('png') })) };
  showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: join(root, 'no.png') });
  expect(await saveCreationFile(service, call, window)).toBeNull();
  expect(existsSync(join(root, 'no.png'))).toBe(false);
  showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(root, 'yes.png') });
  expect(await saveCreationFile(service, call, window)).toEqual({ file: join(root, 'yes.png') });
  expect(readFileSync(join(root, 'yes.png'), 'utf8')).toBe('png');
  expect(service.file).toHaveBeenLastCalledWith(call);
  expect(showSaveDialog).toHaveBeenLastCalledWith(window, { defaultPath: 'muenze.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
  await expect(saveCreationFile(service, call, null)).rejects.toThrow('Das Fenster ist nicht verfügbar.');
  // A look by the test of the app has nobody who could answer.
  expect(await saveCreationFile(service, call, window, root)).toEqual({ file: join(root, 'muenze.png') });
});

it('offers only files that fit, and leaves everything as it is when the person closes the dialog', async () => {
  const window = { isDestroyed: () => false } as Electron.BrowserWindow, service = { addFile: vi.fn(async () => ({ creationId: 'c' })) }, call = { projectId: 'p', kind: 'icon' as const };
  showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  expect(await addCreationFile(service, call, window)).toBeNull();
  expect(service.addFile).not.toHaveBeenCalled();
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/x.png'] });
  expect(await addCreationFile(service, call, window)).toEqual({ creationId: 'c' });
  expect(service.addFile).toHaveBeenCalledWith(call, '/tmp/x.png');
  expect(showOpenDialog).toHaveBeenLastCalledWith(window, { properties: ['openFile'], filters: [{ name: 'SVG, PNG, JPG, JPEG, WEBP', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp'] }] });
  showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
  await addCreationFile(service, { projectId: 'p', kind: 'sound' }, window);
  expect(showOpenDialog.mock.lastCall![1].filters[0].extensions).toEqual(['mp3', 'ogg', 'wav', 'flac']);
  await addCreationFile(service, { projectId: 'p' }, window);
  expect(showOpenDialog.mock.lastCall![1].filters[0].extensions).toHaveLength(15);
  showOpenDialog.mockClear();
  expect(await addCreationFile(service, { projectId: 'p', kind: 'map' }, window)).toBeNull();
  expect(showOpenDialog).not.toHaveBeenCalled();
  await expect(addCreationFile(service, call, null)).rejects.toThrow('Das Fenster ist nicht verfügbar.');
});
