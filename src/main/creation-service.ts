import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { canFollow, checkActions, COLLECTION_WRONG, creationFormats, currentVersion, nextEndings, seriesOf, VERSION_CHANGED, VERSION_SAME, VERSION_UNSUPPORTED, CREATION_DENIED as DENIED, FOLDER_CHANGED, isFolderChange, type FolderChange, CREATION_GONE, CREATION_NAME, CREATION_ROUNDS, CREATION_WORDS, creationLine, CREATIONS_AT_ONCE, CREATIONS_UNDERWAY, fileEnding, fitsNeed, madeKind, NEED_OTHER, needActions, type AddCreationFileCall, type BuiltNeed, type CardCreations, type CardCreationsCall, type CardNeed, type CheckChange, type Creation, type CreationCall,
  type CreationChange, type CreationFile, type CreationFileCall, type CreationFormat, type CreationOrder, type CreationRound, type CreationScope, type CreationsView, type FoundNeed, type MadeKind, type NeedChange, type SharedCreations, type Suggestion } from '../shared/creations';
import { modelParts } from '../shared/block-model';
import { modelGlb } from '../shared/block-model-glb';
import { modelRbxmx } from '../shared/block-model-roblox';
import { robloxPage, robloxSearch, soundInLink } from '../shared/roblox-sound';
import { ICON_SIDE, readIcon } from '../shared/icon-svg';
import { styleBrief } from '../shared/project-style';
import type { AgentPreset } from '../shared/types';
import type { AdvisoryUsage } from '../shared/usage';
import { canAdvise } from './advice-call';
import { conversationProfile, ONLY_CODEX } from './conversation-agent';
import { cardCheckOverrides, changeChecks, checkedKinds, projectChecks } from './creation-checks';
import { CreationDesk } from './creation-desk';
import { changeFolders, projectFolders } from './creation-folders';
import { hasCardModels } from './card-models';
import { changeNeeds, projectNeeds, type StoredNeed } from './card-needs';
import { fileName, startCreations, type StartMaterial } from './creation-files';
import { OwnFiles, readOwnFile, type OwnFile } from './creation-own-files';
import { COPY_MOVED, findPlace, ProjectCopies, type CopyPiece } from './creation-project-copy';
import { placeWish, projectFolder } from './creation-project-folder';
import { changeCreations, creationPictures, projectCreations } from './creations';
import { checkedRules, designGuide } from './design-guide';
import { studioImport, type DeviceExtensions } from './extensions';
import { askForIcons, NO_DRAWING_AGENT } from './icon-proposal';
import { clip } from './memory-passage';
import { askForModels, NO_BUILD_AGENT } from './model-proposal';
import { leavesFinalMessage } from './run-handoff';
import { askForPictures, type PictureExecutor } from './picture-proposal';
import { PROJECT_PAUSE_MESSAGE, projectPauseRequested } from './project-pause';
import { styleContext } from './project-style';
import { packProjectGlb } from './result-model-glb';
import { assertSafeModelContext } from './sensitive-content';
import { localProject } from './worktree-basis';
import type { StudioStore } from './store';
import { creationPeople } from './team-creations';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import { executePlanner, type PlannerExecutor } from './workflow-planner';

export interface CreationParts {
  store: StudioStore;
  extensions?: Pick<DeviceExtensions, 'studioGame'>;
  remote: Pick<TeamRemoteClient, 'teamStyle' | 'teamCreations'>;
  /** Refuses a project of this device that belongs to another account. */
  owner(projectId: string): Promise<unknown>;
  /** Turns a checked drawing into a picture with this many pixels on each side. */
  raster(svg: string, side: number): Promise<Buffer>;
  execute?: PlannerExecutor;
  paint?: PictureExecutor;
  /** Opens a page in the browser of the person. */
  browse?(url: string): Promise<void>;
  /** A card of this device may be free to start now. */
  changed?(projectId: string): void;
  /** A commit in a project folder that the person agreed to here. It is uploaded like an adoption. */
  committed?: (root: string, before: string, after: string) => void;
}
type Shared = { canPlace?: boolean } & Pick<CreationsView, 'projectId' | 'may' | 'paused' | 'unsupported' | 'collection' | 'past' | 'folders' | 'needs' | 'checks'> & { name: string; rules: string; style: string };
type Change = CreationChange | FolderChange | NeedChange | CheckChange;
type Underway = { key: string; stop: AbortController; order: CreationOrder };

function placeable(item: Pick<Creation, 'waits' | 'notYet' | 'version'>, collection: readonly Pick<Creation, 'version'>[]): boolean {
  const { version } = item;
  return !item.waits && item.notYet === undefined && (!version || !collection.some(other =>
    other.version?.seriesId === version.seriesId && other.version.number > version.number));
}

/** Whoever makes one kind need not be the best for another. */
const roles = { icon: 'create', picture: 'picture', model: 'build', map: 'build' } as const satisfies Record<MadeKind, string>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ENOUGH = 'Auf diesem Computer laufen schon vier Aufträge. Warte, bis einer fertig ist, oder brich einen ab.', OLDER = 'Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.', NO_SOUND = 'Das ist kein Link zu einem Sound bei Roblox. Öffne ihn dort und kopiere die Adresse.', ELSEWHERE = 'Die Datei liegt auf einem anderen Computer.';
const CLOSED = 'Branchloom wurde geschlossen, bevor der Agent fertig war.', UNSEEN = 'Zu dieser Fassung muss erst jemand „Passt“ sagen.', OTHER_KIND = 'Eine neue Fassung braucht dieselbe Art von Datei.';
/** So many of the newest icons show the agent what a new one has to go with, as long as they are short. */
const SET = 2, SET_LENGTH = 5_000;
const isNeed = (change: Change): change is NeedChange => (needActions as readonly string[]).includes(change.action);
const isCheck = (change: Change): change is CheckChange => (checkActions as readonly string[]).includes(change.action);
/** Older servers only know project rules. An answer for another card cannot override them. */
function checksForCard(shared: SharedCreations | null, cardId: string): CardCreations['cardChecks'] {
  if (!shared?.checks || !shared.cardChecks || shared.cardChecks.cardId !== cardId) return;
  return { project: shared.checks.kinds, overrides: shared.cardChecks.overrides, editable: shared.may && shared.cardChecks.editable };
}
const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), LOOK_SIZE = 4 * 1024 * 1024;
/** The window makes this picture of a model. Without a good one the agent still has the numbers. */
const isPng = (look: unknown): look is Uint8Array => look instanceof Uint8Array && look.length <= LOOK_SIZE && PNG.equals(look.subarray(0, PNG.length));
/** Longer than any drawing that `readIcon` takes. */
const SVG_SIZE = 256 * 1024;
const keyOf = ({ projectId, team }: CreationScope) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);

