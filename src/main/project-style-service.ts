import { checkedStyleCard, emptyStyle, saysSomething, type CardStyleCall, type CardStyleView, type ProjectStyleView, type SharedStyle, type StyleCall, type StyleCard, type StyleDecision,
  type StyleScope } from '../shared/project-style';
import type { AdvisoryUsage } from '../shared/usage';
import { canAdvise } from './advice-call';
import { conversationProfile, requireDesignLevel } from './conversation-agent';
import { checkedRules, designGuide } from './design-guide';
import { readProjectReadmeContext } from './project-context';
import { PROJECT_PAUSE_MESSAGE, projectPauseRequested } from './project-pause';
import { cardStyle, decideProjectStyle, projectStyle, safeStyleCard, setCardStyle } from './project-style';
import type { StudioStore } from './store';
import { StyleDesks } from './style-desk';
import { askForStyle, NO_STYLE_AGENT } from './style-proposal';
import type { TeamRemoteClient } from './team-remote-client';
import { executePlanner, type PlannerExecutor } from './workflow-planner';

export interface StyleParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'teamStyle'>;
  /** Refuses a project of this device that belongs to another account. */
  owner(projectId: string): Promise<unknown>;
  execute?: PlannerExecutor;
}
type Shared = Omit<ProjectStyleView, 'desk'> & { decides: boolean; name: string; rules: string; readme?: string };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const WRITING = 'Der Design-Agent schreibt gerade an der Stilkarte.';
const keyOf = ({ projectId, team }: StyleScope) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);

/** The style of a project from the first picture to the word that it counts. Pictures and drafts stay on this device. */
export class ProjectStyleService {
  private readonly desks: StyleDesks;
  /** Questions on their way. Whoever calls one off does not get its late answer. */
  private readonly asking = new Map<string, symbol>();
  private readonly failures = new Map<string, string>();
  /** What the team server last said. Work on the draft goes on without it. */
  private readonly known = new Map<string, Shared>();

  constructor(private readonly parts: StyleParts) { this.desks = new StyleDesks(parts.store); }

  private checked(scope: StyleScope): StyleScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  private async shared(scope: StyleScope, change?: StyleDecision): Promise<Shared> {
    const { store, remote, owner } = this.parts, { projectId, team } = scope;
    if (team) {
      const place = { projectId, ...team }, snapshot = await remote.teamStyle(place, change && { ...place, ...change }), style: SharedStyle | undefined = snapshot.style;
      const shared: Shared = { projectId, workspaceId: team.workspaceId, revision: style?.revision ?? 0, approved: style?.card ?? null, ...(!style && { unsupported: true as const }), paused: snapshot.paused,
        decides: snapshot.ownerGuide !== undefined, name: snapshot.projectName, rules: snapshot.approved?.text ?? '' };
      this.known.set(keyOf(scope), shared);
      return shared;
    }
    await owner(projectId);
    const { revision, card, waiting } = change ? decideProjectStyle(store, { projectId, ...change }) : projectStyle(store, projectId), { name, path } = store.project(projectId);
    const { approved, workspaceId } = designGuide(store, projectId);
    return { projectId, workspaceId, revision, approved: card, ...(waiting && { waiting: true as const }), paused: projectPauseRequested(store, projectId), decides: true, name,
      rules: approved?.workspaceId === workspaceId && approved ? checkedRules(approved).text : '', get readme() { return readProjectReadmeContext(path); } };
  }

  private view(scope: StyleScope, { decides, name: _, rules: __, readme: ___, ...shared }: Shared): ProjectStyleView {
    return { ...shared, desk: decides ? this.desk(scope, shared.approved) : null };
  }

  private desk(scope: StyleScope, approved: ProjectStyleView['approved']): NonNullable<ProjectStyleView['desk']> {
    const saved = this.desks.read(scope), failure = this.failures.get(keyOf(scope));
    return { card: saved?.card ?? (approved ? checkedStyleCard(approved) : emptyStyle()), pictures: this.desks.pictures(scope), asking: this.asking.has(keyOf(scope)), ...(failure && { failure }),
      unknown: saved?.unknown ?? [], undo: saved?.undo ?? false, ...(saved?.usage && { usage: saved.usage }) };
  }

