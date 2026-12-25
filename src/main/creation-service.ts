import { randomUUID } from 'node:crypto';
import { CREATION_GONE, CREATION_WORDS, creationLine, CREATIONS_AT_ONCE, type CardCreations, type CardCreationsCall, type Creation, type CreationCall, type CreationChange, type CreationFileCall, type CreationScope, type CreationsView,
  type Drawing } from '../shared/creations';
import { ICON_SIDE } from '../shared/icon-svg';
import { styleBrief } from '../shared/project-style';
import type { AgentPreset } from '../shared/types';
import type { AdvisoryUsage } from '../shared/usage';
import { canAdvise } from './advice-call';
import { conversationProfile } from './conversation-agent';
import { CreationDesk } from './creation-desk';
import type { StartPictures } from './card-feedback';
import { fileName, startCreations } from './creation-files';
import { cardCreations, changeCreations, creationPictures, projectCreations } from './creations';
import { checkedRules, designGuide } from './design-guide';
import { askForIcons, NO_DRAWING_AGENT } from './icon-proposal';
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
}
type Shared = Pick<CreationsView, 'projectId' | 'may' | 'paused' | 'unsupported' | 'collection'> & { name: string; rules: string; style: string };
type Asking = { token: symbol; wish: string; change?: string };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DRAWING = 'Der Agent zeichnet gerade.', OLDER = 'Der Teamserver kennt diese Sammlung noch nicht. Speichere das Icon so lange als Datei.', DENIED = 'Dafür fehlt dir das Recht in diesem Projekt.';
/** So many of the newest icons show the agent what a new one has to go with, as long as they are short. */
const SET = 2, SET_LENGTH = 5_000;
const keyOf = ({ projectId, team }: CreationScope) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);

/** From a few words to an icon that the project keeps. Suggestions stay on this device until the person chooses one. */
export class CreationService {
  private readonly desk: CreationDesk;
  /** Questions on their way. Whoever calls one off does not get its late answer. */
  private readonly asking = new Map<string, Asking>();
  private readonly failures = new Map<string, string>();
  private readonly making = new Map<string, Promise<Buffer | null>>();
  /** What was there when the question went off. Looking after it needs no team server. */
  private readonly known = new Map<string, Shared>();

  constructor(private readonly parts: CreationParts) { this.desk = new CreationDesk(parts.store); }

  private checked(scope: CreationScope): CreationScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  private async shared(scope: CreationScope, change?: CreationChange): Promise<Shared> {
    const { store, owner } = this.parts, { projectId, team } = scope;
    if (team) return this.fromTeam(scope, team, change);
    await owner(projectId);
    if (change) changeCreations(store, projectId, change);
    const { approved, workspaceId } = designGuide(store, projectId), items = projectCreations(store, projectId), pictures = new Map(creationPictures(store, projectId, items.map(({ id }) => id)).map(({ id, svg }) => [id, svg]));
    this.desk.keepOnly(scope, items.map(({ id }) => id));
    const names = store.db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck();
    const collection = items.map(({ memberId, ...item }): Creation => { const by = memberId && names.get(memberId) as string | undefined; return { ...item, svg: pictures.get(item.id)!, ...(by && { by }), mine: true }; });
    // A colleague may have hung one on a card while this window was closed.
    void (async () => { for (const { id, svg, cards } of collection) if (cards.length) await this.picture(scope, id, svg!); })();
    return this.remember(scope, { projectId, may: true, paused: projectPauseRequested(store, projectId), name: store.project(projectId).name, style: styleContext(store, projectId),
      rules: approved?.workspaceId === workspaceId && approved ? checkedRules(approved).text : '', collection });
  }