/** From a few words to an icon that the project keeps. Suggestions stay on this device until the person chooses one. */
export class CreationService {
  private readonly desk: CreationDesk;
  private readonly files: OwnFiles;
  private readonly copies: ProjectCopies;
  /** Orders on their way, by their ids. Whoever calls one off does not get its late answer. */
  private readonly underway = new Map<string, Underway>();
  private readonly failed = new Map<string, NonNullable<CreationsView['failed']>>();
  private readonly making = new Map<string, Promise<Buffer | null>>();
  /** What was there when the question went off. Looking after it needs no team server. */
  private readonly known = new Map<string, Shared>();
  /** What the window shows. Only what somebody could see there is decided without asking once more. */
  private readonly shown = new Map<string, Shared>();
  /** While something is on its way into the collection, another read does not see it yet. */
  private readonly coming = new Map<string, Set<string>>();
  /** Counts what came in here. A list that was asked for before that does not know it, so nothing is cleaned up by it. */
  private arrived = 0;
  /** The ids of what somebody tried to add. An answer can get lost, and the next try is about the same thing. */
  private readonly tried = new Map<string, string>();

  constructor(private readonly parts: CreationParts) {
    this.desk = new CreationDesk(parts.store); this.files = new OwnFiles(parts.store); this.copies = new ProjectCopies(parts.store, parts.committed);
    this.desk.sweep(); this.copies.tidy();
    for (const { scope, order } of this.desk.interrupted()) this.fail(keyOf(scope), order, CLOSED);
  }

  /** The app closes. Pictures nobody will pick up would only use up the plan. */
  dispose(): void { for (const { stop } of this.underway.values()) stop.abort(); this.underway.clear(); }

  private orders(key: string): CreationOrder[] { return [...this.underway.values()].flatMap(one => one.key === key ? [one.order] : []); }
  private fail(key: string, order: CreationOrder, failure: string): void { this.failed.set(key, [...this.failed.get(key) ?? [], { ...order, failure }].slice(-CREATION_ROUNDS)); }
  /** Nobody waits for it any more, or wants to hear again that nothing came of it. */
  private putAway(key: string, orderId: string): void {
    const one = this.underway.get(orderId);
    if (one?.key === key) { one.stop.abort(); this.underway.delete(orderId); this.desk.answered(orderId); }
    this.failed.set(key, (this.failed.get(key) ?? []).filter(({ id }) => id !== orderId));
  }

  private checked(scope: CreationScope): CreationScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  private keepOnly(scope: CreationScope, items: readonly { id: string }[]): void {
    const ids = [...items.map(({ id }) => id), ...this.coming.get(keyOf(scope)) ?? []];
    this.desk.keepOnly(scope, ids);
    this.files.keepOnly(scope, ids);
    this.copies.keepOnly(scope, ids);
  }
  private store(scope: CreationScope, id: string, own: OwnFile): void { this.files.keep(scope, id, own); this.arrived++; }
  /** What the team server says, and whether nothing came in here since it was asked. */
  private async listed(place: Parameters<CreationParts['remote']['teamCreations']>[0], request: Parameters<CreationParts['remote']['teamCreations']>[1]): Promise<SharedCreations & { current: boolean }> {
    const before = this.arrived, answer = await this.parts.remote.teamCreations(place, request), current = before === this.arrived;
    if (request.action !== 'creations') this.arrived++;
    return { ...answer, current };
  }
  private marked(scope: CreationScope, item: Creation): Creation { return item.file && this.files.path(scope, item.id, item.file) ? { ...item, here: true } : item; }

  private changeHere(projectId: string, change: Change): void {
    if (isFolderChange(change)) return changeFolders(this.parts.store, projectId, change);
    if (isNeed(change)) changeNeeds(this.parts.store, projectId, change); else if (isCheck(change)) changeChecks(this.parts.store, projectId, change); else changeCreations(this.parts.store, projectId, change);
    if (change.action !== 'setCardCheck') this.parts.changed?.(projectId);
  }
  /** The collection of a project on this device, with the names of the team it may belong to. */
  private here(scope: CreationScope): { collection: Creation[]; past: Creation[]; needs: CardNeed[] } {
    const { store } = this.parts, { projectId } = scope, current = projectCreations(store, projectId), items = [...current, ...projectCreations(store, projectId, true)];
    const pictures = new Map(creationPictures(store, projectId, items.map(({ id }) => id)).map(({ id, ...drawn }) => [id, drawn]));
    this.keepOnly(scope, items);
    const names = store.db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck(), who = (memberId: string | null) => { const by = memberId && names.get(memberId) as string | undefined; return by ? { by } : {}; };
    const material = items.map(({ memberId, ...item }, index) => this.marked(scope, { ...item, ...pictures.get(item.id), ...who(memberId), mine: index < current.length }));
    return { collection: material.slice(0, current.length), past: material.slice(current.length),
      needs: projectNeeds(store, projectId).map(({ memberId, ...need }: StoredNeed) => ({ ...need, ...who(memberId) })) };
  }

  private async shared(scope: CreationScope, change?: Change, placementId?: string): Promise<Shared> {
    const { store, owner } = this.parts, { projectId, team } = scope, drawing = this.orders(keyOf(scope)).length > 0;
    if (team) {
      try { return await this.fromTeam(scope, team, change, placementId); }
      catch (reason) {
        if (reason instanceof TeamRemoteAccessDeniedError) { this.leave(scope); throw new Error(DENIED); }
        throw reason;
      }
    }
    // While an agent draws, the window looks every second. Whose project it is was clear before that.
    if (change || !drawing) await owner(projectId);
    if (change) this.changeHere(projectId, change);
    const { approved, workspaceId } = designGuide(store, projectId), { collection, past, needs } = this.here(scope), checks = projectChecks(store, projectId, null, workspaceId ? creationPeople(store.db, workspaceId, projectId) : []);
    // A colleague may have hung one on a card while this window was closed.
    if (!drawing) void (async () => { for (const { id, svg, cards } of collection) if (cards.length && svg) await this.picture(scope, id, svg); })();
    return this.remember(scope, { projectId, may: true, paused: projectPauseRequested(store, projectId), name: store.project(projectId).name, style: styleContext(store, projectId),
      rules: approved?.workspaceId === workspaceId && approved ? checkedRules(approved).text : '', collection, past, folders: projectFolders(store, projectId), needs, checks });
  }

