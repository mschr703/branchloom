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
export type Descriptor = typeof descriptors[number];
export type ExtensionId = Descriptor['id'];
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
