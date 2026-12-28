import { approvedDescriptors, withdrawnReleases, type ExtensionChange, type ExtensionState, type ExtensionId,
  type RepositoryStats } from '../shared/extensions';
import type { RoleScope } from '../shared/custom-roles';
import { studioPlace } from './roblox-studio';
import type { StudioStore } from './store';
import { git } from './worktree-inspection';

const key = (id: ExtensionId) => 'local.extension.' + id;

/** Recheck before reading Studio and before keeping anything after an asynchronous step. */
export function studioImport(extensions: Pick<DeviceExtensions, 'studioGame'> | undefined, scope: RoleScope) {
  const game = extensions?.studioGame(scope);
  if (!game) throw new Error('Aktiviere Studio Models unter Erweiterungen und wähle für dieses Projekt ein Spiel in Roblox Studio.');
  return () => {
    if (extensions?.studioGame(scope)?.key !== game.key) throw new Error('Die Studio-Freigabe oder das Spiel hat sich geändert. Öffne das Projekt erneut.');
  };
}

/** Only audited local adapters can be activated. Changes need fresh permission. */
export class DeviceExtensions {
  constructor(private store: Pick<StudioStore, 'db' | 'project'>,
    private readonly withdrawn: () => readonly string[] = () => withdrawnReleases,
    private readonly releases: () => unknown = () => undefined) {}

  catalog(): ExtensionState[] {
    const query = this.store.db.prepare('SELECT value_json FROM settings WHERE key = ?'), withdrawn = this.withdrawn();
    return approvedDescriptors(this.releases()).map(descriptor => {
      const row = query.get(key(descriptor.id)) as { value_json: string } | undefined;
      let saved;
      try { saved = row && JSON.parse(row.value_json); } catch { /* Leave invalid grants disabled. */ }
      const review = !!row && JSON.stringify(saved?.grant) !== JSON.stringify(descriptor);
      const version = saved?.grant?.version;
      const installedVersion = typeof version === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version) ? version : undefined;
      const blocked = withdrawn.includes(descriptor.id + '@' + descriptor.version);
      return { ...descriptor, installed: !!row, review, installedVersion, blocked,
        enabled: !!row && !blocked && !review && saved?.enabled === true };
    });
  }

  enabled(id: ExtensionId) {
    return this.catalog().some(item => item.id === id && item.enabled);
  }

  /** Shared suggestions and an old game choice cannot enable an import on this device. */
  studioGame({ projectId, team }: RoleScope) {
    const game = studioPlace(this.store.db, projectId, !!team);
    return game && this.enabled('studio-models') ? game : null;
  }

  change(input: ExtensionChange) {
    const descriptor = approvedDescriptors(this.releases()).find(d => d.id === input?.id);
    if (!descriptor || input.version !== descriptor.version) throw Error('Unsupported extension version');
    const current = this.catalog().find(x => x.id === descriptor.id)!;
    const id = key(descriptor.id);
    if (input.action === 'remove') {
      this.store.db.prepare('DELETE FROM settings WHERE key = ?').run(id);
    } else {
      if (current.blocked) throw Error('This release has been withdrawn');
      if (input.action === 'install') {
        if (current.installed && !current.review) throw Error('Already installed');
      } else if (!['enable','disable'].includes(input.action) || !current.installed || current.review) {
        throw Error('Install this version first');
      }
      this.store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
        .run(id, JSON.stringify({ grant: descriptor, enabled: input.action !== 'disable' }));
    }
    return this.catalog();
  }

  async report(projectId: string): Promise<RepositoryStats> {
    if (!this.enabled('repository-report')) throw Error('Extension disabled');
    const root = this.store.project(projectId).path;
    const run = (...args: string[]) => git(root, args, Date.now() + 4000);
    if ((await run('rev-parse','--show-prefix')).trim()) throw Error('Select a repository root');
    const revision = async () => (await run('rev-parse','--verify','HEAD^{commit}')).trim();
    const head = await revision();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) throw Error('No commit');
    const names = await run('ls-tree','-r','--name-only','-z',head);
    const counts = new Map<string, number>();
    let total = 0;
    for (const name of names.split('\0')) {
      if (!name) continue;
      const extension = /[^/.](\.[a-z0-9]{1,12})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
      counts.set(extension, (counts.get(extension) ?? 0) + 1);
      total++;
    }
    if (await revision() !== head || !this.enabled('repository-report') || root !== this.store.project(projectId).path)
      throw Error('Project or grant changed');
    const groups = [...counts].map(([extension,count]) => ({ extension, count }))
      .sort((a,b) => b.count - a.count || a.extension.localeCompare(b.extension)).slice(0, 8);
    // Only count distinctive formats. Do not infer the game engine from generic source files.
    const formats: NonNullable<RepositoryStats['formats']> = [];
    for (const [tool, extensions] of [
      ['Blender',['.blend']], ['Godot',['.tscn','.tres','.gdshader']],
      ['Unity',['.unity','.prefab','.asmdef']], ['glTF',['.gltf','.glb']],
    ] as const) {
      const count = extensions.reduce((n, ext) => n + (counts.get(ext) ?? 0), 0);
      if (count) formats.push({tool,count});
    }
    return { head, total, groups, ...(formats.length ? {formats} : {}) };
  }
}
