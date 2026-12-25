import type { ProjectQaCapture } from './types';

// The project index records the requested route, not the page reached after redirects.
// Never display credentials, query strings or fragments, or navigate to the route.
export function capturedPage({ requestedUrl, viewportWidth: width, viewportHeight: height }: Pick<ProjectQaCapture, 'requestedUrl' | 'viewportWidth' | 'viewportHeight'>) {
  if (![width, height].every(size => Number.isSafeInteger(size) && size > 0)) return null;
  let url: URL;
  try { url = new URL(requestedUrl); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return { route: url.origin + url.pathname, viewport: width + ' × ' + height + ' px' };
}
