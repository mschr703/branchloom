import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { CodexModel } from '../shared/codex-models';
import { COLUMN_EFFORTS } from '../shared/column-settings';
import { deviceManagerEfforts, type DeviceManagerEffort } from '../shared/device-manager';

const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex');

/** Only explicit model IDs and advertised level IDs leave the local Codex catalog. */
export function codexModels(home = codexHome()): CodexModel[] {
  if (!isAbsolute(home)) return [];
  try {
    const path = join(home, 'models_cache.json');
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 8 * 1024 * 1024) return [];
    const catalog = JSON.parse(readFileSync(path, 'utf8'));
    const age = Date.now() - Date.parse(catalog?.fetched_at);
    if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000 || !Array.isArray(catalog.models)) return [];
    const result = new Map<string, CodexModel>();
    const seen = new Set<string>();
    for (const model of catalog.models) {
      const id = model?.slug;
      if (typeof id !== 'string' || !/^[^\s\x00-\x1f\x7f-][^\s\x00-\x1f\x7f]{0,199}$/.test(id)) continue;
      if (seen.has(id)) { result.delete(id); continue; }
      seen.add(id);
      const advertised: unknown[] = Array.isArray(model.supported_reasoning_levels)
        ? model.supported_reasoning_levels.map((item: { effort?: unknown } | null) => item?.effort) : [];
      result.set(id, { id, efforts: COLUMN_EFFORTS.map(level => level.value).filter(level => advertised.includes(level)),
        ...(model.visibility === 'hide' && { hidden: true as const }) });
    }
    return [...result.values()];
  } catch { return []; } // Missing, unreadable or malformed catalogs never grant an override.
}

/** The isolated text launcher accepts fewer levels than a card run. */
export function codexManagerEfforts(home = codexHome()) {
  const result = new Map<string, DeviceManagerEffort[]>();
  for (const { id, efforts } of codexModels(home)) {
    const levels = deviceManagerEfforts.filter(level => efforts.includes(level));
    if (levels.length) result.set(id, levels);
  }
  return result;
}
