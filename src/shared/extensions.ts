// Reviewed, offline snapshot. Never evaluate extension code from a remote branch.
export const catalogRevision = '95ae92d1ed6862bcc8a18cb567a4a35faeced060';
export const descriptors = [
  {
    "id": "studio-models",
    "version": "1.0.0",
    "name": "Studio Models",
    "adapter": "studio-selection-v1",
    "permissions": [
      "studio:discover",
      "studio:read-selection"
    ],
    "publisher": "mschr703",
    "api": 1
  },
  {
    "id": "repository-report",
    "version": "1.0.0",
    "name": "Repository Report",
    "adapter": "git-tree-v1",
    "permissions": [
      "git:read-tree"
    ],
    "publisher": "mschr703",
    "api": 1
  }
] as const;
type Bundled = typeof descriptors[number];
export type ExtensionId = Bundled['id'];
type Published<D> = D extends Bundled ? Omit<D, 'version'> & { version: string } : never;
export type Descriptor = Published<Bundled>;

/** Only data revisions for precisely the adapters this client has audited. Keep the
 * local name, publisher and permission list even when the catalogue changes. */
export function approvedDescriptors(releases: unknown, previousReleases?: unknown): Descriptor[] {
  // A malformed, missing or older revision must never reinstate an old local grant.
  const baseline = previousReleases === undefined ? descriptors : approvedDescriptors(previousReleases);
  return baseline.map(current => {
    if (!Array.isArray(releases)) return current;
    const matches = releases.filter(item => item?.id === current.id);
    const item = matches[0];
    if (matches.length !== 1 || item.api !== current.api || item.name !== current.name ||
      item.publisher !== current.publisher || item.adapter !== current.adapter ||
      Object.keys(item).length !== Object.keys(current).length ||
      JSON.stringify(item.permissions) !== JSON.stringify(current.permissions) ||
      typeof item.version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(item.version)) return current;
    const previous = current.version.split('.').map(Number);
    const next = item.version.split('.').map(Number);
    const difference = next.findIndex((component: number, index: number) => component !== previous[index]);
    return difference >= 0 && next[difference] > previous[difference]! ? { ...current, version: item.version } : current;
  });
}
// Exact releases withdrawn by the catalog owner, delivered with a reviewed client update.
export const withdrawnReleases: readonly string[] = [];
export type ExtensionState = Descriptor & {
  enabled: boolean; installed: boolean; review: boolean;
  installedVersion?: string; blocked?: boolean;
};
export type ExtensionChange = { id: ExtensionId; action: 'install' | 'enable' | 'disable' | 'remove'; version: string };
export interface RepositoryStats {
  head: string;
  total: number;
  formats?: Array<{ tool: 'Blender' | 'Godot' | 'Unity' | 'glTF'; count: number }>;
  groups: Array<{ extension: string; count: number }>;
}