  async handle(call: StyleCall): Promise<ProjectStyleView> {
    const scope = this.checked(call), key = keyOf(scope), { desks } = this;
    // The window looks every second while the agent writes. Until then nothing else can be decided here.
    const shared = ((this.asking.has(key) || !['read', 'propose', 'use', 'stop'].includes(call.action)) && this.known.get(key)) || await this.shared(scope);
    if (call.action === 'read') return this.view(scope, shared);
    if (!shared.decides) throw new Error('Den Stil legt der Owner fest.');
    if (call.action === 'cancel') { this.asking.delete(key); return this.view(scope, shared); }
    if (this.asking.has(key)) throw new Error(WRITING);
    if (call.action === 'propose') { this.propose(scope, shared, call.language); return this.view(scope, shared); }
    this.failures.delete(key);
    switch (call.action) {
      case 'save': desks.save(scope, call.card); break;
      case 'addPicture': desks.addPicture(scope, call.bytes, call.colours); break;
      case 'removePicture': desks.removePicture(scope, call.pictureId); break;
      case 'undo': desks.undo(scope); break;
      case 'use': {
        const card = safeStyleCard(call.card);
        if (!saysSomething(card)) throw new Error('Die Stilkarte ist noch leer.');
        const next = await this.shared(scope, { action: 'useStyle', expectedRevision: call.expectedRevision, card });
        desks.settle(scope, card);
        return this.view(scope, next);
      }
      case 'stop': {
        // What was chosen stays as a draft, so that nobody has to write it again.
        if (shared.approved && !desks.read(scope)) desks.save(scope, shared.approved);
        const next = await this.shared(scope, { action: 'stopStyle', expectedRevision: call.expectedRevision });
        return this.view(scope, next);
      }
      default: throw new Error('Ungültige Stilkarte.');
    }
    return this.view(scope, shared);
  }

  private propose(scope: StyleScope, shared: Shared, language: string): void {
    const { store, execute } = this.parts, key = keyOf(scope), { card, pictures } = this.desk(scope, shared.approved);
    if (shared.paused) throw new Error(PROJECT_PAUSE_MESSAGE);
    if (!pictures.length && !card.examples.length && !saysSomething(card)) throw new Error('Zieh zuerst ein Bild hinein oder nenne ein Vorbild.');
    const role = { role: 'design' as const, projectId: scope.projectId, team: scope.team };
    const { settings, overrideId } = conversationProfile(store, role);
    const agent = settings.agentId ? store.agent(settings.agentId) : null;
    if (!agent || !canAdvise(agent)) throw new Error(NO_STYLE_AGENT);
    if (overrideId) requireDesignLevel(agent, settings);
    const before: StyleCard = safeStyleCard(card), usage: AdvisoryUsage = { name: agent.name, kind: agent.kind, role: 'design' }, token = Symbol(key);
    this.failures.delete(key);
    this.asking.set(key, token);
    const mine = () => this.asking.get(key) === token;
    const checkRole = () => {
      if (!mine() || JSON.stringify(settings) !== JSON.stringify(conversationProfile(store, role).settings) ||
        JSON.stringify(agent) !== JSON.stringify(store.agent(agent.id)))
        throw new Error('Der Designagent wurde geändert. Bitte frage erneut.');
    };
    void askForStyle({ project: { name: shared.name, rules: shared.rules, readme: shared.readme }, card: before, agent, settings, language,
      pictures: pictures.map(({ id, colours }) => ({ bytes: this.desks.pictureBytes(scope, id), colours })) }, call => {
        checkRole();
        return (execute ?? executePlanner)(call);
      })
      .then(answer => {
        if (!mine()) return;
        checkRole();
        this.desks.propose(scope, before, answer.card, answer.unknown, usage);
      })
      .catch(reason => { if (mine()) this.failures.set(key, reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (mine()) this.asking.delete(key); });
  }

  picture(input: StyleScope & { pictureId: string }): Buffer { return this.desks.pictureBytes(this.checked(input), String(input.pictureId)); }

  /** The small line at a card. With `on` it is switched for this card alone. */
  async card(call: CardStyleCall): Promise<CardStyleView> {
    const { projectId, team } = this.checked(call), { cardId, on } = call, { store, remote, owner } = this.parts;
    if (team) {
      const place = { projectId, ...team }, { style } = await remote.teamStyle(place, on === undefined ? undefined : { ...place, action: 'cardStyle', cardId, on });
      return { style: style?.card ?? null, on: !style?.off.includes(cardId) };
    }
    await owner(projectId);
    if (store.card(cardId).projectId !== projectId) throw new Error('Card not found');
    if (on !== undefined) setCardStyle(store, cardId, on);
    return cardStyle(store, cardId);
  }
}
