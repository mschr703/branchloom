import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import { creationEndings, creationKinds, fitsNeed, nextEndings, type AddCreationFileCall, type CreationFileCall } from '../shared/creations';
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

/** Lets the person choose a file for the collection. Only kinds that fit are offered. */
export async function addCreationFile(service: Pick<CreationService, 'addFile'>, call: AddCreationFileCall, window: BrowserWindow | null): Promise<{ creationId: string } | null> {
  if (!window || window.isDestroyed()) throw new Error('Das Fenster ist nicht verfügbar.');
  const extensions = call.versionOf !== undefined && call.kind !== undefined ? [...nextEndings(call.kind)] : creationKinds.flatMap(kind => kind === 'map' || call.kind !== undefined && !fitsNeed(call.kind, kind) ? [] : kind === 'icon' ? ['svg'] : creationEndings[kind]);
  if (!extensions.length) return null;
  const { canceled, filePaths: [path] } = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: extensions.map(ending => ending.toUpperCase()).join(', '), extensions }] });
  return canceled || !path ? null : service.addFile(call, path);
}
