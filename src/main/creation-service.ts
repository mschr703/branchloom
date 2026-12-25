import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { CREATION_GONE, CREATION_NAME, CREATION_WORDS, creationLine, CREATIONS_AT_ONCE, fileEnding, fitsNeed, NEED_OTHER, needActions, type AddCreationFileCall, type BuiltNeed, type CardCreations, type CardCreationsCall, type CardNeed, type Creation, type CreationCall,
  type CreationChange, type CreationFileCall, type CreationScope, type CreationsView, type Drawing, type FoundNeed, type NeedChange } from '../shared/creations';
import { ICON_SIDE, readIcon } from '../shared/icon-svg';
import { styleBrief } from '../shared/project-style';
import type { AgentPreset } from '../shared/types';
import type { AdvisoryUsage } from '../shared/usage';
import { canAdvise } from './advice-call';
import { conversationProfile } from './conversation-agent';
import { CreationDesk } from './creation-desk';
import { changeNeeds, projectNeeds, type StoredNeed } from './card-needs';
import { fileName, startCreations, type StartMaterial } from './creation-files';
import { OwnFiles, readOwnFile } from './creation-own-files';
import { changeCreations, creationPictures, projectCreations } from './creations';
import { checkedRules, designGuide } from './design-guide';
import { askForIcons, NO_DRAWING_AGENT } from './icon-proposal';
import { clip } from './memory-passage';
import { leavesFinalMessage } from './run-handoff';
import { PROJECT_PAUSE_MESSAGE, projectPauseRequested } from './project-pause';
import { styleContext } from './project-style';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import type { PlannerExecutor } from './workflow-planner';

