import { useEffect, useState, useSyncExternalStore } from 'react';
import { modelParts } from '../shared/block-model';
import { modelGlb } from '../shared/block-model-glb';
import { fileEnding, type Creation, type CreationScope } from '../shared/creations';

type Shown = Pick<Creation, 'id' | 'kind' | 'here' | 'name' | 'model' | 'file'>;
type Model = Pick<Creation, 'id' | 'name' | 'model'>;
/** Built worlds and models can be turned around. Only models can also come from a local GLB file. */
export const showsModel = ({ kind, model, file, here }: Pick<Creation, 'kind' | 'model' | 'file' | 'here'>): boolean =>
  kind === 'map' ? model !== undefined : kind === 'model' && (model !== undefined || Boolean(here && file && fileEnding(file.file) === 'glb'));
/** Half from the front, and the same from behind. */
const FRONT = .56, BACK = FRONT + Math.PI, MODEL_SIDE = 512;
const SIDE = 640, KEPT = 120;
const pictures = new Map<string, Promise<string | null>>();
let line: Promise<unknown> = Promise.resolve();

/** A picture can have many millions of pixels. Only a small copy of it stays in memory. */
async function small(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return blob;
  const full = await createImageBitmap(blob), share = Math.min(1, SIDE / Math.max(full.width, full.height));
  try {
    if (share === 1) return blob;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(full.width * share)); canvas.height = Math.max(1, Math.round(full.height * share));
    canvas.getContext('2d')!.drawImage(full, 0, 0, canvas.width, canvas.height);
    return await new Promise(resolve => { canvas.toBlob(made => resolve(made ?? blob), 'image/webp', .85); });
  } finally { full.close(); }
}

/** The file of a model as it is shown here. Nothing when it lies on another device or cannot be read. */
export async function modelBytes(scope: CreationScope, { id, name, model }: Model): Promise<Uint8Array | null> {
  if (model !== undefined) return modelGlb(name, modelParts(model));
  const found = await window.studio.creationContent({ ...scope, creationId: id });
  return found?.type === 'model/gltf-binary' ? found.bytes : null;
}
/** Loaded only once a model is there. */
const photograph = async (bytes: Uint8Array, sides: readonly number[], ground?: string) => (await import('./components/model-photo')).photographModel(bytes, MODEL_SIDE, sides, ground);
/** Both sides of a model on one sheet, so that the agent sees what it built. Without a picture it still has the numbers. */
export async function modelLook(scope: CreationScope, model: Model): Promise<Uint8Array | undefined> {
  try { const bytes = await modelBytes(scope, model); return bytes ? new Uint8Array(await (await photograph(bytes, [FRONT, BACK], '#e8e9e9')).arrayBuffer()) : undefined; } catch { return undefined; }
}

async function picturedFile(scope: CreationScope, { id, kind, name, model }: Omit<Shown, 'here'>): Promise<Blob | null> {
  if (kind === 'model' || kind === 'map') { const bytes = await modelBytes(scope, { id, name, model }); return bytes && photograph(bytes, [FRONT]); }
  const found = await window.studio.creationContent({ ...scope, creationId: id });
  return found && small(new Blob([found.bytes as Uint8Array<ArrayBuffer>], { type: found.type }));
}

function picture(scope: CreationScope, item: Omit<Shown, 'here'>): Promise<string | null> {
  const { id } = item, known = pictures.get(id);
  if (known) return known;
  // One after the other, so that a full collection does not hold all of its files at once.
  const made = line.then(async () => {
    const found = await picturedFile(scope, item);
    return found && URL.createObjectURL(found);
  }).catch(() => null);
  line = made;
  pictures.set(id, made);
  // Without a picture the next look asks again.
  void made.then(url => { if (!url) pictures.delete(id); });
  for (const [oldest, gone] of pictures) { if (pictures.size <= KEPT) break; pictures.delete(oldest); void gone.then(url => { if (url) URL.revokeObjectURL(url); }); }
  return made;
}

/** The address of a picture that somebody added, or of how a model looks, as soon as it is there. */
export function useCreationPicture(scope: CreationScope, item: Shown): string | undefined {
  const { id, kind, here } = item, [url, setUrl] = useState<string>(), wanted = kind === 'picture' && here === true || showsModel(item);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    if (wanted) void picture(scope, item).then(found => { if (live) setUrl(found ?? undefined); });
    return () => { live = false; };
  }, [id, wanted]);
  return url;
}

let playing: { id: string; stop(): void } | undefined;
const listeners = new Set<() => void>();
const now = (next: typeof playing) => { playing = next; for (const listener of [...listeners]) listener(); };

/** One sound at a time in the whole app. */
export function useCreationSound(scope: CreationScope, id: string): { on: boolean; toggle(): Promise<void> } {
  const on = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => playing?.id === id, () => false);
  useEffect(() => () => { if (playing?.id === id) playing.stop(); }, [id]);
  return { on, async toggle() {
    const again = playing?.id === id;
    playing?.stop();
    if (again) return;
    const found = await window.studio.creationContent({ ...scope, creationId: id });
    if (!found) throw new Error('Die Datei liegt auf einem anderen Computer.');
    const url = URL.createObjectURL(new Blob([found.bytes as Uint8Array<ArrayBuffer>], { type: found.type })), audio = new Audio(url);
    const stop = () => { audio.pause(); URL.revokeObjectURL(url); if (playing?.stop === stop) now(undefined); };
    playing?.stop();
    audio.addEventListener('ended', stop);
    now({ id, stop });
    try { await audio.play(); } catch { stop(); throw new Error('Dieser Sound lässt sich hier nicht abspielen.'); }
  } };
}
