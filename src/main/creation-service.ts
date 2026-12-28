import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { checkActions, VERSION_CHANGED, VERSION_UNSUPPORTED, CREATION_DENIED as DENIED, FOLDER_CHANGED, isFolderChange, type FolderChange, CREATION_GONE, CREATION_NAME, CREATION_WORDS, creationLine, CREATIONS_AT_ONCE, fileEnding, fitsNeed, madeKind, NEED_OTHER, needActions, type AddCreationFileCall, type BuiltNeed, type CardCreations, type CardCreationsCall, type CardNeed, type CheckChange, type Creation, type CreationCall,
  type CreationChange, type CreationFile, type CreationFileCall, type CreationScope, type CreationsView, type FoundNeed, type MadeKind, type NeedChange, type SharedCreations, type Suggestion } from '../shared/creations';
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
import { changeNeeds, projectNeeds, type StoredNeed } from './card-needs';
import { fileName, startCreations, type StartMaterial } from './creation-files';
import { OwnFiles, readOwnFile, type OwnFile } from './creation-own-files';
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
import type { StudioStore } from './store';
import { creationPeople } from './team-creations';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { PlannerExecutor } from './workflow-planner';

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
}
type Shared = { canPlace?: boolean } & Pick<CreationsView, 'projectId' | 'may' | 'paused' | 'unsupported' | 'collection' | 'past' | 'folders' | 'needs' | 'checks'> & { name: string; rules: string; style: string };
type Change = CreationChange | FolderChange | NeedChange | CheckChange;
type Asking = { stop: AbortController; kind: MadeKind; wish: string; change?: string; finer?: true };
/** Whoever makes one kind need not be the best for another. */
const roles = { icon: 'create', picture: 'picture', model: 'build', map: 'build' } as const satisfies Record<MadeKind, string>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DRAWING = 'Der Agent zeichnet gerade.', OLDER = 'Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.', NO_SOUND = 'Das ist kein Link zu einem Sound bei Roblox. Öffne ihn dort und kopiere die Adresse.', ELSEWHERE = 'Die Datei liegt auf einem anderen Computer.';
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
  /** Questions on their way. Whoever calls one off does not get its late answer. */
  private readonly asking = new Map<string, Asking>();
  private readonly failures = new Map<string, string>();
  private readonly making = new Map<string, Promise<Buffer | null>>();
  /** What was there when the question went off. Looking after it needs no team server. */
  private readonly known = new Map<string, Shared>();
  /** While a replacement is on its way, another read still sees the previous item. */
  private readonly replacing = new Map<string, Set<string>>();

  constructor(private readonly parts: CreationParts) { this.desk = new CreationDesk(parts.store); this.files = new OwnFiles(parts.store); this.desk.sweep(); }

  /** The app closes. Pictures nobody will pick up would only use up the plan. */
  dispose(): void { for (const { stop } of this.asking.values()) stop.abort(); this.asking.clear(); }

  private checked(scope: CreationScope): CreationScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  private keepOnly(scope: CreationScope, items: readonly { id: string }[]): void {
    const ids = items.map(({ id }) => id);
    this.desk.keepOnly(scope, ids);
    this.files.keepOnly(scope, [...ids, ...this.replacing.get(keyOf(scope)) ?? []]);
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

  private async shared(scope: CreationScope, change?: Change, checkPlacement = false): Promise<Shared> {
    const { store, owner } = this.parts, { projectId, team } = scope;
    if (team) {
      try { return await this.fromTeam(scope, team, change, checkPlacement); }
      catch (reason) {
        if (reason instanceof TeamRemoteAccessDeniedError) { this.known.delete(keyOf(scope)); throw new Error(DENIED); }
        throw reason;
      }
    }
    await owner(projectId);
    if (change) this.changeHere(projectId, change);
    const { approved, workspaceId } = designGuide(store, projectId), { collection, past, needs } = this.here(scope), checks = projectChecks(store, projectId, null, workspaceId ? creationPeople(store.db, workspaceId, projectId) : []);
    // A colleague may have hung one on a card while this window was closed.
    void (async () => { for (const { id, svg, cards } of collection) if (cards.length && svg) await this.picture(scope, id, svg); })();
    return this.remember(scope, { projectId, may: true, paused: projectPauseRequested(store, projectId), name: store.project(projectId).name, style: styleContext(store, projectId),
      rules: approved?.workspaceId === workspaceId && approved ? checkedRules(approved).text : '', collection, past, folders: projectFolders(store, projectId), needs, checks });
  }

  private async fromTeam(scope: CreationScope, team: NonNullable<CreationScope['team']>, change?: Change, checkPlacement = false): Promise<Shared> {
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
      : change ?? { action: 'creations' as const, pictures: [], ...(checkPlacement && { checkPlacement: true as const }) };
    const { may, canPlace, items, needs = [], folders, checks, past } = await remote.teamCreations(place, { ...place, ...command });
    if (command.action === 'keepCreationVersion') {
      const previous = [...items, ...past ?? []].find(item => item.id === command.versionOf)?.version;
      const next = items.find(item => item.id === command.creationId)?.version;
      if (!previous || !next || previous.seriesId !== next.seriesId || previous.number >= next.number) throw new Error(VERSION_CHANGED);
    }
    if (command.action === 'keepCreationInFolder' && !folders?.some(folder => folder.id === command.folderId && folder.creationIds.includes(command.creationId))) throw new Error(FOLDER_CHANGED);
    if (change?.action === 'keepCreation' && !('file' in change || 'roblox' in change)) this.desk.copy(scope, change.creationId, 'svg' in change ? change.svg : change.model);
    const material = await this.withPictures(scope, [...items, ...past ?? []]);
    return this.remember(scope, { ...about, may, ...(canPlace === true && { canPlace }), collection: material.slice(0, items.length), ...(past && { past: material.slice(items.length) }), needs, ...(folders && { folders }), ...(checks && { checks }) });
  }

  /** Asks the team server only for pictures that are not here yet. A picture never changes. */
  private async withPictures(scope: CreationScope, items: readonly Creation[], retained: readonly Creation[] = []): Promise<Creation[]> {
    const place = { projectId: scope.projectId, ...scope.team! }, { desk } = this;
    this.keepOnly(scope, [...items, ...retained]);
    const here = desk.copies(scope), missing = items.filter(({ id, kind, built }) => (kind === 'icon' || built) && !here.has(id)).map(({ id }) => id);
    try {
      for (let from = 0; from < missing.length; from += CREATIONS_AT_ONCE)
        for (const { id, svg, model } of (await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: missing.slice(from, from + CREATIONS_AT_ONCE) })).pictures) { desk.copy(scope, id, svg ?? model); here.set(id, svg ?? model); }
    } catch (reason) {
      if (reason instanceof TeamRemoteAccessDeniedError) { this.known.delete(keyOf(scope)); throw reason; }
      // When only a picture is unavailable, the names stay and the next look asks again.
    }
    return items.map(item => { const drawn = here.get(item.id); return this.marked(scope, { ...item, ...(drawn && (item.built ? { model: drawn } : { svg: drawn })) }); });
  }

  private remember(scope: CreationScope, shared: Shared): Shared { this.known.set(keyOf(scope), shared); return shared; }

  private sounds(scope: CreationScope) {
    return this.parts.extensions?.studioGame(scope) ? { robloxSounds: true as const } : {};
  }

  private view(scope: CreationScope, { name: _, rules: __, style: ___, ...shared }: Shared): CreationsView {
    const asking = this.asking.get(keyOf(scope)), failure = this.failures.get(keyOf(scope));
    return { ...shared, ...this.sounds(scope), rounds: this.desk.rounds(scope), ...(asking && { asking: { kind: asking.kind, wish: asking.wish, ...(asking.change && { change: asking.change }), ...(asking.finer && { finer: true as const }) } }), ...(failure && { failure }) };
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
  /** Where the file of a suggested or kept picture, sound or model lies on this device. */
  private lies(scope: CreationScope, id: string, file: CreationFile): string {
    const path = this.desk.draft(id, file) ?? this.files.path(scope, id, file);
    if (!path) throw new Error(ELSEWHERE);
    return path;
  }

  async handle(call: CreationCall): Promise<CreationsView> {
    const scope = this.checked(call), key = keyOf(scope);
    if (call.action === 'cancel') { this.asking.get(key)?.stop.abort(); this.asking.delete(key); }
    const check = call.action === 'searchSounds' || call.action === 'addSound' ? studioImport(this.parts.extensions, scope) : undefined;
    // While an agent draws, a local read needs nobody else. Team changes still require current access.
    const shared = (!scope.team && ['read', 'forget'].includes(call.action) && this.asking.has(key) && this.known.get(key)) || await this.shared(scope);
    check?.();
    switch (call.action) {
      case 'read': return this.view(scope, shared);
      case 'cancel': return this.view(scope, shared);
      case 'draw': this.draw(scope, shared, call); return this.view(scope, shared);
      case 'forget': this.desk.forget(scope, String(call.roundId)); return this.view(scope, shared);
      case 'keep': {
        const drawing = this.drawing(scope, shared, String(call.creationId)), round = this.roundOf(scope, drawing.id);
        const old = round?.instead, versionOf = round?.versionOf ?? old;
        const { id, name, svg, model, file } = drawing;
        if (!versionOf && call.folderId !== undefined && shared.collection.some(item => item.id === id) &&
          !shared.folders?.some(folder => folder.id === call.folderId && folder.creationIds.includes(id))) throw new Error(FOLDER_CHANGED);
        if (versionOf && !shared.past) throw new Error(VERSION_UNSUPPORTED);
        if (versionOf && !shared.collection.some(item => item.id === versionOf && item.mine)) {
          if (shared.collection.some(item => item.id === id && item.mine && item.version)) return this.view(scope, shared);
          throw new Error(VERSION_CHANGED);
        }
        const destination = versionOf ? { versionOf, ...(old && { instead: old }) } : { folderId: call.folderId };
        const kept = { action: 'keepCreation' as const, creationId: id, name, ...destination };
        if (svg !== undefined) return this.view(scope, await this.change(scope, shared, { ...kept, kind: 'icon', svg }));
        if (model !== undefined) return this.view(scope, await this.change(scope, shared, { ...kept, kind: drawing.map ? 'map' : 'model', model }));
        if (!shared.collection.some(item => item.id === id)) await this.take(scope, shared, id, name, { kind: 'picture', file, bytes: await readFile(this.lies(scope, id, file)) }, destination);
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
      default: throw new Error('Ungültige Sammlung.');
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

  private draw(scope: CreationScope, shared: Shared, { kind: wanted = 'icon', words, basis, finer: better, look, language }: { kind?: MadeKind; words: string; basis?: string; finer?: true; look?: Uint8Array; language: string }): void {
    const { store, execute, paint } = this.parts, key = keyOf(scope);
    if (this.asking.has(key)) throw new Error(DRAWING);
    const said = this.said(words);
    if (shared.paused) throw new Error(PROJECT_PAUSE_MESSAGE);
    const from = basis === undefined ? undefined : this.drawing(scope, shared, String(basis)), kind = from ? madeKind(from) : Object.hasOwn(roles, wanted) ? wanted : 'icon';
    const building = kind === 'model' || kind === 'map', finer = better && building && Boolean(from), path = from?.file && this.lies(scope, from.id, from.file);
    const { settings } = conversationProfile(store, { role: roles[kind], projectId: scope.projectId, team: scope.team }), agent = settings.agentId ? store.agent(settings.agentId) : null;
    if (kind === 'picture' && (!agent?.enabled || agent.kind !== 'codex')) throw new Error(ONLY_CODEX);
    if (!agent || !canAdvise(agent)) throw new Error(building ? NO_BUILD_AGENT : NO_DRAWING_AGENT);
    const source = shared.collection.find(item => item.id === from?.id), round = source ? undefined : this.roundOf(scope, from?.id);
    const versionOf = source ? source.mine && shared.past && (!source.waits || source.notYet !== undefined) ? source.id : undefined : round?.versionOf;
    const instead = source?.mine && source.notYet !== undefined ? source.id : round?.instead;
    const wish = from?.wish ?? said, change = from && said, usage: AdvisoryUsage = { name: agent.name, kind: agent.kind, role: 'design' }, stop = new AbortController(), bytes = new Map<string, Buffer>();
    const set = shared.collection.flatMap(({ id, svg }) => svg && svg.length <= SET_LENGTH && id !== from?.id ? [svg] : []).slice(-SET);
    const pictures = async (): Promise<Suggestion[]> => (await askForPictures({ project: shared, wish, ...(path && { basis: { file: from!.file!.file, bytes: await readFile(path), change: said } }), agent, settings, language, signal: stop.signal }, paint))
      .map(({ name, own }) => { const id = randomUUID(); bytes.set(id, own.bytes); return { id, name, file: { ...own.file, file: `${fileName(name, 'picture')}.${fileEnding(own.file.file)}` } }; });
    const icons = async (): Promise<Suggestion[]> => {
      // Without its picture the agent still has the drawing itself.
      const picture = from?.svg && await this.parts.raster(from.svg, ICON_SIDE).catch(() => undefined);
      return askForIcons({ project: shared, wish, ...(from?.svg && { basis: { svg: from.svg, change: said, ...(picture && { picture }) } }), set, agent, settings, language }, execute);
    };
    const models = () => askForModels({ project: shared, wish, map: kind === 'map', ...(from?.model && { basis: { model: from.model, change: said, ...(finer && { finer }), ...(isPng(look) && { picture: Buffer.from(look) }) } }), agent, settings, language }, execute);
    this.failures.delete(key);
    this.asking.set(key, { stop, kind, wish, ...(change && { change }), ...(finer && { finer }) });
    const mine = () => this.asking.get(key)?.stop === stop;
    void { icon: icons, picture: pictures, model: models, map: models }[kind]().then(made => { if (mine()) this.desk.add(scope, { id: randomUUID(), wish, ...(change && { change }), ...(instead && { instead }), ...(versionOf && { versionOf }), icons: made, usage }, bytes); })
      .catch(reason => { if (mine()) this.failures.set(key, reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (mine()) this.asking.delete(key); });
  }

  /** What the agent of one card gets, and what is still missing there. */
  async card(call: CardCreationsCall): Promise<CardCreations> {
    const scope = this.checked(call), { cardId, change: asked } = call, { remote, owner } = this.parts, { projectId, team } = scope, needId = asked?.action === 'addNeed' ? randomUUID() : undefined;
    const change = !asked ? undefined : asked.action === 'setCardCheck' ? { action: asked.action, cardId, kind: asked.kind, on: asked.on }
      : asked.action === 'addNeed' ? { action: asked.action, needId: needId!, cardId, kind: asked.kind, name: asked.name, wait: asked.wait }
      : asked.action === 'hangCreation' ? { action: asked.action, creationId: asked.creationId, cardId, on: asked.on, ...(asked.needId !== undefined && { needId: asked.needId }) }
        : asked.action === 'passCreation' ? { action: asked.action, creationId: asked.creationId }
        : asked.action === 'changeNeed' ? { action: asked.action, needId: asked.needId, wait: asked.wait } : { action: 'removeNeed' as const, needId: asked.needId };
    const only = (collection: readonly Creation[], needs: readonly CardNeed[]) => ({ ...this.sounds(scope), items: collection.flatMap(({ cards, mine: _, ...item }) => cards.includes(cardId) ? [item] : []), needs: needs.filter(need => need.cardId === cardId), ...(needId && { needId }) });
    if (!team) {
      await owner(projectId);
      if (change) this.changeHere(projectId, change);
      const { store } = this.parts, { collection, needs } = this.here(scope);
      return { may: true, passes: true, cardChecks: { project: checkedKinds(store, projectId), overrides: cardCheckOverrides(store, projectId, cardId), editable: true }, ...only(collection, needs) };
    }
    const place = { projectId, ...team }, shared = await remote.teamCreations(place, { ...place, checksFor: cardId, ...(change ?? { action: 'creations', pictures: [] }) });
    const { may, items, needs, checks } = shared, cardChecks = checksForCard(shared, cardId);
    if (change?.action === 'setCardCheck' && (!cardChecks?.editable || (cardChecks.overrides[change.kind] ?? null) !== change.on))
      throw new Error('Der Teamserver hat die Einstellung für diese Karte nicht bestätigt.');
    return { may, ...(checks?.may && { passes: true as const }), ...(cardChecks && { cardChecks }), ...(!needs && { unsupported: true as const }), ...only(await this.withPictures(scope, items, shared.past), needs ?? []) };
  }

  /** What the agent of a team card gets on this device, and the names of what it has to wait for. */
  async forStart(input: CreationScope & { cardId: string }, kind: AgentPreset['kind'], { look = false, asks = true }: { look?: boolean; asks?: boolean } = {}): Promise<StartMaterial & { waits: string[] }> {
    const scope = this.checked(input), place = { projectId: scope.projectId, ...scope.team! }, { cardId } = input;
    // An older team server has no collection, so nothing can hang on the card.
    const shared = await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: [], checksFor: cardId }).catch(() => null);
    const hung = shared ? (await this.withPictures(scope, shared.items, shared.past)).filter(({ cards }) => cards.includes(cardId)) : [], items = [], needs = (shared?.needs ?? []).filter(need => need.cardId === cardId);
    for (const { id, kind: sort, name, svg, file, roblox, model, waits } of hung) items.push({ id, kind: sort, name, ...(waits && { waits }), ...(roblox ? { roblox } : model ? { model } : file ? { file, path: this.files.path(scope, id, file) } : svg && { svg, png: await this.picture(scope, id, svg) }) });
    const unseen = new Set(hung.flatMap(({ id, waits }) => waits ? [id] : [])), report = asks && shared?.needs && leavesFinalMessage(kind, 'one-shot') ? 'message' as const : null;
    return { ...startCreations(this.parts.store, cardId, { items, needs, checks: shared?.checks?.kinds, overrides: checksForCard(shared, cardId)?.overrides, used: Boolean(report && (shared!.items.length || shared!.needs!.length)) }, kind, { look, report }), waits: needs.filter(({ wait, creationId }) => wait && (!creationId || unseen.has(creationId))).map(({ name }) => name) };
  }

  /** After a run on a team card. What it says about missing things is no reason for the run to fail. */
  async ran(input: CreationScope & { cardId: string }, { found, built }: { found: FoundNeed[]; built: BuiltNeed[] }): Promise<void> {
    if (!found.length && !built.length) return;
    try { const { projectId, team } = this.checked(input), place = { projectId, ...team! }; await this.parts.remote.teamCreations(place, { ...place, action: 'reportNeeds', cardId: input.cardId, found, built }); } catch { /* The card still says what was missing before. */ }
  }

  async studioModel(call: import('../shared/creations').CreationStudioCall, forPlacement = false) {
    const scope = this.checked(call);
    const current = await this.shared(scope, undefined, forPlacement);
    if (forPlacement && (!current.may || current.paused || current.unsupported || scope.team && !current.canPlace)) return null;
    const item = (forPlacement ? current.collection : [...current.collection, ...current.past ?? []]).find(item => item.id === call.creationId);
    if (!item?.model || item.model !== call.expectedModel) return null;
    if (forPlacement && (item.waits || item.notYet !== undefined || item.version && current.collection.some(other =>
      other.version?.seriesId === item.version!.seriesId && other.version.number > item.version!.number))) return null;
    return { name: item.name, model: item.model };
  }

  async file(call: CreationFileCall): Promise<{ name: string; bytes: Buffer }> {
    const scope = this.checked(call), current = await this.shared(scope), shared = { ...current, collection: [...current.collection, ...current.past ?? []] };
    if (call.format === 'file') {
      const id = String(call.creationId), kept = shared.collection.find(item => item.id === id), found = kept ?? this.drawn(scope, id);
      if (!found?.file) throw new Error(CREATION_GONE);
      return { name: `${fileName(found.name, kept?.kind ?? 'picture')}.${fileEnding(found.file.file)}`, bytes: await readFile(this.lies(scope, id, found.file)) };
    }
    const { name, svg, model } = this.drawing(scope, shared, String(call.creationId));
    if (model !== undefined) return { name: `${fileName(name, 'model')}.${call.format === 'rbxmx' ? 'rbxmx' : 'glb'}`, bytes: Buffer.from(call.format === 'rbxmx' ? modelRbxmx(name, modelParts(model)) : modelGlb(name, modelParts(model))) };
    if (svg === undefined) throw new Error(CREATION_GONE);
    return call.format === 'svg' ? { name: `${fileName(name)}.svg`, bytes: Buffer.from(svg) } : { name: `${fileName(name)}.png`, bytes: await this.parts.raster(svg, ICON_SIDE) };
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

  /** The project learns what it is, the file itself stays on this device. */
  private async take(scope: CreationScope, shared: Shared, creationId: string, name: string, own: OwnFile, destination: { instead?: string; folderId?: string; versionOf?: string }): Promise<void> {
    const change = { action: 'keepCreation' as const, creationId, kind: own.kind, name, file: own.file, ...destination };
    if (destination.instead || destination.versionOf) {
      // The server removes the previous version and transfers its links. First make sure we can keep the new bytes.
      if (!shared.may) throw new Error(DENIED);
      const key = keyOf(scope), pending = this.replacing.get(key) ?? new Set<string>();
      if (pending.has(creationId)) throw new Error(FOLDER_CHANGED);
      this.files.keep(scope, creationId, own);
      pending.add(creationId); this.replacing.set(key, pending);
      try { await this.change(scope, shared, change); }
      finally { pending.delete(creationId); if (!pending.size) this.replacing.delete(key); }
      return;
    }
    await this.change(scope, shared, change);
    try { this.files.keep(scope, creationId, own); } catch (reason) {
      await this.change(scope, shared, { action: 'removeCreation', creationId }).catch(() => {});
      throw reason;
    }
  }

  /** The person chose this file. It joins the collection, and with a card it hangs there right away. */
  async addFile(call: AddCreationFileCall, path: string): Promise<{ creationId: string }> {
    const scope = this.checked(call), shared = await this.shared(scope), { cardId, needId } = call;
    if (call.creationId !== undefined) {
      const kept = [...shared.collection, ...shared.past ?? []].find(({ id }) => id === call.creationId), read = await readOwnFile(path);
      if (!kept?.file) throw new Error(CREATION_GONE);
      if (kept.file.sha256 !== read.file.sha256) throw new Error('Das ist eine andere Datei als die in der Sammlung.');
      this.files.keep(scope, kept.id, { ...read, file: kept.file });
      return { creationId: kept.id };
    }
    const drawn = fileEnding(path) === 'svg' ? await readDrawing(path) : undefined, read = drawn ? undefined : await readOwnFile(path), kind = read?.kind ?? 'icon', creationId = randomUUID();
    if (call.kind !== undefined && !fitsNeed(call.kind, kind)) throw new Error(NEED_OTHER);
    const said = call.name?.trim() || path.split(/[\\/]/).at(-1)!.replace(/\.[^.]*$/, '').replace(/[\s_]+/g, ' ').trim() || fileName('', kind), name = clip(said, CREATION_NAME);
    if (read) await this.take(scope, shared, creationId, name, read, { folderId: call.folderId }); else await this.change(scope, shared, { action: 'keepCreation', creationId, folderId: call.folderId, kind: 'icon', name, svg: drawn! });
    try {
      if (cardId !== undefined) await this.change(scope, shared, { action: 'hangCreation', creationId, cardId, on: true, ...(needId !== undefined && { needId }) });
      return { creationId };
    } catch (reason) {
      // Half of it would only be in the way.
      await this.change(scope, shared, { action: 'removeCreation', creationId }).catch(() => {});
      throw reason;
    }
  }
}

async function readDrawing(path: string): Promise<string> {
  try { if ((await stat(path)).size <= SVG_SIZE) return readIcon(await readFile(path, 'utf8')); } catch { /* Said below. */ }
  throw new Error('Diese SVG-Datei enthält mehr als eine einfache Zeichnung. Speichere sie als PNG.');
}