export interface CreationParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'teamStyle' | 'teamCreations'>;
  /** Refuses a project of this device that belongs to another account. */
  owner(projectId: string): Promise<unknown>;
  /** Turns a checked drawing into a picture with this many pixels on each side. */
  raster(svg: string, side: number): Promise<Buffer>;
  execute?: PlannerExecutor;
  /** A card of this device may be free to start now. */
  changed?(projectId: string): void;
}
type Shared = Pick<CreationsView, 'projectId' | 'may' | 'paused' | 'unsupported' | 'collection' | 'needs'> & { name: string; rules: string; style: string };
type Change = CreationChange | NeedChange;
type Asking = { token: symbol; wish: string; change?: string };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DRAWING = 'Der Agent zeichnet gerade.', OLDER = 'Der Teamserver kennt diese Sammlung noch nicht. Speichere das Icon so lange als Datei.', ELSEWHERE = 'Die Datei liegt auf einem anderen Computer.', DENIED = 'Dafür fehlt dir das Recht in diesem Projekt.';
/** So many of the newest icons show the agent what a new one has to go with, as long as they are short. */
const SET = 2, SET_LENGTH = 5_000;
const isNeed = (change: Change): change is NeedChange => (needActions as readonly string[]).includes(change.action);
const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' };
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

  constructor(private readonly parts: CreationParts) { this.desk = new CreationDesk(parts.store); this.files = new OwnFiles(parts.store); }

  private checked(scope: CreationScope): CreationScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  private keepOnly(scope: CreationScope, items: readonly { id: string }[]): void { const ids = items.map(({ id }) => id); this.desk.keepOnly(scope, ids); this.files.keepOnly(scope, ids); }
  private marked(scope: CreationScope, item: Creation): Creation { return item.file && this.files.path(scope, item.id, item.file) ? { ...item, here: true } : item; }

  private changeHere(projectId: string, change: Change): void {
    if (isNeed(change)) changeNeeds(this.parts.store, projectId, change); else changeCreations(this.parts.store, projectId, change);
    this.parts.changed?.(projectId);
  }
  /** The collection of a project on this device, with the names of the team it may belong to. */
  private here(scope: CreationScope): { collection: Creation[]; needs: CardNeed[] } {
    const { store } = this.parts, { projectId } = scope, items = projectCreations(store, projectId), pictures = new Map(creationPictures(store, projectId, items.map(({ id }) => id)).map(({ id, svg }) => [id, svg]));
    this.keepOnly(scope, items);
    const names = store.db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck(), who = (memberId: string | null) => { const by = memberId && names.get(memberId) as string | undefined; return by ? { by } : {}; };
    return { collection: items.map(({ memberId, ...item }) => { const svg = pictures.get(item.id); return this.marked(scope, { ...item, ...(svg && { svg }), ...who(memberId), mine: true }); }),
      needs: projectNeeds(store, projectId).map(({ memberId, ...need }: StoredNeed) => ({ ...need, ...who(memberId) })) };
  }

  private async shared(scope: CreationScope, change?: Change): Promise<Shared> {
    const { store, owner } = this.parts, { projectId, team } = scope;
    if (team) return this.fromTeam(scope, team, change);
    await owner(projectId);
    if (change) this.changeHere(projectId, change);
    const { approved, workspaceId } = designGuide(store, projectId), { collection, needs } = this.here(scope);
    // A colleague may have hung one on a card while this window was closed.
    void (async () => { for (const { id, svg, cards } of collection) if (cards.length && svg) await this.picture(scope, id, svg); })();
    return this.remember(scope, { projectId, may: true, paused: projectPauseRequested(store, projectId), name: store.project(projectId).name, style: styleContext(store, projectId),
      rules: approved?.workspaceId === workspaceId && approved ? checkedRules(approved).text : '', collection, needs });
  }

  private async fromTeam(scope: CreationScope, team: NonNullable<CreationScope['team']>, change?: Change): Promise<Shared> {
    const { remote } = this.parts, { projectId } = scope, place = { projectId, ...team }, snapshot = await remote.teamStyle(place);
    const about = { projectId, paused: snapshot.paused, name: snapshot.projectName, rules: snapshot.approved?.text ?? '', style: snapshot.style?.card ? styleBrief(snapshot.style.card) : '' };
    if (!snapshot.creations) {
      if (change) throw new Error(OLDER);
      return this.remember(scope, { ...about, may: false, unsupported: true, collection: [], needs: [] });
    }
    const { may, items, needs = [] } = await remote.teamCreations(place, { ...place, ...(change ?? { action: 'creations', pictures: [] }) });
    if (change?.action === 'keepCreation' && change.kind === 'icon') this.desk.copy(scope, change.creationId, change.svg);
    return this.remember(scope, { ...about, may, collection: await this.withPictures(scope, items), needs });
  }

  /** Asks the team server only for pictures that are not here yet. A picture never changes. */
  private async withPictures(scope: CreationScope, items: readonly Creation[]): Promise<Creation[]> {
    const place = { projectId: scope.projectId, ...scope.team! }, { desk } = this;
    this.keepOnly(scope, items);
    const here = desk.copies(scope), missing = items.filter(({ id, kind }) => kind === 'icon' && !here.has(id)).map(({ id }) => id);
    try {
      for (let from = 0; from < missing.length; from += CREATIONS_AT_ONCE)
        for (const { id, svg } of (await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: missing.slice(from, from + CREATIONS_AT_ONCE) })).pictures) { desk.copy(scope, id, svg); here.set(id, svg); }
    } catch { /* The names stay, and the next look asks again. */ }
    return items.map(item => { const svg = here.get(item.id); return this.marked(scope, { ...item, ...(svg && { svg }) }); });
  }

  private remember(scope: CreationScope, shared: Shared): Shared { this.known.set(keyOf(scope), shared); return shared; }

  private view(scope: CreationScope, { name: _, rules: __, style: ___, ...shared }: Shared): CreationsView {
    const asking = this.asking.get(keyOf(scope)), failure = this.failures.get(keyOf(scope));
    return { ...shared, rounds: this.desk.rounds(scope), ...(asking && { asking: { wish: asking.wish, ...(asking.change && { change: asking.change }) } }), ...(failure && { failure }) };
  }

  /** A suggestion on this device, or something the project keeps. */
  private drawing(scope: CreationScope, shared: Shared, id: string): Drawing & { wish: string } {
    for (const { wish, icons } of this.desk.rounds(scope)) { const icon = icons.find(item => item.id === id); if (icon) return { ...icon, wish }; }
    const kept = shared.collection.find(item => item.id === id);
    if (!kept?.svg) throw new Error(CREATION_GONE);
    return { id, name: kept.name, svg: kept.svg, wish: kept.name };
  }

  async handle(call: CreationCall): Promise<CreationsView> {
    const scope = this.checked(call), key = keyOf(scope);
    // The window looks every second while the agent draws. That needs nobody else.
    const shared = (['read', 'cancel', 'forget'].includes(call.action) && this.asking.has(key) && this.known.get(key)) || await this.shared(scope);
    switch (call.action) {
      case 'read': return this.view(scope, shared);
      case 'cancel': this.asking.delete(key); return this.view(scope, shared);
      case 'draw': this.draw(scope, shared, call); return this.view(scope, shared);
      case 'forget': this.desk.forget(scope, String(call.roundId)); return this.view(scope, shared);
      case 'keep': {
        const { id: creationId, name, svg } = this.drawing(scope, shared, String(call.creationId));
        return this.view(scope, await this.change(scope, shared, { action: 'keepCreation', creationId, kind: 'icon', name, svg }));
      }
      case 'renameCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, name: call.name }));
      case 'removeCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId }));
      case 'hangCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, cardId: call.cardId, on: call.on, ...(call.needId !== undefined && { needId: call.needId }) }));
      default: throw new Error('Ungültige Sammlung.');
    }
  }

  private async change(scope: CreationScope, { unsupported, may }: Pick<Shared, 'unsupported' | 'may'>, change: Change): Promise<Shared> {
    if (unsupported) throw new Error(OLDER);
    if (!may) throw new Error(DENIED);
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

  private draw(scope: CreationScope, shared: Shared, { words, basis, language }: { words: string; basis?: string; language: string }): void {
    const { store, execute } = this.parts, key = keyOf(scope);
    if (this.asking.has(key)) throw new Error(DRAWING);
    const said = (() => { try { return creationLine(words, CREATION_WORDS); } catch { throw new Error('Schreib zuerst, was du brauchst.'); } })();
    assertSafeModelContext([{ field: 'Wunsch', text: said }]);
    if (shared.paused) throw new Error(PROJECT_PAUSE_MESSAGE);
    const from = basis === undefined ? undefined : this.drawing(scope, shared, String(basis));
    const { settings } = conversationProfile(store, { role: 'create', projectId: scope.projectId, team: scope.team }), agent = settings.agentId ? store.agent(settings.agentId) : null;
    if (!agent || !canAdvise(agent)) throw new Error(NO_DRAWING_AGENT);
    const wish = from?.wish ?? said, change = from && said, usage: AdvisoryUsage = { name: agent.name, kind: agent.kind, role: 'design' }, token = Symbol(key);
    const set = shared.collection.flatMap(({ id, svg }) => svg && svg.length <= SET_LENGTH && id !== from?.id ? [svg] : []).slice(-SET);
    const ask = async () => {
      // Without its picture the agent still has the drawing itself.
      const picture = from && await this.parts.raster(from.svg, ICON_SIDE).catch(() => undefined);
      return askForIcons({ project: shared, wish, ...(from && { basis: { svg: from.svg, change: said, ...(picture && { picture }) } }), set, agent, settings, language }, execute);
    };
    this.failures.delete(key);
    this.asking.set(key, { token, wish, ...(change && { change }) });
    const mine = () => this.asking.get(key)?.token === token;
    void ask().then(icons => { if (mine()) this.desk.add(scope, { id: randomUUID(), wish, ...(change && { change }), icons, usage }); })
      .catch(reason => { if (mine()) this.failures.set(key, reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (mine()) this.asking.delete(key); });
  }

  /** What the agent of one card gets, and what is still missing there. */
  async card(call: CardCreationsCall): Promise<CardCreations> {
    const scope = this.checked(call), { cardId, change: asked } = call, { remote, owner } = this.parts, { projectId, team } = scope, needId = asked?.action === 'addNeed' ? randomUUID() : undefined;
    const change = !asked ? undefined : asked.action === 'addNeed' ? { action: asked.action, needId: needId!, cardId, kind: asked.kind, name: asked.name, wait: asked.wait }
      : asked.action === 'hangCreation' ? { action: asked.action, creationId: asked.creationId, cardId, on: asked.on, ...(asked.needId !== undefined && { needId: asked.needId }) }
        : asked.action === 'changeNeed' ? { action: asked.action, needId: asked.needId, wait: asked.wait } : { action: 'removeNeed' as const, needId: asked.needId };
    const only = (collection: readonly Creation[], needs: readonly CardNeed[]) => ({ items: collection.flatMap(({ cards, mine: _, ...item }) => cards.includes(cardId) ? [item] : []), needs: needs.filter(need => need.cardId === cardId), ...(needId && { needId }) });
    if (!team) {
      await owner(projectId);
      if (change) this.changeHere(projectId, change);
      const { collection, needs } = this.here(scope);
      return { may: true, ...only(collection, needs) };
    }
    const place = { projectId, ...team }, { may, items, needs } = await remote.teamCreations(place, { ...place, ...(change ?? { action: 'creations', pictures: [] }) });
    return { may, ...(!needs && { unsupported: true as const }), ...only(await this.withPictures(scope, items), needs ?? []) };
  }

  /** What the agent of a team card gets on this device, and the names of what it has to wait for. */
  async forStart(input: CreationScope & { cardId: string }, kind: AgentPreset['kind'], { look = false, asks = true }: { look?: boolean; asks?: boolean } = {}): Promise<StartMaterial & { waits: string[] }> {
    const scope = this.checked(input), place = { projectId: scope.projectId, ...scope.team! }, { cardId } = input;
    // An older team server has no collection, so nothing can hang on the card.
    const shared = await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: [] }).catch(() => null);
    const hung = shared ? (await this.withPictures(scope, shared.items)).filter(({ cards }) => cards.includes(cardId)) : [], items = [], needs = (shared?.needs ?? []).filter(need => need.cardId === cardId);
    for (const { id, kind: sort, name, svg, file } of hung) items.push({ id, kind: sort, name, ...(file ? { file, path: this.files.path(scope, id, file) } : svg && { svg, png: await this.picture(scope, id, svg) }) });
    const report = asks && shared?.needs && leavesFinalMessage(kind, 'one-shot') ? 'message' as const : null;
    return { ...startCreations(this.parts.store, cardId, { items, needs, used: Boolean(report && (shared!.items.length || shared!.needs!.length)) }, kind, { look, report }), waits: needs.filter(({ wait, creationId }) => wait && !creationId).map(({ name }) => name) };
  }

  /** After a run on a team card. What it says about missing things is no reason for the run to fail. */
  async ran(input: CreationScope & { cardId: string }, { found, built }: { found: FoundNeed[]; built: BuiltNeed[] }): Promise<void> {
    if (!found.length && !built.length) return;
    try { const { projectId, team } = this.checked(input), place = { projectId, ...team! }; await this.parts.remote.teamCreations(place, { ...place, action: 'reportNeeds', cardId: input.cardId, found, built }); } catch { /* The card still says what was missing before. */ }
  }

  async file(call: CreationFileCall): Promise<{ name: string; bytes: Buffer }> {
    const scope = this.checked(call), shared = this.known.get(keyOf(scope)) ?? await this.shared(scope);
    if (call.format === 'file') {
      const { item, path } = this.own(scope, shared, String(call.creationId));
      return { name: `${fileName(item.name, item.kind)}.${fileEnding(item.file!.file)}`, bytes: await readFile(path) };
    }
    const { name, svg } = this.drawing(scope, shared, String(call.creationId));
    return call.format === 'svg' ? { name: `${fileName(name)}.svg`, bytes: Buffer.from(svg) } : { name: `${fileName(name)}.png`, bytes: await this.parts.raster(svg, ICON_SIDE) };
  }

  private own(scope: CreationScope, shared: Shared, id: string): { item: Creation; path: string } {
    const item = shared.collection.find(kept => kept.id === id);
    if (!item?.file) throw new Error(CREATION_GONE);
    const path = this.files.path(scope, id, item.file);
    if (!path) throw new Error(ELSEWHERE);
    return { item, path };
  }

  /** A picture to look at or a sound to listen to. Nothing for a model and for what lies on another device. */
  async content(call: CreationScope & { creationId: string }): Promise<{ type: string; bytes: Uint8Array } | null> {
    const scope = this.checked(call), item = (this.known.get(keyOf(scope)) ?? await this.shared(scope)).collection.find(({ id }) => id === call.creationId) ?? (await this.shared(scope)).collection.find(({ id }) => id === call.creationId);
    const path = item?.file && this.files.path(scope, item.id, item.file), type = item?.file && types[fileEnding(item.file.file)];
    return path && type ? { type, bytes: await readFile(path) } : null;
  }

  /** The person chose this file. It joins the collection, and with a card it hangs there right away. */
  async addFile(call: AddCreationFileCall, path: string): Promise<{ creationId: string }> {
    const scope = this.checked(call), shared = await this.shared(scope), { cardId, needId } = call;
    if (call.creationId !== undefined) {
      const kept = shared.collection.find(({ id }) => id === call.creationId), read = await readOwnFile(path);
      if (!kept?.file) throw new Error(CREATION_GONE);
      if (kept.file.sha256 !== read.file.sha256) throw new Error('Das ist eine andere Datei als die in der Sammlung.');
      await this.files.keep(scope, kept.id, { ...read, file: kept.file });
      return { creationId: kept.id };
    }
    const drawn = fileEnding(path) === 'svg' ? await readDrawing(path) : undefined, read = drawn ? undefined : await readOwnFile(path), kind = read?.kind ?? 'icon', creationId = randomUUID();
    if (call.kind !== undefined && !fitsNeed(call.kind, kind)) throw new Error(NEED_OTHER);
    const said = call.name?.trim() || path.split(/[\\/]/).at(-1)!.replace(/\.[^.]*$/, '').replace(/[\s_]+/g, ' ').trim() || fileName('', kind), name = clip(said, CREATION_NAME);
    await this.change(scope, shared, drawn ? { action: 'keepCreation', creationId, kind: 'icon', name, svg: drawn } : { action: 'keepCreation', creationId, kind: read!.kind, name, file: read!.file });
    try {
      if (read) await this.files.keep(scope, creationId, read);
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
