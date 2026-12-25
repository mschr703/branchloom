import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type { CreationFileCall } from '../shared/creations';
import type { CreationService } from './creation-service';

/** Saves one icon wherever the person wants it. `folder` replaces the question while the app tests itself. */
export async function saveCreationFile(service: Pick<CreationService, 'file'>, call: CreationFileCall, window: BrowserWindow | null, folder: string | null = null): Promise<{ file: string } | null> {
  if (!window || window.isDestroyed()) throw new Error('Das Fenster ist nicht verfügbar.');
  const { name, bytes } = await service.file(call), format = name.slice(name.lastIndexOf('.') + 1);
  const choice = folder ? { canceled: false, filePath: join(folder, name) } : await dialog.showSaveDialog(window, { defaultPath: name, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
  if (choice.canceled || !choice.filePath) return null;
  await writeFile(choice.filePath, bytes);
  return { file: choice.filePath };
}
