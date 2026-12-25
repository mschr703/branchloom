import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkedColours, checkedStyleCard, STYLE_PICTURE_BYTES, STYLE_PICTURE_SIDE, STYLE_PICTURES, type StyleCard, type StylePicture, type StyleScope } from '../shared/project-style';
import type { AdvisoryUsage } from '../shared/usage';
import type { StudioStore } from './store';

/** A cloud project has no row on this device, so nothing here can point to one. */
export const PLACE_COLUMNS = `project_id TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT '', member_id TEXT NOT NULL DEFAULT ''`;

export function installStyleDesk(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS style_desks (${PLACE_COLUMNS}, card_json TEXT NOT NULL, before_json TEXT, unknown_json TEXT NOT NULL DEFAULT '[]', usage_json TEXT,
    PRIMARY KEY (project_id, workspace_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS style_pictures (id TEXT PRIMARY KEY, ${PLACE_COLUMNS}, jpeg BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, colours_json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS style_pictures_place ON style_pictures(project_id, workspace_id, member_id);
  CREATE TRIGGER IF NOT EXISTS style_desks_project_gone AFTER DELETE ON projects BEGIN
    DELETE FROM style_desks WHERE project_id = OLD.id AND workspace_id = '';
    DELETE FROM style_pictures WHERE project_id = OLD.id AND workspace_id = '';
  END`);
}

export const place = ({ projectId, team }: StyleScope) => [projectId, team?.workspaceId ?? '', team?.expectedMemberId ?? ''] as const;
export const HERE = 'project_id = ? AND workspace_id = ? AND member_id = ?';
export interface SavedDesk { card: StyleCard; undo: boolean; unknown: string[]; usage?: AdvisoryUsage }

/** Width and height from the header. The picture itself is only decoded by the window that shows it and by the agent. */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
    const kind = bytes[at + 1]!;
    if (kind >= 0xc0 && kind <= 0xc3) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** What the person collects before a style is chosen. Nothing here ever goes to a team server. */
export class StyleDesks {
  constructor(private readonly store: Pick<StudioStore, 'db'>) {}
  private get db() { return this.store.db; }

  read(scope: StyleScope): SavedDesk | null {
    const row = this.db.prepare(`SELECT card_json, before_json, unknown_json, usage_json FROM style_desks WHERE ${HERE}`).get(...place(scope)) as
      { card_json: string; before_json: string | null; unknown_json: string; usage_json: string | null } | undefined;
    return row ? { card: JSON.parse(row.card_json), undo: row.before_json !== null, unknown: JSON.parse(row.unknown_json), ...(row.usage_json && { usage: JSON.parse(row.usage_json) }) } : null;
  }

  /** The person changed something. A step back to before the proposal stays possible. */
  save(scope: StyleScope, card: StyleCard): void {
    this.db.prepare(`INSERT INTO style_desks (project_id, workspace_id, member_id, card_json) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET card_json = excluded.card_json`)
      .run(...place(scope), JSON.stringify(checkedStyleCard(card)));
  }

  propose(scope: StyleScope, before: StyleCard, card: StyleCard, unknown: string[], usage: AdvisoryUsage): void {
    this.db.prepare(`INSERT INTO style_desks (project_id, workspace_id, member_id, card_json, before_json, unknown_json, usage_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
      card_json = excluded.card_json, before_json = excluded.before_json, unknown_json = excluded.unknown_json, usage_json = excluded.usage_json`)
      .run(...place(scope), JSON.stringify(card), JSON.stringify(before), JSON.stringify(unknown), JSON.stringify(usage));
  }

  undo(scope: StyleScope): void {
    if (!this.db.prepare(`UPDATE style_desks SET card_json = before_json, before_json = NULL, unknown_json = '[]', usage_json = NULL WHERE ${HERE} AND before_json IS NOT NULL`).run(...place(scope)).changes)
      throw new Error('Hier gibt es nichts zurückzunehmen.');
  }

  /** The card went into use, so the way there no longer matters. */
  settle(scope: StyleScope, card: StyleCard): void {
    this.save(scope, card);
    this.db.prepare(`UPDATE style_desks SET before_json = NULL, unknown_json = '[]', usage_json = NULL WHERE ${HERE}`).run(...place(scope));
  }

  pictures(scope: StyleScope): StylePicture[] {
    return (this.db.prepare(`SELECT id, width, height, colours_json FROM style_pictures WHERE ${HERE} ORDER BY rowid`).all(...place(scope)) as { id: string; width: number; height: number; colours_json: string }[])
      .map(({ colours_json, ...picture }) => ({ ...picture, colours: JSON.parse(colours_json) as string[] }));
  }

  /** The window made the picture smaller and gives only its bytes, never a path. */
  addPicture(scope: StyleScope, bytes: unknown, colours: unknown): void {
    const measured = checkedColours(colours), picture = bytes instanceof Uint8Array && bytes.byteLength <= STYLE_PICTURE_BYTES ? Buffer.from(bytes) : null, size = picture && jpegSize(picture);
    if (!size || size.width < 1 || size.height < 1 || Math.max(size.width, size.height) > STYLE_PICTURE_SIDE) throw new Error('Dieses Bild lässt sich nicht verwenden.');
    if (this.pictures(scope).length >= STYLE_PICTURES) throw new Error(`Mehr als ${STYLE_PICTURES} Bilder gehen nicht.`);
    this.db.prepare('INSERT INTO style_pictures (id, project_id, workspace_id, member_id, jpeg, width, height, colours_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), ...place(scope), picture, size.width, size.height, JSON.stringify(measured));
  }

  removePicture(scope: StyleScope, id: string): void { this.db.prepare(`DELETE FROM style_pictures WHERE ${HERE} AND id = ?`).run(...place(scope), id); }

  pictureBytes(scope: StyleScope, id: string): Buffer {
    const bytes = this.db.prepare(`SELECT jpeg FROM style_pictures WHERE ${HERE} AND id = ?`).pluck().get(...place(scope), id) as Buffer | undefined;
    if (!bytes) throw new Error('Dieses Bild gibt es nicht mehr.');
    return bytes;
  }
}
