import type { ExtensionId } from '../shared/extensions';
import type { PinnedSkill, SkillScope } from '../shared/skill-library';
import { pausedPlugins, pluginPaused, type PluginDuty, type TeamExtensionList, type TeamExtensionRequest, type TeamExtensionResult, type TeamExtensionScope } from '../shared/team-extensions';
import type { DeviceExtensions } from './extensions';
import type { SkillService } from './skill-service';
import type { StudioStore } from './store';
import { desktopTeamExtensions } from './team-extensions';
import type { TeamRemoteClient } from './team-remote-client';

const SAID = 'plugin-consents/said';
/** How long a start waits for the texts of new skills. After that it goes on without them and says so. */
const LOADING_MS = 20_000;
const parts = (version: string) => version.split('.').map(Number);
function atLeast(version: string, wanted: string): boolean {
  const left = parts(version), right = parts(wanted), at = left.findIndex((part, index) => part !== right[index]);
  return at < 0 || left[at]! > right[at]!;
}

/** What counts for everybody in a project, put into effect on this device. */
export class ProjectExtensions {
  constructor(private readonly store: Pick<StudioStore, 'db'>, private readonly remote: Pick<TeamRemoteClient, 'teamExtensions' | 'pluginConsents'>,
    private readonly skills: Pick<SkillService, 'follow'>, private readonly plugins: Pick<DeviceExtensions, 'catalog'>, private readonly patience = LOADING_MS) {}

  async handle(input: TeamExtensionRequest): Promise<TeamExtensionResult> {
    const result = await desktopTeamExtensions(this.remote, input);
    if ('error' in result) return result;
    // The change itself went through. Without this answer the next look asks again.
    const duty = await this.settle(input, result.list).catch(() => undefined);
    return { ...result, skills: this.skills.follow(scopeOf(input), sharedIn(result.list)).skills, ...(duty && { duty }) };
  }

  /** Reads the list once more, so that a start has what counts for everybody right now. */
  async beforeStart(scope: TeamExtensionScope): Promise<void> {
    const result = await desktopTeamExtensions(this.remote, { ...scope, operation: { action: 'read' } });
    // An older team server has no list. If it cannot be reached at all, the start itself says so.
    if ('error' in result) return;
    const { loaded } = this.skills.follow(scopeOf(scope), sharedIn(result.list));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([loaded, new Promise(resolve => { timer = setTimeout(resolve, this.patience); })]);
    clearTimeout(timer);
    if (pausedPlugins(await this.settle(scope, result.list)).length) throw new Error(pluginPaused);
  }

  private allows({ id, version }: { id: string; version: string }): boolean {
    return this.plugins.catalog().some(plugin => plugin.id === id as ExtensionId && plugin.enabled && atLeast(plugin.version, version));
  }

  /** Tells the team server what this device allows. A second device of the same person that has not decided yet takes nothing back. */
  private async settle(input: TeamExtensionScope, list: TeamExtensionList): Promise<PluginDuty | undefined> {
    if (!list.entries.some(({ item }) => item.kind === 'plugin' && item.required)) return undefined;
    const { workspaceId, projectId, expectedMemberId } = input, scope = { workspaceId, projectId, expectedMemberId };
    let consents = await this.remote.pluginConsents({ ...scope, operation: { action: 'consents' } });
    for (const plugin of consents && !consents.exempt ? consents.plugins : []) {
      const key = [workspaceId, projectId, expectedMemberId, plugin.id].join('/'), here = this.allows(plugin), said = this.said();
      if (here === plugin.given && here === said.includes(key) || !here && !said.includes(key)) continue;
      if (here !== plugin.given) consents = await this.remote.pluginConsents({ ...scope, operation: { action: 'consent', plugin: plugin.id, version: plugin.version, given: here } });
      this.remember([...said.filter(item => item !== key), ...(here ? [key] : [])]);
    }
    return consents ? { exempt: consents.exempt, plugins: consents.plugins.map(plugin => ({ ...plugin, here: this.allows(plugin) })) } : undefined;
  }

  private said(): string[] {
    const saved = this.store.db.prepare('SELECT value_json FROM settings WHERE key = ?').pluck().get(SAID) as string | undefined;
    try { const list: unknown = JSON.parse(saved ?? '[]'); return Array.isArray(list) ? list.filter(item => typeof item === 'string') : []; } catch { return []; }
  }
  private remember(keys: string[]): void {
    this.store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').run(SAID, JSON.stringify(keys.slice(-500)));
  }
}

const scopeOf = ({ workspaceId, projectId, expectedMemberId }: TeamExtensionScope): SkillScope => ({ projectId, team: { workspaceId, expectedMemberId } });
const sharedIn = (list: TeamExtensionList): PinnedSkill[] => list.entries.flatMap(({ item }) => {
  if (item.kind !== 'agent-skill') return [];
  const { kind: _, ...skill } = item;
  return [skill];
});
