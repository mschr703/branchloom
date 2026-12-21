import type { ProjectQaCapture } from '../../shared/types';

// Match the card QA byte limit. Reject URLs, other formats and oversized rasters before decoding in an image.
function capturePng(value: string) {
  const prefix = 'data:image/png;base64,';
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > prefix.length + 1_333_336) return false;
  const bytes = atob(value.slice(prefix.length));
  if (bytes.length > 1_000_000 || !bytes.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') ||
      !bytes.endsWith('IEND\xae\x42\x60\x82')) return false;
  const size = new DataView(Uint8Array.from(bytes.slice(16, 24), c => c.charCodeAt(0)).buffer);
  const width = size.getUint32(0), height = size.getUint32(4);
  return width > 0 && height > 0 && width <= 4096 && height <= 4096;
}

export async function savedPng({ cardId, id }: ProjectQaCapture) {
  try {
    const png = await window.studio.cardQaScreenshot({ cardId, reportId: id });
    if (capturePng(png)) return png;
  } catch { /* Missing, expired or malformed saved image. */ }
  return null;
}

export function recentCaptures(rows: ProjectQaCapture[]) {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (typeof row.id !== 'string' || !row.id || seen.has(row.id) || !Number.isFinite(Date.parse(row.endedAt))) return false;
    seen.add(row.id);
    return true;
  }).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
}

export interface CaptureSeries {
  cardId: string;
  route: string;
  viewport: string;
  shots: ProjectQaCapture[];
}

// The project index records the requested route, not the page reached after redirects.
// Never display credentials, query strings or fragments, or navigate to the route.
export function captureSeries(rows: ProjectQaCapture[]) {
  const groups = new Map<string, CaptureSeries>();
  for (const row of rows) {
    const { cardId, viewportWidth: width, viewportHeight: height } = row;
    if (![width, height].every(size => Number.isSafeInteger(size) && size > 0)) continue;
    let url: URL;
    try { url = new URL(row.requestedUrl); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    const route = url.origin + url.pathname;
    const viewport = width + ' × ' + height + ' px';
    const key = JSON.stringify([cardId, route, viewport]);
    const series: CaptureSeries = groups.get(key) ?? { cardId, route, viewport, shots: [] };
    series.shots.push(row);
    groups.set(key, series);
  }
  return [...groups.values()].filter(({ shots }) => Date.parse(shots[0]!.endedAt) > Date.parse(shots.at(-1)!.endedAt));
}
