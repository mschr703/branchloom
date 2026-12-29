import { randomUUID } from 'node:crypto';
import { agentPost, readAgentAnswer, RUN_CUT_OFF, troubleText, withProof, type PostTrouble, type RunEndKind } from '../shared/agent-post';
import { readCards, readManagerPost, withCards } from '../shared/manager-post';
import { chatAgentErrors as errors, type TeamChatAgentRequest, type TeamChatAgentScope, type TeamChatAgentView } from '../shared/team-chat-agent';
import type { Standstill } from '../shared/standstill';
import type { TeamCheckScope } from '../shared/team-card-check';
import type { TeamProjectMessage } from '../shared/team-project-discussion';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import { POINTS_GONE } from './design-automation';
import type { RunSign } from './open-commands';
import { holdsUp } from './standstills';
import type { StudioStore } from './store';
import type { MemberRunNote } from './team-member-run-notes';
import type { ChatReport, TeamMemberWorkerResult } from './team-member-worker';
import type { TeamRemoteClient } from './team-remote-client';
import type { EarlierWork, MemberRework } from './team-rework';
import { forgetTeamStandstill, installTeamStandstills, keepTeamStandstill } from './team-standstills';

type Remote = Pick<TeamRemoteClient, 'discussionPage' | 'projectMembers' | 'postProjectMessage'>;
interface Profile { agentId: string; model?: string; effort?: ColumnEffort }
type Launch = (start: Profile & { workspaceId: string; projectId: string; cardId: string; expectedMemberId: string; expectedRevision: number }, rework: MemberRework) => Promise<Pick<TeamMemberWorkerResult, 'startError'> | void>;
export interface ChatRunEnd extends TeamChatAgentScope {
  cardId: string; title: string; agent: AgentPreset; profile: Profile;
  result: Pick<TeamMemberWorkerResult, 'runId' | 'state'>; report: ChatReport | null;
  /** Work in an own repository may have readers without access to it. */
  repository: boolean;
}
interface Row {
  run_id: string; workspace_id: string; project_id: string; member_id: string; card_id: string; title: string; agent: string; agent_id: string; model: string | null; effort: ColumnEffort | null;
  kind: RunEndKind; text: string; repository: 0 | 1; shared: 0 | 1; mutation_id: string; ended_at: number; state: 'new' | 'posted' | 'dropped'; answered: 0 | 1;
}

/** What this device can see of a run while it goes on. */
export interface RunLook { output: string; sign: RunSign | null }
export interface WatchedRun extends TeamChatAgentScope { runId: string; cardId: string; title: string; agent: string }
interface Watched extends WatchedRun {
  look: () => RunLook; begun: string;
  /** How often the chat already heard that this run was silent. */
  earlier: number;
  told?: { found: Standstill; key: string; posted: boolean };
  /** The same words go out under the same number, so a lost answer does not repeat them. */
  sent?: { body: string; mutationId: string };
}

/** A message about a run from yesterday would only confuse. */
const POST_AGE = 86_400_000, KEEP = 30 * 86_400_000;
/** The computer slept if nothing looked for so long. */
const GAP = 3 * 60_000, MINUTE = 60_000;
const refused = (reason: unknown) => reason instanceof Error && /\(HTTP (?:400|404|409|413|422)\)/.test(reason.message);
const textOf = (message: TeamProjectMessage) => message.protectedBody ?? message.body;

/** Says in the team chat how the agents of this device got on with cards from there, and lets them go on with an answer. */
export class TeamChatAgent {
  private timer?: ReturnType<typeof setInterval>;
  private readonly posting = new Set<string>();
  private readonly going = new Set<string>();
  private readonly watched = new Map<string, Watched>();
  private awake: number;
  private looked: number;
  private noticing = false;

