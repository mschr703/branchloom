import { randomUUID } from 'node:crypto';
import { readSkillCatalog, mayShareSkill, pinned, RESTRICTED, samePinnedSkill, skillKey, skillLimits, validPinnedSkill, validRepository, validRevision, validSkillPath, type CatalogView,
  type PinnedSkill, type ProjectSkill, type SkillFile, type SkillPage, type SkillPreview, type SkillLibraryRequest, type SkillLibraryResponse, type SkillScope, type SkillSourceRequest } from '../shared/skill-library';
import { ownSkills, projectSkills, describedSkill, rememberSkillCatalog, savedSkillCatalog, savedSkillText, saveOwnSkills, saveSharedSkills, saveSkillText, sharedSkills } from './agent-skills';
import { loadCatalogFile, loadSkillFiles, SkillError, skillHead, SkillRepositories } from './skill-source';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

/** The public collection. New skills and packs appear there without a new version of the app. */
export const SKILL_CATALOG_URL = 'https://raw.githubusercontent.com/mschr703/branchloom-plugins/main/library.json';
/** After a failure somebody may ask again soon, a list that was read holds a while. */
const FRESH_MS = 10 * 60_000, AGAIN_MS = 5_000, DAY_MS = 24 * 60 * 60_000, TICKET_MS = 30 * 60_000, TICKETS = 60;

type Pending = { scope: string; skill: PinnedSkill; files: SkillFile[]; expires: number };
const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const scopeKey = (scope: SkillScope | null) => scope && JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId]) || '';

export class SkillService {
  /** A newer catalogue may invalidate local extension grants, even during the daily check. */
  onCatalogChanged?: () => void;
  private readonly repositories: SkillRepositories;
  private readonly pending = new Map<string, Pending>();
  private refreshing: Promise<boolean> | null = null;
  private failedAt = 0;
  private readonly loading = new Map<string, Promise<boolean>>();

  constructor(private readonly store: Pick<StudioStore, 'db' | 'project'>, private readonly remote: Pick<TeamRemoteClient, 'checkoutSession'>,
    private readonly openPage: (url: string) => Promise<void>, private readonly load: typeof fetch = fetch, private readonly catalogUrl = SKILL_CATALOG_URL, private readonly now: () => number = Date.now) {
    this.repositories = new SkillRepositories(load);
  }

  async handle(request: SkillLibraryRequest): Promise<SkillLibraryResponse> {
    try {
      switch (request?.action) {
        case 'catalog': return { catalog: await this.catalog(request.refresh === true) };
        case 'browse': return { listing: await this.repositories.browse(request.address) };
        case 'preview': return { preview: await this.preview(request.scope, request.source) };
        case 'own': await this.authorize(request.scope); return { skills: this.own(request.scope) };
        case 'install': await this.authorize(request.scope); return { skills: this.install(request.scope, request.tickets) };
        case 'remove': {
          await this.authorize(request.scope);
          saveOwnSkills(this.store.db, request.scope, ownSkills(this.store.db, request.scope).filter(skill => skillKey(skill) !== request.key));
          return { skills: this.own(request.scope) };
        }
        case 'open': await this.openPage(this.pageUrl(request.page)); return { opened: true };
        default: throw new SkillError('failed');
      }
    } catch (error) { return { error: error instanceof SkillError ? error.reason : 'failed' }; }
  }

  private pageUrl(page: SkillPage): string {
    if (page && 'program' in page) {
      const known = savedSkillCatalog(this.store.db).catalog.packs.some(pack => pack.programs.some(program => program.url === page.program));
      if (known) return page.program;
    } else if (page && validRepository(page.repository) && validSkillPath(page.path) && (page.revision === null ? page.path === '' : validRevision(page.revision)))
      return `https://github.com/${page.repository}${page.revision === null ? '' : `/tree/${page.revision}${page.path && '/' + page.path}`}`;
    throw new SkillError('address');
  }

