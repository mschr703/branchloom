import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Creation, CreationScope } from '../shared/creations';

type Shown = Pick<Creation, 'id' | 'kind' | 'here'>;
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

function picture(scope: CreationScope, id: string): Promise<string | null> {
  const known = pictures.get(id);
  if (known) return known;
  // One after the other, so that a full collection does not hold all of its files at once.
  const made = line.then(async () => {
    const found = await window.studio.creationContent({ ...scope, creationId: id });
    return found && URL.createObjectURL(await small(new Blob([found.bytes as Uint8Array<ArrayBuffer>], { type: found.type })));
  }).catch(() => null);
  line = made;
  pictures.set(id, made);
  // Without a picture the next look asks again.
  void made.then(url => { if (!url) pictures.delete(id); });
  for (const [oldest, gone] of pictures) { if (pictures.size <= KEPT) break; pictures.delete(oldest); void gone.then(url => { if (url) URL.revokeObjectURL(url); }); }
  return made;
}

/** The address of a picture that somebody added, as soon as it is there. */
export function useCreationPicture(scope: CreationScope, { id, kind, here }: Shown): string | undefined {
  const [url, setUrl] = useState<string>(), wanted = kind === 'picture' && here === true;
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    if (wanted) void picture(scope, id).then(found => { if (live) setUrl(found ?? undefined); });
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
