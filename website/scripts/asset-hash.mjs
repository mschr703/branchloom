import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';

/**
 * Computes a deterministic 8-character lowercase SHA-256 content hash.
 * Stable across unchanged rebuilds; changes immediately when content bytes change.
 */
export function computeContentHash(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  return createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

/**
 * Turns "/assets/styles.css" + "a1b2c3d4" into "/assets/styles.a1b2c3d4.css".
 */
export function toHashedLogicalPath(logicalPath, hash8) {
  const ext = extname(logicalPath);
  const stem = ext ? logicalPath.slice(0, -ext.length) : logicalPath;
  return `${stem}.${hash8}${ext}`;
}

/**
 * Writes content under its content-hashed filename inside outDir and registers
 * logicalPath -> hashedPath in manifestMap.
 */
export function emitHashedAsset(outDir, logicalPath, content, manifestMap) {
  const hash8 = computeContentHash(content);
  const hashedLogical = toHashedLogicalPath(logicalPath, hash8);
  const relDisk = hashedLogical.replace(/^\/+/, '');
  const fullPath = join(outDir, relDisk);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  manifestMap.set(logicalPath, hashedLogical);
  return hashedLogical;
}

/**
 * Rewrites font URL references inside CSS to their emitted content-hashed URLs.
 */
export function rewriteCssAssetUrls(cssText, manifestMap) {
  let updated = cssText;
  for (const [logicalPath, hashedPath] of manifestMap.entries()) {
    updated = updated.replaceAll(`url('${logicalPath}')`, `url('${hashedPath}')`);
    updated = updated.replaceAll(`url("${logicalPath}")`, `url("${hashedPath}")`);
    updated = updated.replaceAll(`url(${logicalPath})`, `url(${hashedPath})`);
  }
  return updated;
}