  private async fromTeam(scope: CreationScope, team: NonNullable<CreationScope['team']>, change?: Change, placementId?: string): Promise<Shared> {
    const { remote } = this.parts, { projectId } = scope, place = { projectId, ...team }, snapshot = await remote.teamStyle(place);
    const about = { projectId, paused: snapshot.paused, name: snapshot.projectName, rules: snapshot.approved?.text ?? '', style: snapshot.style?.card ? styleBrief(snapshot.style.card) : '' };
    if (!snapshot.creations) {
      if (change) throw new Error(OLDER);
      return this.remember(scope, { ...about, may: false, unsupported: true, collection: [], needs: [] });
    }
    // An older host would silently ignore an extra field on keepCreation if it changed after the read.
    const command = change?.action === 'keepCreation' && change.versionOf !== undefined
      ? { ...change, action: 'keepCreationVersion' as const, versionOf: change.versionOf }
      : change?.action === 'keepCreation' && change.folderId !== undefined
      ? { ...change, action: 'keepCreationInFolder' as const, folderId: change.folderId }
      : change ?? { action: 'creations' as const, pictures: placementId ? [placementId] : [], ...(placementId && { checkPlacement: true as const }) };
    const { may, canPlace, items, pictures, needs = [], folders, checks, past, current } = await this.listed(place, { ...place, ...command });
    if (placementId) {
      // The exact model and permission must come from the same answer. Never fill
      // a missing team model from the desk, or replace the displayed collection.
      const model = pictures.length === 1 && pictures[0]?.id === placementId ? pictures[0].model : undefined;
      if (!model || !may || !canPlace || about.paused) return { ...about, may: false, collection: [], needs: [] };
      return { ...about, may, canPlace, needs: [],
        collection: items.map(item => item.id === placementId && item.built ? { ...item, model } : item) };
    }
    if (command.action === 'keepCreationVersion') {
      const previous = [...items, ...past ?? []].find(item => item.id === command.versionOf)?.version;
      const next = items.find(item => item.id === command.creationId)?.version;
      if (!previous || !next || previous.seriesId !== next.seriesId || previous.number >= next.number) throw new Error(VERSION_CHANGED);
    }
    if (command.action === 'keepCreationInFolder' && !folders?.some(folder => folder.id === command.folderId && folder.creationIds.includes(command.creationId))) throw new Error(FOLDER_CHANGED);
    if (change?.action === 'keepCreation' && !('file' in change || 'roblox' in change)) this.desk.copy(scope, change.creationId, 'svg' in change ? change.svg : change.model);
    const material = await this.withPictures(scope, [...items, ...past ?? []], [], current);
    return this.remember(scope, { ...about, may, ...(canPlace === true && { canPlace }), collection: material.slice(0, items.length), ...(past && { past: material.slice(items.length) }), needs, ...(folders && { folders }), ...(checks && { checks }) });
  }