  private async fromTeam(scope: CreationScope, team: NonNullable<CreationScope['team']>, change?: CreationChange): Promise<Shared> {
    const { remote } = this.parts, { projectId } = scope, place = { projectId, ...team }, snapshot = await remote.teamStyle(place);
    const about = { projectId, paused: snapshot.paused, name: snapshot.projectName, rules: snapshot.approved?.text ?? '', style: snapshot.style?.card ? styleBrief(snapshot.style.card) : '' };
    if (!snapshot.creations) {
      if (change) throw new Error(OLDER);
      return this.remember(scope, { ...about, may: false, unsupported: true, collection: [] });
    }
    const { may, items } = await remote.teamCreations(place, { ...place, ...(change ?? { action: 'creations', pictures: [] }) });
    if (change?.action === 'keepCreation') this.desk.copy(scope, change.creationId, change.svg);
    return this.remember(scope, { ...about, may, collection: await this.withPictures(scope, items) });
  }

  /** Asks the team server only for pictures that are not here yet. A picture never changes. */
  private async withPictures(scope: CreationScope, items: readonly Creation[]): Promise<Creation[]> {
    const place = { projectId: scope.projectId, ...scope.team! }, { desk } = this;
    desk.keepOnly(scope, items.map(({ id }) => id));
    const here = desk.copies(scope), missing = items.filter(({ id }) => !here.has(id)).map(({ id }) => id);
    try {
      for (let from = 0; from < missing.length; from += CREATIONS_AT_ONCE)
        for (const { id, svg } of (await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: missing.slice(from, from + CREATIONS_AT_ONCE) })).pictures) { desk.copy(scope, id, svg); here.set(id, svg); }
    } catch { /* The names stay, and the next look asks again. */ }
    return items.map(item => { const svg = here.get(item.id); return { ...item, ...(svg && { svg }) }; });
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
      case 'hangCreation': return this.view(scope, await this.change(scope, shared, { action: call.action, creationId: call.creationId, cardId: call.cardId, on: call.on }));
      default: throw new Error('Ungültige Sammlung.');
    }
  }

  private async change(scope: CreationScope, { unsupported, may }: Shared, change: CreationChange): Promise<Shared> {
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

  /** What hangs on one card. With a name it is taken off there. */
  async card(call: CardCreationsCall): Promise<CardCreations> {
    const scope = this.checked(call), { cardId, creationId } = call, { store, remote, owner } = this.parts, { projectId, team } = scope;
    const change = creationId === undefined ? undefined : { action: 'hangCreation' as const, creationId, cardId, on: false };
    if (!team) {
      await owner(projectId);
      if (change) changeCreations(store, projectId, change);
      return { may: true, items: cardCreations(store, cardId) };
    }
    const place = { projectId, ...team }, { may, items } = await remote.teamCreations(place, { ...place, ...(change ?? { action: 'creations', pictures: [] }) });
    const here = await this.withPictures(scope, items);
    return { may, items: here.flatMap(({ id, name, svg, cards }) => svg && cards.includes(cardId) ? [{ id, name, svg }] : []) };
  }

  /** What the agent of a team card gets on this device. */
  async forStart(input: CreationScope & { cardId: string }, kind: AgentPreset['kind'], look = false): Promise<StartPictures> {
    const scope = this.checked(input), place = { projectId: scope.projectId, ...scope.team! }, { cardId } = input;
    // An older team server has no collection, so nothing can hang on the card.
    const shared = await this.parts.remote.teamCreations(place, { ...place, action: 'creations', pictures: [] }).catch(() => null);
    const hung = shared ? (await this.withPictures(scope, shared.items)).filter(({ cards }) => cards.includes(cardId)) : [], items = [];
    for (const { id, name, svg } of hung) if (svg) items.push({ id, name, svg, png: await this.picture(scope, id, svg) });
    return startCreations(this.parts.store, cardId, items, kind, { look, absent: hung.length - items.length });
  }

  async file(call: CreationFileCall): Promise<{ name: string; bytes: Buffer }> {
    const scope = this.checked(call), { name, svg } = this.drawing(scope, this.known.get(keyOf(scope)) ?? await this.shared(scope), String(call.creationId));
    return call.format === 'svg' ? { name: `${fileName(name)}.svg`, bytes: Buffer.from(svg) } : { name: `${fileName(name)}.png`, bytes: await this.parts.raster(svg, ICON_SIDE) };
  }
}