  private async authorize(scope: SkillScope): Promise<void> {
    const team = scope?.team;
    try {
      if (typeof scope?.projectId !== 'string' || !scope.projectId || scope.projectId.length > 256) throw new Error();
      if (!team) { this.store.project(scope.projectId); return; }
      if (![scope.projectId, team.workspaceId, team.expectedMemberId].every(uuid)) throw new Error();
      if ((await this.remote.checkoutSession(team.workspaceId)).memberId !== team.expectedMemberId) throw new Error();
    } catch { throw new SkillError('denied'); }
  }

  /** Reads the public collection at most every ten minutes. Without a connection the last known one stays. */
  private async catalog(refresh: boolean): Promise<CatalogView> {
    const saved = savedSkillCatalog(this.store.db);
    if (refresh && this.now() - (saved.checkedAt ?? 0) > FRESH_MS && this.now() - this.failedAt > AGAIN_MS) await this.refresh();
    return { ...savedSkillCatalog(this.store.db), failed: this.failedAt > (savedSkillCatalog(this.store.db).checkedAt ?? 0) };
  }

  private refresh(): Promise<boolean> {
    return this.refreshing ??= loadCatalogFile(this.load, this.catalogUrl).catch(error => {
      // Nothing lies there. That is an answer as well: there is nothing new.
      if (error instanceof SkillError && error.reason === 'not-found') return null;
      throw error;
    }).then(value => {
      // A broken payload must not replace the last usable offline copy.
      if (value !== null && !readSkillCatalog(value)) { this.failedAt = this.now(); return false; }
      if (rememberSkillCatalog(this.store.db, value, this.now())) this.onCatalogChanged?.();
      return true;
    }, () => { this.failedAt = this.now(); return false; }).finally(() => { this.refreshing = null; });
  }

  /** Once a day, so that a withdrawn skill also stops on a device where nobody opens the library. */
  async daily(): Promise<void> {
    if (this.now() - Math.max(savedSkillCatalog(this.store.db).checkedAt ?? 0, this.failedAt) > DAY_MS) await this.refresh();
  }

  private own(scope: SkillScope): ProjectSkill[] {
    const { skills } = savedSkillCatalog(this.store.db).catalog.withdrawn;
    return ownSkills(this.store.db, scope).map(skill => describedSkill(this.store.db, skill, skills));
  }

