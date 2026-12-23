import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GraphicsState } from '../shared/graphics';

/** Electron only accepts this before it is ready. Create it right after the data folder is known. */
export class GraphicsAcceleration {
  private readonly file: string;
  private readonly active: boolean;
  private enabled: boolean;

  constructor(directory: string, disable: () => void) {
    this.file = join(directory, 'graphics.json');
    this.active = this.enabled = this.read();
    if (!this.active) disable();
  }

  /** A missing or damaged file must never keep the app from starting as usual. */
  private read() {
    try { return (JSON.parse(readFileSync(this.file, 'utf8')) as { hardwareAcceleration?: unknown } | null)?.hardwareAcceleration !== false; }
    catch { return true; }
  }

  /** Without a value this only reports. A change applies with the next start of the app. */
  change(enabled?: boolean): GraphicsState {
    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') throw new Error('Invalid graphics setting.');
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify({ hardwareAcceleration: enabled }), { flag: 'wx' });
        renameSync(temporary, this.file);
      } finally { rmSync(temporary, { force: true }); }
      this.enabled = enabled;
    }
    return { enabled: this.enabled, active: this.active };
  }
}
