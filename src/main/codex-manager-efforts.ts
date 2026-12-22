import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { deviceManagerEfforts, type DeviceManagerEffort } from '../shared/device-manager';

/** Only explicit model IDs and advertised level IDs leave the local Codex catalog. */
export function codexManagerEfforts(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  const result = new Map<string, DeviceManagerEffort[]>();
  if (!isAbsolute(home)) return result;
  try {
    const path = join(home, 'models_cache.json');
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 8 * 1024 * 1024) return result;
    const catalog = JSON.parse(readFileSync(path, 'utf8'));
    const age = Date.now() - Date.parse(catalog?.fetched_at);
    if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000 || !Array.isArray(catalog.models)) return result;
    const seen = new Set<string>();
    for (const model of catalog.models) {
      const id = model?.slug;
      if (typeof id !== 'string' || !id) continue;
      if (seen.has(id)) { result.delete(id); continue; }
      seen.add(id);
      if (!Array.isArray(model.supported_reasoning_levels)) continue;
      const levels = deviceManagerEfforts.filter(level =>
        model.supported_reasoning_levels.some((item: { effort?: unknown }) => item?.effort === level));
      if (levels.length) result.set(id, levels);
    }
  } catch { result.clear(); } // Missing, unreadable or malformed catalogs never grant an override.
  return result;
}