  private async read(source: SkillSourceRequest, scope: SkillScope | null): Promise<{ skill: PinnedSkill; files: SkillFile[]; left: string[]; bytes: number }> {
    if (source?.from === 'repository') return this.repositories.skill(source.repository, source.revision, source.path);
    const found = source?.from === 'catalog' ? savedSkillCatalog(this.store.db).catalog.skills.find(skill => skill.id === source.id)
      : source?.from === 'project' && scope ? projectSkills(this.store.db, scope).find(skill => skillKey(skill) === source.key) : undefined;
    if (!found) throw new SkillError('not-found');
    const skill = pinned(found), saved = savedSkillText(this.store.db, skill.digest);
    if (saved) return { skill, files: saved, left: [], bytes: saved.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) };
    const loaded = await loadSkillFiles(this.load, skill, skill.files);
    // The author of the text or the way to it changed something. Nothing of it is shown as the reviewed version.
    if (loaded.digest !== skill.digest) throw new SkillError('changed');
    return { skill, files: loaded.files, left: [], bytes: loaded.bytes };
  }

  private async preview(scope: SkillScope | null, source: SkillSourceRequest): Promise<SkillPreview> {
    if (scope) await this.authorize(scope);
    if (source?.from === 'repository' && !(validRepository(source.repository) && validRevision(source.revision) && validSkillPath(source.path))) throw new SkillError('address');
    const { skill, files, left, bytes } = await this.read(source, scope);
    if (savedSkillCatalog(this.store.db).catalog.withdrawn.skills.includes(skill.digest)) throw new SkillError('withdrawn');
    if (skill.license === RESTRICTED) throw new SkillError('restricted');
    const head = skillHead(files.find(file => file.path === 'SKILL.md')!.text), ticket = randomUUID();
    const before = scope && projectSkills(this.store.db, scope).find(item => skillKey(item) === skillKey(skill) && item.digest !== skill.digest);
    const old = before && savedSkillText(this.store.db, before.digest);
    for (const [key, item] of this.pending) if (item.expires <= this.now()) this.pending.delete(key);
    this.pending.set(ticket, { scope: scopeKey(scope), skill, files, expires: this.now() + TICKET_MS });
    while (this.pending.size > TICKETS) this.pending.delete(this.pending.keys().next().value!);
    return { ticket, skill, name: head.name, description: head.description, files, left, bytes, ...(old && { changed: changes(old, files) }) };
  }

  private install(scope: SkillScope, tickets: string[]): ProjectSkill[] {
    if (!Array.isArray(tickets) || !tickets.length || tickets.length > skillLimits.perProject) throw new SkillError('failed');
    const chosen = tickets.map(ticket => this.pending.get(ticket));
    if (chosen.some(item => !item || item.expires <= this.now() || item.scope !== scopeKey(scope))) throw new SkillError('changed');
    this.store.db.transaction(() => {
      const revoked = savedSkillCatalog(this.store.db).catalog.withdrawn.skills;
      if (chosen.some(item => revoked.includes(item!.skill.digest))) throw new SkillError('withdrawn');
      const next = new Map(ownSkills(this.store.db, scope).map(skill => [skillKey(skill), skill]));
      for (const item of chosen) {
        saveSkillText(this.store.db, item!.skill.digest, item!.files);
        next.set(skillKey(item!.skill), item!.skill);
      }
      if (next.size > skillLimits.perProject) throw new SkillError('full');
      saveOwnSkills(this.store.db, scope, [...next.values()]);
    }).immediate();
    for (const ticket of tickets) this.pending.delete(ticket);
    return this.own(scope);
  }

  /** What the project uses counts on every device at once. Each one loads the text from its author and compares it. Says how far this device is right now. */
  follow(scope: SkillScope, skills: PinnedSkill[]): { skills: ProjectSkill[]; loaded: Promise<unknown> } {
    const list = skills.filter(skill => validPinnedSkill({ ...skill }) && mayShareSkill(skill)).slice(0, skillLimits.perProject);
    if (scope.team) saveSharedSkills(this.store.db, scope, list);
    const loaded = Promise.all(list.map(skill => this.ensure(skill))), { skills: withdrawn } = savedSkillCatalog(this.store.db).catalog.withdrawn;
    return { skills: list.map(skill => describedSkill(this.store.db, skill, withdrawn)), loaded };
  }

  /** Says whether the text is on this device. One that cannot be loaded or saved is only missing, it never holds up the others or a start. */
  private async ensure(skill: PinnedSkill): Promise<boolean> {
    try {
      const revoked = () => savedSkillCatalog(this.store.db).catalog.withdrawn.skills.includes(skill.digest);
      if (revoked()) return false;
      if (savedSkillText(this.store.db, skill.digest)) return true;
      const seen = [...this.pending.values()].find(item => samePinnedSkill(item.skill, skill));
      if (seen) { saveSkillText(this.store.db, skill.digest, seen.files); return true; }
      const work = this.loading.get(skill.digest) ?? loadSkillFiles(this.load, skill, skill.files).then(({ files, digest }) => {
        if (digest !== skill.digest || revoked()) return false;
        saveSkillText(this.store.db, digest, files);
        return true;
      }).finally(() => { this.loading.delete(skill.digest); });
      this.loading.set(skill.digest, work);
      return await work;
    } catch { return false; }
  }

  /** Loads what is still missing. That never stops the work, the next start has it. */
  async prepare(scope: SkillScope): Promise<void> {
    await Promise.all(sharedSkills(this.store.db, scope).map(skill => this.ensure(skill)));
  }
}

function changes(before: readonly SkillFile[], after: readonly SkillFile[]): NonNullable<SkillPreview['changed']> {
  const old = new Map(before.map(file => [file.path, file.text])), now = new Map(after.map(file => [file.path, file.text]));
  return [...new Set([...now.keys(), ...old.keys()])].filter(path => old.get(path) !== now.get(path))
    .map(path => ({ path, before: old.get(path) ?? null, after: now.get(path) ?? null }));
}