  constructor(private readonly store: StudioStore, private readonly remote: Remote,
    private readonly handover: (scope: TeamCheckScope, runId: string) => Promise<{ revision: number; from: EarlierWork; now: string | undefined }>,
    private readonly launch: Launch, private readonly now = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS team_chat_agent_runs (
      run_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, member_id TEXT NOT NULL, card_id TEXT NOT NULL, title TEXT NOT NULL,
      agent TEXT NOT NULL, agent_id TEXT NOT NULL, model TEXT, effort TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, repository INTEGER NOT NULL, shared INTEGER NOT NULL DEFAULT 0,
      mutation_id TEXT NOT NULL, ended_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'new', answered INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS team_chat_agent_runs_card ON team_chat_agent_runs(card_id, ended_at DESC);`);
    store.db.prepare('DELETE FROM team_chat_agent_runs WHERE ended_at < ?').run(now() - KEEP);
    installTeamStandstills(store.db);
    this.awake = this.looked = now();
  }

  /** Messages that could not be sent wait here, also over a restart. */
  start(everyMs = 10_000) {
    this.timer ??= setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }

  /** The title of a card that the manager named in the general channel. Only of such cards does the chat hear how it went. */
  async concerns({ workspaceId, projectId, memberId }: TeamChatAgentScope, cardId: string): Promise<string | null> {
    try {
      const { messages } = await this.remote.discussionPage({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null }, true);
      const named = messages.flatMap(message => { const post = readManagerPost(message.body); return post ? readCards(post.text).cards : []; });
      return named.reverse().find(card => cardId.startsWith(card.id))?.title ?? null;
    } catch { return null; }
  }

  /** The run is over. What the chat hears is saved first, so neither a lost connection nor a restart swallows it. */
  ended({ result, report, agent, ...run }: ChatRunEnd): RunEndKind {
    const kind: RunEndKind = result.state === 'failed' ? 'failed' : report?.question ? 'question' : 'done';
    this.save({ ...run, agent: agent.name, runId: result.runId }, kind, kind === 'question' ? report!.question! : kind === 'done' ? withProof(report?.result ?? '', report?.points ?? []) : '');
    return kind;
  }

  /** Branchloom was closed in the middle of the run and only now told the team. */
  cutOff({ chat, workspaceId, projectId, cardId, actorId, runId }: MemberRunNote): void {
    if (chat) this.save({ workspaceId, projectId, cardId, runId, memberId: actorId, title: chat.title, agent: chat.agent, profile: chat, repository: chat.repository }, 'failed', RUN_CUT_OFF);
  }

  private save({ workspaceId, projectId, memberId, cardId, runId, title, agent, profile, repository }: Omit<ChatRunEnd, 'result' | 'report' | 'agent'> & { runId: string; agent: string }, kind: RunEndKind, text: string) {
    this.store.db.prepare(`INSERT INTO team_chat_agent_runs(run_id, workspace_id, project_id, member_id, card_id, title, agent, agent_id, model, effort, kind, text, repository, mutation_id, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(run_id) DO NOTHING`).run(runId, workspaceId, projectId, memberId, cardId, title,
      agent, profile.agentId, profile.model ?? null, profile.effort ?? null, kind, text, Number(repository), randomUUID(), this.now());
    void this.tick();
  }

  /** As long as the run goes on, the chat hears when nothing shows that it gets anywhere. It is only told, never stopped. */
  watch(run: WatchedRun, look: () => RunLook): () => void {
    const watched: Watched = { ...run, look, begun: new Date(this.now()).toISOString(), earlier: 0 };
    this.watched.set(run.runId, watched);
    return () => { if (this.watched.get(run.runId) === watched) this.watched.delete(run.runId); this.settle(run.runId); };
  }
  private settle(runId: string) { if (this.store.db.open) forgetTeamStandstill(this.store.db, runId); }

  private async notice(): Promise<void> {
    const now = this.now();
    if (now - this.looked > GAP) this.awake = now;
    this.looked = now;
    await Promise.all([...this.watched.values()].map(run => this.noticeOne(run, now)));
  }
  private async noticeOne(run: Watched, now: number): Promise<void> {
    const { output, sign } = run.look(), found = holdsUp({ output, sign, at: sign ? new Date(sign.at).toISOString() : run.begun, earlier: run.earlier }, { now, awake: this.awake });
    const key = found && (found.kind === 'repeat' ? found.text : found.since);
    if (run.told && run.told.key !== key) {
      if (run.told.posted) {
        this.settle(run.runId);
        if (!found && !await this.tell(run, agentPost(run.agent, 'moves', ''))) return;
        if (run.told.found.kind !== 'repeat') run.earlier++;
      }
      run.told = undefined;
    }
    if (!found || run.told?.posted) { if (found && run.told) run.told.found = found; return; }
    run.told = { found, key: key!, posted: false };
    const count = found.kind === 'repeat' ? found.times! : Math.floor((now - Date.parse(found.since)) / MINUTE);
    if (!await this.tell(run, agentPost(run.agent, 'stuck', troubleText({ kind: found.kind as PostTrouble['kind'], count }))) || !this.watched.has(run.runId)) return;
    run.told.posted = true;
    keepTeamStandstill(this.store.db, { ...run, at: new Date(now).toISOString() });
  }
  /** False if it did not get there. The next look tries again. */
  private async tell(run: Watched, words: string): Promise<boolean> {
    const body = withCards(words, [{ id: run.cardId, title: run.title }]);
    if (run.sent?.body !== body) run.sent = { body, mutationId: randomUUID() };
    try {
      await this.remote.postProjectMessage({ workspaceId: run.workspaceId, projectId: run.projectId, expectedMemberId: run.memberId, topicCardId: null, body, mutationId: run.sent.mutationId }, false);
      run.sent = undefined;
      return this.store.db.open;
    } catch (reason) { return refused(reason) && this.store.db.open; }
  }

  async tick(): Promise<void> {
    if (!this.store.db.open) return;
    if (!this.noticing) { this.noticing = true; void this.notice().finally(() => { this.noticing = false; }); }
    this.store.db.prepare("UPDATE team_chat_agent_runs SET state = 'dropped' WHERE state = 'new' AND ended_at < ?").run(this.now() - POST_AGE);
    const rows = this.store.db.prepare("SELECT * FROM team_chat_agent_runs WHERE state = 'new' ORDER BY ended_at").all() as Row[];
    for (const row of rows) {
      if (this.posting.has(row.run_id)) continue;
      this.posting.add(row.run_id);
      try { await this.post(row); } catch (reason) { if (refused(reason)) this.mark(row, 'dropped', false); } finally { this.posting.delete(row.run_id); }
    }
  }

  private mark(row: Row, state: Row['state'], shared: boolean) {
    if (this.store.db.open) this.store.db.prepare('UPDATE team_chat_agent_runs SET state = ?, shared = ? WHERE run_id = ?').run(state, Number(shared), row.run_id);
  }

  /** What an agent says rests on the description of its card. Only members who may start agents read that, so everybody else learns the fact alone. */
  private async post(row: Row) {
    const target = { workspaceId: row.workspace_id, projectId: row.project_id, expectedMemberId: row.member_id };
    const card = [{ id: row.card_id, title: row.title }], wording = (text: string) => withCards(agentPost(row.agent, row.kind, text), card);
    // The agent never writes the text of a failure.
    let everybody = row.kind === 'failed' && row.text !== '', protect = false;
    if (row.text && !everybody && !row.repository) {
      const [members, page] = await Promise.all([this.remote.projectMembers(target), this.remote.discussionPage({ ...target, topicCardId: null }, true)]);
      everybody = members.length > 0 && members.every(member => member.canStartAgent);
      protect = !everybody && page.supportsProtectedMessages === true && members.some(member => member.id === row.member_id && member.canStartAgent);
    }
    await this.remote.postProjectMessage({ ...target, mutationId: row.mutation_id, topicCardId: null,
      ...(protect ? { protectedBody: wording(row.text) } : { body: wording(everybody ? row.text : '') }) }, false);
    this.mark(row, 'posted', everybody || protect);
  }

  private latest({ workspaceId, projectId, memberId }: TeamChatAgentScope): Row[] {
    const rows = this.store.db.prepare('SELECT * FROM team_chat_agent_runs WHERE workspace_id = ? AND project_id = ? AND member_id = ? ORDER BY ended_at DESC, rowid DESC')
      .all(workspaceId, projectId, memberId) as Row[], known = new Set<string>();
    return rows.filter(row => !known.has(row.card_id) && known.add(row.card_id));
  }

  async handle(input: TeamChatAgentRequest): Promise<TeamChatAgentView> {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    if (input.action === 'continue') await this.goOn(input, input.cardId, input.messageId);
    return { runs: this.latest(input).map(row => ({ cardId: row.card_id, kind: row.kind, text: row.text, shared: row.shared === 1, waits: row.kind === 'question' && !row.answered && !this.going.has(row.run_id) })),
      stuck: [...this.watched.values()].flatMap(({ told, cardId, ...run }) => told?.posted && run.workspaceId === input.workspaceId && run.projectId === input.projectId && run.memberId === input.memberId ? [{ ...told.found, cardId }] : []) };
  }

  /** The person at this device decided that the agent goes on. The answer comes from the chat itself, not from the click. */
  private async goOn({ workspaceId, projectId, memberId }: TeamChatAgentScope, cardId: string, messageId: string) {
    const row = this.latest({ workspaceId, projectId, memberId }).find(item => item.card_id === cardId);
    if (!row || row.kind !== 'question' || row.answered || this.going.has(row.run_id)) throw Error(errors.over);
    if (!this.store.agents().some(agent => agent.id === row.agent_id && agent.enabled)) throw Error(errors.profile);
    this.going.add(row.run_id);
    try {
      const { messages } = await this.remote.discussionPage({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null }, true);
      const message = messages.find(item => item.id === messageId), answer = message && readAgentAnswer(textOf(message));
      // An answer to an earlier question of the same card does not fit this one.
      const asked = messages.findIndex(item => item.mutationId === row.mutation_id);
      if (!message || !answer || !cardId.startsWith(answer.card.id) || messages.indexOf(message) < asked) throw Error(errors.answer);
      const { revision, from, now } = await this.handover({ projectId, team: { workspaceId, expectedMemberId: memberId }, cardId }, row.run_id)
        .catch(reason => { throw reason instanceof Error && reason.message === POINTS_GONE ? Error(errors.over) : reason; });
      await new Promise<void>((begun, refuse) => {
        let acknowledged = false;
        this.launch({ workspaceId, projectId, cardId, expectedMemberId: memberId, expectedRevision: revision, agentId: row.agent_id, ...(row.model && { model: row.model }), ...(row.effort && { effort: row.effort }) },
          { points: [], runId: row.run_id, from, now, answer: { question: row.text, text: answer.text }, claimed: () => {
            this.store.db.prepare('UPDATE team_chat_agent_runs SET answered = 1 WHERE run_id = ?').run(row.run_id);
            acknowledged = true;
            begun();
          } }).then(result => {
            if (!acknowledged) refuse(Error((result && result.startError) || 'Agent nicht gestartet. Prüfe den aktuellen Lauf auf der Karte und deinen Teamzugriff.'));
          }, refuse);
      });
    } finally { this.going.delete(row.run_id); }
  }
}
