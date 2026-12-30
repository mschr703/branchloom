import type { ProjectCheckStep } from './project-check';
import { MAX_ROUTE_PAGES } from './team-joint-checks';

/** Pages are names inside the chosen snapshot, never URLs, selectors or working-tree paths. */
export function validSiteRoute(steps: readonly ProjectCheckStep[]): boolean {
  return Array.isArray(steps) && steps.length > 0 && steps.length <= MAX_ROUTE_PAGES &&
    steps[0]?.target === 'index.html' && Array.from(steps).every((step, index) => {
      if (step?.action !== 'page' || step.expected !== '' ||
        Object.keys(step).some(k => !['action', 'target', 'expected'].includes(k))) return false;
      const name = step.target;
      return typeof name === 'string' && name.length <= 120 && name.normalize('NFC') === name &&
        name !== steps[index - 1]?.target && /^[\p{L}\p{N}\p{M} ._()/-]+\.html$/iu.test(name) &&
        name.split('/').every(part => !!part && !/^[. ]|[. ]$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part) &&
          !/^(?:appdata|users|home|node_modules|profiles?)$/i.test(part)) &&
        !/(?:^|[/. _-])(?:password|bearer|api[-_]?key|session|tokens?|secrets?|credentials?|private[-_]?key|env)(?=[/. _-]|$)|[a-z0-9_-]{43}/i.test(name);
    });
}
