export interface ReleaseNewsState {
  /** The version of the running app. */
  version: string;
  /** The version whose news this profile was shown last. Without it, the app was used before there was such a window. */
  seen: string | null;
}

const parts = (version: string) => version.split('.', 3).map(part => Number.parseInt(part, 10) || 0);

/** Below zero when the first version is the older one. */
export function compareVersions(first: string, second: string): number {
  const other = parts(second);
  return parts(first).map((part, index) => part - (other[index] ?? 0)).find(Boolean) ?? 0;
}

/** News of a version that is still to come stay quiet, and so does a small update that brings none of its own. */
export function hasUnseenNews(newsOf: string, { version, seen }: ReleaseNewsState): boolean {
  return compareVersions(newsOf, version) <= 0 && (seen === null || compareVersions(newsOf, seen) > 0);
}