  /** Asks the team server only for pictures that are not here yet. A picture never changes. */
  private async withPictures(scope: CreationScope, items: readonly Creation[], retained: readonly Creation[], current: boolean): Promise<Creation[]> {
    const place = { projectId: scope.projectId, ...scope.team! }, { desk } = this;
    if (current) this.keepOnly(scope, [...items, ...retained]);
    const here = desk.copies(scope), missing = items.filter(({ id, kind, built }) => (kind === 'icon' || built) && !here.has(id)).map(({ id }) => id);
    try {
      for (let from = 0; from < missing.length; from += CREATIONS_AT_ONCE)
        for (const { id, svg, model } of (await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: missing.slice(from, from + CREATIONS_AT_ONCE) })).pictures) { desk.copy(scope, id, svg ?? model); here.set(id, svg ?? model); }
    } catch (reason) {
      if (reason instanceof TeamRemoteAccessDeniedError) { this.leave(scope); throw reason; }
      // When only a picture is unavailable, the names stay and the next look asks again.
    }
    return items.map(item => { const drawn = here.get(item.id); return this.marked(scope, { ...item, ...(drawn && (item.built ? { model: drawn } : { svg: drawn })) }); });
  }

  private remember(scope: CreationScope, shared: Shared): Shared { this.known.set(keyOf(scope), shared); return shared; }
  private leave(scope: CreationScope): void { const key = keyOf(scope); this.known.delete(key); this.shown.delete(key); }

  private sounds(scope: CreationScope) {
    return this.parts.extensions?.studioGame(scope) ? { robloxSounds: true as const } : {};
  }

  private view(scope: CreationScope, current: Shared): CreationsView {
    const key = keyOf(scope), { name: _, rules: __, style: ___, ...shared } = current, asking = this.orders(key), failed = this.failed.get(key), copies = this.copies.list(scope, projectFolder(this.parts.store, scope).root ?? null);
    this.shown.set(key, current);
    return { ...shared, ...this.sounds(scope), ...(copies.length && { copies }), rounds: this.desk.rounds(scope), ...(asking.length && { asking }), ...(failed?.length && { failed }) };
  }

  /** Without a word from the team server. A file of their own is the business of the person alone, so there is always a way to it. */
  private alone({ projectId, team }: CreationScope): CreationsView {
    const scope = { projectId, team }, copies = this.copies.list(scope, projectFolder(this.parts.store, scope).root ?? null);
    return { projectId, may: false, paused: false, collection: [], needs: [], rounds: [], ...(copies.length && { copies }), alone: true };
  }

  /** A suggestion on this device, or something the project keeps. */
  private drawing(scope: CreationScope, shared: Shared, id: string): Suggestion & { wish: string } {
    const drawn = this.drawn(scope, id), kept = drawn ? undefined : shared.collection.find(item => item.id === id);
    if (drawn) return drawn;
    if (kept?.svg) return { id, name: kept.name, svg: kept.svg, wish: kept.name };
    if (kept?.model) return { id, name: kept.name, model: kept.model, wish: kept.name, ...(kept.kind === 'map' && { map: true as const }) };
    if (kept?.kind !== 'picture' || !kept.file) throw new Error(CREATION_GONE);
    return { id, name: kept.name, file: kept.file, wish: kept.name };
  }
  private drawn(scope: CreationScope, id: string): Suggestion & { wish: string } | undefined {
    for (const { wish, icons } of this.desk.rounds(scope)) { const icon = icons.find(item => item.id === id); if (icon) return { ...icon, wish }; }
  }
  /** What somebody gave back before this suggestion was made, also when it took several rounds. */
  private roundOf(scope: CreationScope, id: string | undefined) { return id && this.desk.rounds(scope).find(({ icons }) => icons.some(item => item.id === id)) || undefined; }
  /** What a suggestion takes the place of that somebody asked for as a change of `from`: that version, or what became of it since. Without one it stands for itself. */
  private before(shared: Shared, shown: Shared | undefined, from: string | undefined): Creation | undefined {
    if (!from) return;
    if (!shared.past) throw new Error(VERSION_UNSUPPORTED);
    const latest = currentVersion(from, shared), known = shown && currentVersion(from, shown);
    // Nobody takes the place of something that they have not seen yet.
    if (latest && latest.id !== (known?.id ?? from)) throw new Error(VERSION_CHANGED);
    return latest && canFollow(latest) ? latest : undefined;
  }
  /** Where the file of a suggested or kept picture, sound or model lies on this device. */
  private lies(scope: CreationScope, id: string, file: CreationFile): string {
    const path = this.desk.draft(id, file) ?? this.files.path(scope, id, file);
    if (!path) throw new Error(ELSEWHERE);
    return path;
  }

  async handle(call: CreationCall): Promise<CreationsView> {
    const scope = this.checked(call), key = keyOf(scope);
    if (call.action === 'listCopies') return this.alone(scope);
    // Also while the team server is away. It has nothing to do with this.
    if (call.action === 'cancel') this.putAway(key, String(call.orderId));
    const check = call.action === 'searchSounds' || call.action === 'addSound' ? studioImport(this.parts.extensions, scope) : undefined;
    // A file of their own is the business of the person alone. It comes back without the team, and also for somebody who may not change anything there any more.
    const own = call.action === 'undoCopy' || call.action === 'forgetCopy', shown = this.shown.get(key);
    const { stays }: { stays?: true } = call.action === 'undoCopy' ? await this.copies.undo(scope, this.folder(scope), call.path, { git: !scope.team }) : {};
    if (call.action === 'forgetCopy') this.copies.forget(scope, call.path);
    const shared = await this.shared(scope).catch((reason: unknown) => {
      if (!own) throw reason;
      return this.known.get(key);
    });
    if (!shared) return this.alone(scope);
    check?.();
    switch (call.action) {
      case 'read': case 'cancel': return this.view(scope, shared);
      case 'draw': this.draw(scope, shared, call); return this.view(scope, shared);
      case 'forget': this.desk.forget(scope, String(call.roundId)); return this.view(scope, shared);
      case 'keep': {
        const drawing = this.drawing(scope, shared, String(call.creationId)), { id, svg, model, file } = drawing, round = this.roundOf(scope, id), from = round?.versionOf ?? round?.instead;
        const picture = async () => ({ kind: 'picture' as const, file: file!, bytes: await readFile(this.lies(scope, id, file!)) }), kept = shared.collection.some(item => item.id === id);
        if (!from && call.folderId !== undefined && kept && !shared.folders?.some(folder => folder.id === call.folderId && folder.creationIds.includes(id))) throw new Error(FOLDER_CHANGED);
        // Pressed twice, or only the answer to the first time got lost.
        if (kept || shared.past?.some(item => item.id === id)) {
          if (!file || this.files.path(scope, id, file)) return this.view(scope, shared);
          this.store(scope, id, await picture());
          return this.view(scope, await this.shared(scope));
        }
        const before = this.before(shared, shown, from), destination = before ? { versionOf: before.id, ...(before.notYet !== undefined && { instead: before.id }) } : { folderId: call.folderId };
        // A name that somebody gave it stays. Only a word of the agent makes room for a new one.
        const name = before && before.name !== this.drawn(scope, before.id)?.name ? before.name : drawing.name, change = { action: 'keepCreation' as const, creationId: id, name, ...destination };
        if (svg !== undefined) return this.view(scope, await this.change(scope, shared, { ...change, kind: 'icon', svg }));
        if (model !== undefined) return this.view(scope, await this.change(scope, shared, { ...change, kind: drawing.map ? 'map' : 'model', model }));
        await this.take(scope, shared, id, name, await picture(), destination);
        return this.view(scope, await this.shared(scope));
      }
      case 'searchSounds': await this.parts.browse?.(robloxSearch(this.said(call.words))); return this.view(scope, shared);
      case 'openSound': {
        const sound = shared.collection.find(({ id }) => id === call.creationId)?.roblox;
        if (!sound) throw new Error(CREATION_GONE);
        await this.parts.browse?.(robloxPage(sound));
        return this.view(scope, shared);
      }
      case 'addSound': return this.view(scope, await this.addSound(scope, shared, call));
      case 'addCreationFolder': return this.view(scope, await this.change(scope, shared, { action: call.action, folderId: call.folderId, parentId: call.parentId, name: call.name }));
      case 'renameCreationFolder': return this.view(scope, await this.change(scope, shared, { action: call.action, folderId: call.folderId, previous: call.previous, name: call.name }));
      case 'removeCreationFolder': return this.view(scope, await this.change(scope, shared, { action: call.action, folderId: call.folderId, previous: call.previous }));
      case 'moveCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, from: call.from, folderId: call.folderId, expectedRevision: call.expectedRevision }));
      case 'renameCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, name: call.name }));
      case 'removeCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId }));
      case 'hangCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, cardId: call.cardId, on: call.on, ...(call.needId !== undefined && { needId: call.needId }) }));
      case 'setChecks': return this.view(scope, await this.change(scope, shared, { action: call.action, kinds: call.kinds, people: call.people }));
      case 'passCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId }));
      case 'returnCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, ...(call.say !== undefined && { say: call.say }) }));
      case 'planCopy': {
        const asked = await this.ready(scope, shared, String(call.creationId), call.format), { root, item } = asked, items = [...shared.collection, ...shared.past ?? []];
        const others = call.anyFormat === true ? creationFormats(item).filter(format => format !== call.format) : [];
        const found = call.path === undefined ? await findPlace(root, { ...placeWish(item, asked.piece.ending, { items, needs: shared.needs, copies: this.copies.list(scope, root), known: this.copies.known(scope, root, asked.piece) }), others }) : undefined;
        const other = found && others.find(format => format === fileEnding(found.path)), { piece } = other ? await this.ready(scope, shared, item.id, other) : asked;
        const plan = await this.copies.plan(scope, root, piece, found?.path ?? call.path!, { git: !scope.team });
        return { ...this.view(scope, shared), plan: { ...plan, ...(found && { from: found.from }), ...(found?.cardId && { cardId: found.cardId }) }, ...(found && { places: found.places }) };
      }
      case 'putCopy': {
        if (call.confirmed !== true) throw new Error(COLLECTION_WRONG);
        const { root, piece } = await this.ready(scope, shared, String(call.creationId), call.format);
        const plan = await this.copies.put(scope, root, piece, { path: call.path, token: call.token, ...(call.replace === true && { replace: true }), ...(call.commit === true && { commit: true }) }, { git: !scope.team });
        return { ...this.view(scope, shared), plan };
      }
      case 'takeCopy': return this.view(scope, await this.takeCopy(scope, shared, call.path));
      case 'undoCopy': case 'forgetCopy': return { ...this.view(scope, shared), ...(stays && { stays }) };
      default: throw new Error(COLLECTION_WRONG);
    }
  }

  private async change(scope: CreationScope, { unsupported, may, folders }: Pick<Shared, 'unsupported' | 'may' | 'folders'>, change: Change): Promise<Shared> {
    if (unsupported) throw new Error(OLDER);
    if (!may) throw new Error(DENIED);
    if (folders === undefined && (isFolderChange(change) || change.action === 'keepCreation' && change.folderId !== undefined)) throw new Error(FOLDER_CHANGED);
    const next = await this.shared(scope, change), hung = change.action === 'hangCreation' && change.on && next.collection.find(({ id }) => id === change.creationId);
    if (hung && hung.svg) await this.picture(scope, hung.id, hung.svg);
    return next;
  }

  private folder(scope: CreationScope): string {
    const folder = projectFolder(this.parts.store, scope);
    if (folder.root === undefined) throw new Error(folder.why);
    return folder.root;
  }
  /** The project folder of this device, for somebody who may put something there right now. */
  private target(scope: CreationScope, { unsupported, may, paused }: Shared): string {
    if (unsupported) throw new Error(OLDER);
    if (!may) throw new Error(DENIED);
    if (paused) throw new Error(PROJECT_PAUSE_MESSAGE);
    return this.folder(scope);
  }
  /** One version as a file, once nothing speaks against having it in the project. */
  private async ready(scope: CreationScope, shared: Shared, id: string, format: CreationFormat): Promise<{ root: string; item: Creation; piece: CopyPiece }> {
    const root = this.target(scope, shared), item = [...shared.collection, ...shared.past ?? []].find(item => item.id === id);
    if (!item || !creationFormats(item).includes(format)) throw new Error(item?.file && !item.here ? ELSEWHERE : CREATION_GONE);
    // Whether an earlier version was ever passed is not kept anywhere.
    if (item.waits || !shared.collection.includes(item) && shared.checks?.kinds.includes(item.kind) && !shared.checks.may) throw new Error(UNSEEN);
    const { name, bytes } = await this.written(scope, shared, id, format), series = seriesOf(item, [...shared.collection, ...shared.past ?? []]).map(({ id }) => id);
    return { root, item, piece: { creationId: id, series, ...(item.version && { number: item.version.number }), format, ending: fileEnding(name), name: item.name, bytes } };
  }
  /** Somebody went on with the file in the project. It becomes the next version and stays where it is. */
  private async takeCopy(scope: CreationScope, shared: Shared, path: string): Promise<Shared> {
    const root = this.target(scope, shared), { creationId, file, sha256 } = await this.copies.changed(scope, root, path);
    const from = [...shared.collection, ...shared.past ?? []].find(({ id }) => id === creationId), [latest] = from ? seriesOf(from, shared.collection) : [];
    if (!latest) throw new Error(CREATION_GONE);
    // Somebody may have brought in the same file another way. Then only the note is behind.
    const there = latest.kind === 'icon' ? fileEnding(file) === 'svg' && latest.svg === await readDrawing(file) : latest.file?.sha256 === sha256;
    const next = there ? latest.id : await this.follow(scope, shared, latest, file, sha256), current = there ? shared : await this.shared(scope), number = current.collection.find(({ id }) => id === next)?.version?.number;
    await this.copies.note(scope, root, path, { creationId: next, ...(number && { number }), format: latest.kind === 'icon' ? 'svg' : 'file', sha256 });
    return current;
  }

  /** An agent rarely can turn a drawing into a picture itself, so it is there before one starts. Without it the drawing goes alone. */
  private async picture(scope: CreationScope, id: string, svg: string): Promise<Buffer | null> {
    this.desk.copy(scope, id, svg);
    const here = this.desk.picture(scope, id), key = `${keyOf(scope)} ${id}`;
    if (here) return here;
    const making = this.making.get(key) ?? this.parts.raster(svg, ICON_SIDE).then(png => { this.desk.savePicture(scope, id, png); return png; }).catch(() => null).finally(() => { this.making.delete(key); });
    this.making.set(key, making);
    return making;
  }

  private said(words: unknown): string {
    const said = (() => { try { return creationLine(words, CREATION_WORDS); } catch { throw new Error('Schreib zuerst, was du brauchst.'); } })();
    assertSafeModelContext([{ field: 'Wunsch', text: said }]);
    return said;
  }

  private draw(scope: CreationScope, shared: Shared, { kind: wanted = 'icon', words, basis, finer: better, look, again, needId, language }: { kind?: MadeKind; words: string; basis?: string; finer?: true; look?: Uint8Array; again?: string; needId?: string; language: string }): void {
    const { store, paint } = this.parts, key = keyOf(scope), all = [...shared.collection, ...shared.past ?? []];
    if (this.underway.size >= CREATIONS_UNDERWAY) throw new Error(ENOUGH);
    const said = this.said(words);
    if (shared.paused) throw new Error(PROJECT_PAUSE_MESSAGE);
    const from = basis === undefined ? undefined : this.drawing(scope, shared, String(basis)), kind = from ? madeKind(from) : Object.hasOwn(roles, wanted) ? wanted : 'icon';
    const building = kind === 'model' || kind === 'map', finer = better && building && Boolean(from), path = from?.file && this.lies(scope, from.id, from.file);
    const { settings } = conversationProfile(store, { role: roles[kind], projectId: scope.projectId, team: scope.team }), agent = settings.agentId ? store.agent(settings.agentId) : null;
    if (kind === 'picture' && (!agent?.enabled || agent.kind !== 'codex')) throw new Error(ONLY_CODEX);
    if (!agent || !canAdvise(agent)) throw new Error(building ? NO_BUILD_AGENT : NO_DRAWING_AGENT);
    // Whose place the new one takes is only clear once somebody hands it in.
    const source = all.find(item => item.id === from?.id), origin = this.roundOf(scope, from?.id), round = source ? undefined : origin;
    const versionOf = source ? shared.past && source.id : round?.versionOf, instead = source?.mine && source.notYet !== undefined ? source.id : round?.instead;
    const wish = from?.wish ?? said, change = from && said, usage: AdvisoryUsage = { name: agent.name, kind: agent.kind, role: 'design' }, stop = new AbortController(), bytes = new Map<string, Buffer>();
    // Whoever calls it off does not want the rest either, and no second try.
    const execute: PlannerExecutor = async invocation => { stop.signal.throwIfAborted(); await (this.parts.execute ?? executePlanner)({ ...invocation, signal: stop.signal }); };
    const set = shared.collection.flatMap(({ id, svg }) => svg && svg.length <= SET_LENGTH && id !== from?.id ? [svg] : []).slice(-SET);
    const pictures = async (): Promise<Suggestion[]> => (await askForPictures({ project: shared, wish, ...(path && { basis: { file: from!.file!.file, bytes: await readFile(path), change: said } }), agent, settings, language, signal: stop.signal }, paint))
      .map(({ name, own }) => { const id = randomUUID(); bytes.set(id, own.bytes); return { id, name, file: { ...own.file, file: `${fileName(name, 'picture')}.${fileEnding(own.file.file)}` } }; });
    const icons = async (): Promise<Suggestion[]> => {
      // Without its picture the agent still has the drawing itself.
      const picture = from?.svg && await this.parts.raster(from.svg, ICON_SIDE).catch(() => undefined);
      return askForIcons({ project: shared, wish, ...(from?.svg && { basis: { svg: from.svg, change: said, ...(picture && { picture }) } }), set, agent, settings, language }, execute);
    };
    const models = () => askForModels({ project: shared, wish, map: kind === 'map', ...(from?.model && { basis: { model: from.model, change: said, ...(finer && { finer }), ...(isPng(look) && { picture: Buffer.from(look) }) } }), agent, settings, language }, execute);
    // Only runs of the same sort say how long this one may take.
    const sort = JSON.stringify([kind, finer ? 'finer' : from ? 'change' : 'new', agent.kind, settings.model, settings.effort]), usual = this.desk.usual(sort), id = randomUUID(), since = new Date(), of = origin && (origin.of ?? origin.id), need = shared.needs.find(need => need.id === needId)?.id ?? origin?.needId;
    const order: CreationOrder = { id, kind, wish, ...(from && { change: said, basis: from.id }), ...(finer && { finer }), ...(of && { of }), ...(need && { needId: need }), since: since.toISOString(), ...(usual && { usual }) };
    if (again !== undefined) this.putAway(key, String(again));
    this.desk.ask(scope, order);
    this.underway.set(id, { key, stop, order });
    const waited = () => this.underway.has(id);
    void { icon: icons, picture: pictures, model: models, map: models }[kind]().then(made => {
      if (!waited()) return;
      const at = new Date();
      this.desk.add(scope, { id, ...(of && { of }), ...(need && { needId: need }), ...(origin?.cardId && { cardId: origin.cardId }), since: order.since, at: at.toISOString(), wish, ...(change && { change }), ...(instead && { instead }), ...(versionOf && { versionOf }), icons: made, usage }, bytes);
      this.desk.took(sort, (at.getTime() - since.getTime()) / 1_000);
    }).catch(reason => { if (waited()) this.fail(key, order, reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (waited()) { this.underway.delete(id); this.desk.answered(id); } });
  }

  /** What agents built on a card. A version that hangs there says more. */
  private builtOn(scope: CreationScope, cardId: string, collection: readonly Creation[]): Pick<CardCreations, 'built'> {
    const works = new Map<string, CreationRound[]>(), hangs = new Set(collection.flatMap(({ id, cards }) => cards.includes(cardId) ? [id] : []));
    for (const round of this.desk.rounds(scope)) { const work = round.of ?? round.id; works.set(work, [...works.get(work) ?? [], round]); }
    const built = [...works.values()].flatMap(rounds => rounds.some(round => round.cardId === cardId) && !rounds.some(({ icons }) => icons.some(({ id }) => hangs.has(id))) ? rounds.at(-1)!.icons.slice(0, 1) : []);
    return built.length ? { built } : {};
  }

  /** What the agent of one card gets, and what is still missing there. */
  async card(call: CardCreationsCall): Promise<CardCreations> {
    const scope = this.checked(call), { cardId, change: asked } = call, { owner } = this.parts, { projectId, team } = scope, needId = asked?.action === 'addNeed' ? randomUUID() : undefined;
    const change = !asked ? undefined : asked.action === 'setCardCheck' ? { action: asked.action, cardId, kind: asked.kind, on: asked.on }
      : asked.action === 'addNeed' ? { action: asked.action, needId: needId!, cardId, kind: asked.kind, name: asked.name, wait: asked.wait }
      : asked.action === 'hangCreation' ? { action: asked.action, creationId: asked.creationId, cardId, on: asked.on, ...(asked.needId !== undefined && { needId: asked.needId }) }
        : asked.action === 'passCreation' ? { action: asked.action, creationId: asked.creationId }
        : asked.action === 'changeNeed' ? { action: asked.action, needId: asked.needId, wait: asked.wait } : { action: 'removeNeed' as const, needId: asked.needId };
    const only = (collection: readonly Creation[], needs: readonly CardNeed[]) => ({ ...this.sounds(scope), ...this.builtOn(scope, cardId, collection), items: collection.flatMap(({ cards, mine: _, ...item }) => cards.includes(cardId) ? [item] : []), needs: needs.filter(need => need.cardId === cardId), ...(needId && { needId }) });
    if (!team) {
      await owner(projectId);
      if (change) this.changeHere(projectId, change);
      const { store } = this.parts, { collection, needs } = this.here(scope);
      return { may: true, passes: true, cardChecks: { project: checkedKinds(store, projectId), overrides: cardCheckOverrides(store, projectId, cardId), editable: true }, ...only(collection, needs) };
    }
    const place = { projectId, ...team }, shared = await this.listed(place, { ...place, checksFor: cardId, ...(change ?? { action: 'creations', pictures: [] }) });
    const { may, items, needs, checks } = shared, cardChecks = checksForCard(shared, cardId);
    if (change?.action === 'setCardCheck' && (!cardChecks?.editable || (cardChecks.overrides[change.kind] ?? null) !== change.on))
      throw new Error('Der Teamserver hat die Einstellung für diese Karte nicht bestätigt.');
    return { may, ...(checks?.may && { passes: true as const }), ...(cardChecks && { cardChecks }), ...(!needs && { unsupported: true as const }), ...only(await this.withPictures(scope, items, shared.past ?? [], shared.current), needs ?? []) };
  }

  /** What the agent of a team card gets on this device, and the names of what it has to wait for. */
  async forStart(input: CreationScope & { cardId: string }, kind: AgentPreset['kind'], { look = false, asks = true }: { look?: boolean; asks?: boolean } = {}): Promise<StartMaterial & { waits: string[] }> {
    const scope = this.checked(input), place = { projectId: scope.projectId, ...scope.team! }, { cardId } = input;
    const list = () => this.listed(place, { ...place, action: 'creations', pictures: [], checksFor: cardId });
    // An older team server has no collection, so nothing can hang on the card. An app that is too old for the one there starts without it as well.
    const shared = await list().catch(async (reason: Error) => {
      if (reason.message === COLLECTION_WRONG) return null;
      // Any other failure may be over in a moment. As long as nobody knows what hangs there, no agent starts that may have to wait for it.
      return (await this.parts.remote.teamStyle(place)).creations ? list() : null;
    });
    const hung = shared ? (await this.withPictures(scope, shared.items, shared.past ?? [], shared.current)).filter(({ cards }) => cards.includes(cardId)) : [], items = [], needs = (shared?.needs ?? []).filter(need => need.cardId === cardId);
    for (const { id, kind: sort, name, svg, file, roblox, model, waits } of hung) items.push({ id, kind: sort, name, ...(waits && { waits }), ...(roblox ? { roblox } : model ? { model } : file ? { file, path: this.files.path(scope, id, file) } : svg && { svg, png: await this.picture(scope, id, svg) }) });
    const unseen = new Set(hung.flatMap(({ id, waits }) => waits ? [id] : [])), report = asks && shared?.needs && leavesFinalMessage(kind, 'one-shot') ? 'message' as const : null;
    return { ...startCreations(this.parts.store, cardId, { items, needs, checks: shared?.checks?.kinds, overrides: checksForCard(shared, cardId)?.overrides, spatial: hasCardModels(this.parts.store, scope, [...shared?.items ?? [], ...shared?.needs ?? []].map(({ kind }) => kind)), used: Boolean(report && (shared!.items.length || shared!.needs!.length)) }, kind, { look, report }), waits: needs.filter(({ wait, creationId }) => wait && (!creationId || unseen.has(creationId))).map(({ name }) => name) };
  }

  /** After a run on a team card. What it says about missing things is no reason for the run to fail. */
  async ran(input: CreationScope & { cardId: string }, { found, built }: { found: FoundNeed[]; built: BuiltNeed[] }): Promise<void> {
    if (!found.length && !built.length) return;
    try { const { projectId, team } = this.checked(input), place = { projectId, ...team! }; await this.parts.remote.teamCreations(place, { ...place, action: 'reportNeeds', cardId: input.cardId, found, built }); } catch { /* The card still says what was missing before. */ }
  }

  async studioModel(call: import('../shared/creations').CreationStudioCall, forPlacement = false) {
    const scope = this.checked(call);
    const current = await this.shared(scope, undefined, forPlacement ? call.creationId : undefined);
    if (forPlacement && (!current.may || current.paused || current.unsupported || scope.team && !current.canPlace ||
      projectPauseRequested(this.parts.store, scope.projectId))) return null;
    const item = (forPlacement ? current.collection : [...current.collection, ...current.past ?? []]).find(item => item.id === call.creationId);
    if (!item?.model || item.model !== call.expectedModel) return null;
    if (forPlacement && !placeable(item, current.collection)) return null;
    return { name: item.name, model: item.model, ...(forPlacement && scope.team && {
      revision: JSON.stringify([item.kind, item.version?.seriesId, item.version?.number, item.locationRevision]),
    }) };
  }

  /** Studio may have waited for its window after the last async lookup. Check the
   * personal copy's authority and current collection without yielding again. */
  localPlacementCurrent(call: import('../shared/creations').CreationStudioCall, name: string): boolean {
    const { store } = this.parts, { projectId, creationId, expectedModel } = call;
    if (call.team || !localProject(store, projectId) || projectPauseRequested(store, projectId)) return false;
    const collection = projectCreations(store, projectId), item = collection.find(entry => entry.id === creationId);
    return !!item && item.name === name && placeable(item, collection) &&
      creationPictures(store, projectId, [creationId])[0]?.model === expectedModel;
  }

  async file(call: CreationFileCall): Promise<{ name: string; bytes: Buffer }> {
    const scope = this.checked(call);
    if ('original' in call) {
      if (!scope.team) await this.parts.owner(scope.projectId);
      return this.copies.original(scope, call.original);
    }
    return this.written(scope, await this.shared(scope), String(call.creationId), call.format);
  }
  private async written(scope: CreationScope, current: Shared, id: string, format: CreationFormat): Promise<{ name: string; bytes: Buffer }> {
    const shared = { ...current, collection: [...current.collection, ...current.past ?? []] };
    if (format === 'file') {
      const kept = shared.collection.find(item => item.id === id), found = kept ?? this.drawn(scope, id);
      if (!found?.file) throw new Error(CREATION_GONE);
      return { name: `${fileName(found.name, kept?.kind ?? 'picture')}.${fileEnding(found.file.file)}`, bytes: await readFile(this.lies(scope, id, found.file)) };
    }
    const { svg, model, name: first } = this.drawing(scope, shared, id), name = shared.collection.find(item => item.id === id)?.name ?? first;
    if (model !== undefined) return { name: `${fileName(name, 'model')}.${format === 'rbxmx' ? 'rbxmx' : 'glb'}`, bytes: Buffer.from(format === 'rbxmx' ? modelRbxmx(name, modelParts(model)) : modelGlb(name, modelParts(model))) };
    if (svg === undefined) throw new Error(CREATION_GONE);
    return format === 'svg' ? { name: `${fileName(name)}.svg`, bytes: Buffer.from(svg) } : { name: `${fileName(name)}.png`, bytes: await this.parts.raster(svg, ICON_SIDE) };
  }

  /** A picture or a model to look at, or a sound to listen to. Nothing for what cannot be shown and for what lies on another device. */
  async content(call: CreationScope & { creationId: string }): Promise<{ type: string; bytes: Uint8Array } | null> {
    const scope = this.checked(call), checked = scope.team && await this.shared(scope);
    const drawn = this.drawn(scope, call.creationId)?.file, draft = drawn && this.desk.draft(call.creationId, drawn);
    if (draft) return { type: types[fileEnding(draft)]!, bytes: await readFile(draft) };
    const cached = checked ?? this.known.get(keyOf(scope));
    const item = cached?.collection.find(({ id }) => id === call.creationId) ?? cached?.past?.find(({ id }) => id === call.creationId) ?? (!checked ? (await this.shared(scope)).collection.find(({ id }) => id === call.creationId) : undefined);
    const path = item?.file && this.files.path(scope, item.id, item.file), type = item?.file && types[fileEnding(item.file.file)];
    // A model takes the same checks as one in the results before a window may load it.
    if (path && fileEnding(path) === 'glb') return packProjectGlb(await readFile(path), true, async () => { throw new Error(ELSEWHERE); }).then(bytes => ({ type: 'model/gltf-binary', bytes }), () => null);
    return path && type ? { type, bytes: await readFile(path) } : null;
  }

  /** The same sound is there only once, however often it is wanted. */
  private async addSound(scope: CreationScope, shared: Shared, { link, name, cardId, needId, folderId }: Extract<CreationCall, { action: 'addSound' }>): Promise<Shared> {
    const sound = soundInLink(String(link));
    if (!sound) throw new Error(NO_SOUND);
    const kept = shared.collection.find(({ roblox }) => roblox === sound.id), creationId = kept?.id ?? randomUUID();
    if (!kept) shared = await this.change(scope, shared, { action: 'keepCreation', creationId, folderId, kind: 'sound', name: clip(name?.trim() || sound.name || `Sound ${sound.id}`, CREATION_NAME), roblox: sound.id });
    if (cardId === undefined) return shared;
    try { return await this.change(scope, shared, { action: 'hangCreation', creationId, cardId, on: true, ...(needId !== undefined && { needId }) }); } catch (reason) {
      if (!kept) await this.change(scope, shared, { action: 'removeCreation', creationId }).catch(() => {});
      throw reason;
    }
  }

  /** The project learns what it is, the file itself stays on this device. It lies here first, so that it is there even when only the answer gets lost. Without a yes the next look removes it. */
  private async take(scope: CreationScope, shared: Shared, creationId: string, name: string, own: OwnFile, destination: { instead?: string; folderId?: string; versionOf?: string }): Promise<void> {
    if (shared.unsupported) throw new Error(OLDER);
    if (!shared.may) throw new Error(DENIED);
    const key = keyOf(scope), coming = this.coming.get(key) ?? new Set<string>();
    if (coming.has(creationId)) throw new Error(FOLDER_CHANGED);
    this.store(scope, creationId, own);
    coming.add(creationId); this.coming.set(key, coming);
    try { await this.change(scope, shared, { action: 'keepCreation', creationId, kind: own.kind, name, file: own.file, ...destination }); }
    finally { coming.delete(creationId); if (!coming.size) this.coming.delete(key); }
  }

  /** A file that somebody worked on becomes the next version of what it came from. The earlier ones stay. */
  private async follow(scope: CreationScope, shared: Shared, item: Creation, path: string, expected?: string): Promise<string> {
    const { id, kind, name, notYet } = item;
    if (!shared.past) throw new Error(VERSION_UNSUPPORTED);
    if (!nextEndings(kind).includes(fileEnding(path))) throw new Error(OTHER_KIND);
    const svg = kind === 'icon' ? await readDrawing(path) : undefined, own = svg === undefined ? await readOwnFile(path) : undefined, first = seriesOf(item, [...shared.collection, ...shared.past]).at(-1)!;
    if (own && expected !== undefined && own.file.sha256 !== expected) throw new Error(COPY_MOVED);
    return this.once([keyOf(scope), first.id, svg ?? own!.file.sha256], shared, async (creationId, there) => {
      if (there) return;
      if (!shared.collection.includes(item)) throw new Error(VERSION_CHANGED);
      if (!canFollow(item)) throw new Error(item.mine ? UNSEEN : DENIED);
      if (own ? own.file.sha256 === item.file?.sha256 : svg === item.svg) throw new Error(VERSION_SAME);
      const destination = { versionOf: id, ...(notYet !== undefined && { instead: id }) };
      if (own) await this.take(scope, shared, creationId, name, own, destination);
      else await this.change(scope, shared, { action: 'keepCreation', creationId, kind: 'icon', name, svg: svg!, ...destination });
    });
  }

  /** Whoever tries again after an answer got lost does not get the same thing twice. `there` says that the first try got through. */
  private async once(what: readonly string[], { collection, past = [] }: Shared, add: (creationId: string, there: boolean) => Promise<void>): Promise<string> {
    const key = JSON.stringify(what), creationId = this.tried.get(key) ?? randomUUID();
    this.tried.set(key, creationId);
    await add(creationId, [...collection, ...past].some(({ id }) => id === creationId));
    this.tried.delete(key);
    return creationId;
  }

  /** The person chose this file. It joins the collection, and with a card it hangs there right away. */
  async addFile(call: AddCreationFileCall, path: string): Promise<{ creationId: string }> {
    const scope = this.checked(call), shared = await this.shared(scope), { cardId, needId } = call;
    if (call.creationId !== undefined) {
      const kept = [...shared.collection, ...shared.past ?? []].find(({ id }) => id === call.creationId), read = await readOwnFile(path);
      if (!kept?.file) throw new Error(CREATION_GONE);
      if (kept.file.sha256 !== read.file.sha256) throw new Error('Das ist eine andere Datei als die in der Sammlung.');
      this.store(scope, kept.id, { ...read, file: kept.file });
      return { creationId: kept.id };
    }
    if (call.versionOf !== undefined) {
      const kept = [...shared.collection, ...shared.past ?? []].find(({ id }) => id === call.versionOf);
      if (!kept) throw new Error(VERSION_CHANGED);
      return { creationId: await this.follow(scope, shared, kept, path) };
    }
    const drawn = fileEnding(path) === 'svg' ? await readDrawing(path) : undefined, read = drawn ? undefined : await readOwnFile(path), kind = read?.kind ?? 'icon';
    if (call.kind !== undefined && !fitsNeed(call.kind, kind)) throw new Error(NEED_OTHER);
    const said = call.name?.trim() || path.split(/[\\/]/).at(-1)!.replace(/\.[^.]*$/, '').replace(/[\s_]+/g, ' ').trim() || fileName('', kind), name = clip(said, CREATION_NAME);
    return { creationId: await this.once([keyOf(scope), name, read?.file.sha256 ?? drawn!], shared, async (creationId, there) => {
      if (!there) {
        if (read) await this.take(scope, shared, creationId, name, read, { folderId: call.folderId });
        else await this.change(scope, shared, { action: 'keepCreation', creationId, folderId: call.folderId, kind: 'icon', name, svg: drawn! });
      }
      if (cardId === undefined) return;
      try { await this.change(scope, shared, { action: 'hangCreation', creationId, cardId, on: true, ...(needId !== undefined && { needId }) }); } catch (reason) {
        // Half of it would only be in the way.
        await this.change(scope, shared, { action: 'removeCreation', creationId }).catch(() => {});
        throw reason;
      }
    }) };
  }
}

async function readDrawing(path: string): Promise<string> {
  try { if ((await stat(path)).size <= SVG_SIZE) return readIcon(await readFile(path, 'utf8')); } catch { /* Said below. */ }
  throw new Error('Diese SVG-Datei enthält mehr als eine einfache Zeichnung. Speichere sie als PNG.');
}
