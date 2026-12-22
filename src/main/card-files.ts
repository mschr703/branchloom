import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { CARD_FILE, CARD_FILE_LIMIT, CARD_IMAGE_BYTES, type CardFileDraft } from '../shared/new-card';
import type { Card, StudioAPI } from '../shared/types';
import { attachmentAvailable, canOpenAttachment, checkedAttachmentPath } from './card-attachments';
import type { StudioStore } from './store';

const IMAGE_NAME = /^\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp)$/;
const WEEK = 7 * 24 * 60 * 60_000;

function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'gif';
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
}

/** Files on this device chosen for a card that does not exist yet. The window only ever holds their IDs.
 * Chosen files stay where they are. Only a pasted image, which has no file, is written to the app folder. */
export class CardFiles {
  private readonly drafts = new Map<string, CardFileDraft & { path: string }>();

  constructor(private readonly store: StudioStore, private readonly images: string) {}

  stage(input: string): CardFileDraft {
    let file: ReturnType<typeof checkedAttachmentPath>;
    try { file = checkedAttachmentPath(input); } catch { throw new Error(CARD_FILE.kind); }
    const known = [...this.drafts.values()].find(draft => draft.path === file.path);
    if (known) this.drafts.delete(known.id);
    return this.remember(file, known?.id);
  }

  stageImage(input: Uint8Array): CardFileDraft {
    if (!(input instanceof Uint8Array)) throw new Error(CARD_FILE.image);
    if (input.byteLength > CARD_IMAGE_BYTES) throw new Error(CARD_FILE.size);
    const bytes = Buffer.from(input), type = imageType(bytes);
    if (!type) throw new Error(CARD_FILE.image);
    mkdirSync(this.images, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
    const path = join(this.images, `${stamp}-${randomUUID().slice(0, 8)}.${type}`);
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    return this.remember(checkedAttachmentPath(path));
  }

  release(ids: string[]): void {
    for (const id of Array.isArray(ids) ? ids : []) {
      const draft = this.drafts.get(id);
      this.drafts.delete(id);
      if (draft) this.discard(draft.path);
    }
  }

  /** The window with the open form is gone. */
  clear(): void { this.release([...this.drafts.keys()]); }

  /** The card and its links are saved together, or neither is. */
  createCard({ files = [], ...fields }: Parameters<StudioAPI['createCard']>[0]): Card {
    if (!Array.isArray(files)) throw new Error(CARD_FILE.unknown);
    if (files.length > CARD_FILE_LIMIT) throw new Error(CARD_FILE.many);
    const chosen = files.map(id => {
      const draft = this.drafts.get(id);
      if (!draft) throw new Error(CARD_FILE.unknown);
      if (!attachmentAvailable(draft.path)) throw new Error(CARD_FILE.gone + draft.name);
      return draft.path;
    });
    const card = this.store.db.transaction(() => {
      const created = this.store.createCard(fields);
      if (chosen.length) this.store.addCardAttachments(created.id, chosen);
      return created;
    })();
    for (const id of files) this.drafts.delete(id);
    return card;
  }

  removeAttachment(input: { cardId: string; attachmentId: string }): void {
    const path = this.store.db.prepare('SELECT path FROM card_attachments WHERE id = ? AND card_id = ?')
      .pluck().get(input.attachmentId, input.cardId) as string | undefined;
    this.store.removeCardAttachment(input);
    if (path) this.discard(path);
  }

  /** Deletes pasted images that no card links any more, such as those of a card deleted for good. */
  sweep(olderThan = WEEK): void {
    let names: string[], folder: string;
    try { names = readdirSync(this.images); folder = realpathSync(this.images); } catch { return; }
    for (const name of names) {
      if (!IMAGE_NAME.test(name)) continue;
      const path = join(folder, name);
      let age: number;
      // Runs while the app starts. One unreadable image must not stop that or keep the others here.
      try { age = Date.now() - statSync(path).mtimeMs; } catch { continue; }
      if (age >= olderThan) this.discard(path);
    }
  }

  private remember({ path, name, size }: ReturnType<typeof checkedAttachmentPath>, id: string = randomUUID()): CardFileDraft {
    // A window that never releases its choice must not grow this list forever.
    if (this.drafts.size >= 10 * CARD_FILE_LIMIT) throw new Error(CARD_FILE.many);
    const draft = { id, name, size, canOpen: canOpenAttachment(name) };
    this.drafts.set(id, { ...draft, path });
    return draft;
  }

  /** Never touches a file outside the folder for pasted images. */
  private discard(path: string): void {
    if (!IMAGE_NAME.test(basename(path)) || [...this.drafts.values()].some(draft => draft.path === path) ||
        this.store.db.prepare('SELECT 1 FROM card_attachments WHERE path = ? LIMIT 1').get(path)) return;
    try { if (dirname(path) === realpathSync(this.images)) rmSync(path, { force: true }); }
    catch { /* A locked image is removed by a later sweep. */ }
  }
}
