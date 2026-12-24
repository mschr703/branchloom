import { agentOfCard, columnAgent, type CardAgent } from '../shared/card-agent-choice';
import type { CodexModel } from '../shared/codex-models';
import { agentLevels } from '../shared/column-settings';
import type { AgentPreset, ColumnEffort, ProjectSnapshot, SessionState } from '../shared/types';
import { codexModels } from './codex-manager-efforts';
import { cut, modelText } from './project-board-context';
import type { StudioStore } from './store';

/** Cited for a statement about agents, models, levels or counted runs. */
export const AGENTS_SOURCE = 'agents';
const MAX_NAME = 60;
const MAX_AGENTS = 20;
const MAX_MODELS = 20;
/** Older runs say little about the models of today. */
const MAX_RUNS = 500;
const MAX_RUN_GROUPS = 15;

/** Without `model` or `level` nothing is set, and only the program knows its own default. */
interface AgentSetting { agent?: string; program?: AgentPreset['kind']; model?: string; modelFrom?: 'profile'; level?: ColumnEffort }
interface ColumnAgentRow extends AgentSetting { column: string; problem?: CardAgent['problem'] & string; starts?: 'only by hand' | 'when a card arrives'; /** Active cards with an agent of their own. */ ownCards?: number }
interface RunRow extends AgentSetting { finished?: number; failed?: number; stopped?: number; /** Median of the finished runs that worked alone. */ minutes?: number; last: string }
export interface AgentContext {
  columns: ColumnAgentRow[];
  manager?: AgentSetting;
  available?: (AgentSetting & { levels?: readonly ColumnEffort[] })[];
  models?: { model: string; levels: readonly ColumnEffort[] }[];
  runs?: RunRow[];
}

const subject = /(?<!\p{L})(?:\p{L}*(?:agent|modell|denkstufe|spaltenprofil)\p{L}*|models?|stufen?|efforts?|reasoning|thinking|codex|claude|gemini|antigravity|opus|sonnet|haiku|gpt\p{L}*|modèles?|niveaux?|réflexion|модел\p{L}*|агент\p{L}*|уров\p{L}*|рассужд\p{L}*)(?!\p{L})|模型|智能体|推理|强度/iu;
export const mentionsAgents = (texts: readonly string[]) => texts.some(text => subject.test(text));

/** A person can write anything into a profile. What looks like a path or a secret stays here. */
export const modelName = (value: string | null | undefined) => {
  const text = value && modelText(value);
  return text ? cut(text, MAX_NAME) : undefined;
};
const setting = (agent: string | undefined, program: AgentPreset['kind'] | undefined, model: string | null | undefined, level: ColumnEffort | null | undefined, inherited = false): AgentSetting => {
  const [shown, id] = [modelName(agent), modelName(model)];
  return { ...(shown && { agent: shown }), ...(program && { program }), ...(id && { model: id, ...(inherited && { modelFrom: 'profile' as const }) }), ...(level && { level }) };
};
const described = ({ agent, model, effort }: CardAgent, own: string | null | undefined) => setting(agent?.name, agent?.kind, model, effort, !own);

export const runEnd = (state: SessionState, exitCode: number | null) => state === 'stopped' ? 'stopped' as const : state === 'exited' && exitCode === 0 ? 'finished' as const : 'failed' as const;

function countedRuns(store: StudioStore, projectId: string): RunRow[] {
  const rows = store.db.prepare(`SELECT e.agent_name AS agent, e.agent_kind AS kind, e.mode, e.configured_model AS model, e.configured_effort AS effort,
      s.state, s.exit_code AS exitCode, s.started_at AS startedAt, s.ended_at AS endedAt
    FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
    WHERE s.project_id = ? AND s.state <> 'running' ORDER BY s.started_at DESC LIMIT ?`).all(projectId, MAX_RUNS) as
    { agent: string; kind: AgentPreset['kind']; mode: string; model: string | null; effort: ColumnEffort | null; state: SessionState; exitCode: number | null; startedAt: string; endedAt: string | null }[];
  const groups = new Map<string, { row: RunRow; count: number; minutes: number[] }>();
  for (const run of rows) {
    const key = JSON.stringify([run.agent, run.kind, run.model, run.effort]);
    const group = groups.get(key) ?? { row: { ...setting(run.agent, run.kind, run.model, run.effort), last: run.startedAt.slice(0, 10) }, count: 0, minutes: [] };
    const end = runEnd(run.state, run.exitCode);
    group.row[end] = (group.row[end] ?? 0) + 1;
    group.count++;
    // A person at the terminal decides how long a run stays open.
    if (end === 'finished' && run.mode === 'one-shot' && run.endedAt) group.minutes.push((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 60_000);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, MAX_RUN_GROUPS).map(({ row: { last, ...row }, minutes }) => {
    const median = minutes.sort((a, b) => a - b)[Math.floor((minutes.length - 1) / 2)];
    return { ...row, ...(median !== undefined && { minutes: Math.max(1, Math.round(median)) }), last };
  });
}

/** Settings of this device and what this project recorded about them. Commands, arguments and paths never belong here. */
export function agentContext(store: StudioStore, snapshot: ProjectSnapshot, asked: boolean, models: () => CodexModel[] = codexModels): AgentContext | undefined {
  const own = new Map<string, number>();
  for (const card of snapshot.cards) if (!card.archivedAt && agentOfCard(snapshot, card)?.source === 'card') own.set(card.columnId, (own.get(card.columnId) ?? 0) + 1);
  const columns = snapshot.columns.flatMap((column): ColumnAgentRow[] => {
    const current = columnAgent(column, snapshot.agents), ownCards = own.get(column.id);
    return current || ownCards ? [{ column: modelName(column.name) ?? '', ...(current && { ...described(current, column.model), ...(current.problem ? { problem: current.problem } : { starts: column.autoStart ? 'when a card arrives' as const : 'only by hand' as const }) }), ...(ownCards && { ownCards }) }] : [];
  });
  if (!asked) return columns.length ? { columns } : undefined;
  const { agentId, model, effort } = store.workflowAgentSettings();
  const manager = snapshot.agents.find(agent => agent.id === agentId);
  const enabled = snapshot.agents.filter(agent => agent.enabled).slice(0, MAX_AGENTS);
  const offered = enabled.some(agent => agent.kind === 'codex') ? models().filter(item => !item.hidden).slice(0, MAX_MODELS) : [];
  const runs = countedRuns(store, snapshot.project.id);
  return { columns, ...(manager && { manager: setting(manager.name, manager.kind, model ?? manager.model, effort, !model) }),
    available: enabled.map(agent => ({ ...setting(agent.name, agent.kind, agent.model, null), ...(agent.kind !== 'codex' && { levels: agentLevels(agent.kind) }) })),
    ...(offered.length && { models: offered.map(({ id, efforts }) => ({ model: id, levels: efforts })) }), ...(runs.length && { runs }) };
}

export function agentsPrompt(context: AgentContext): string[] {
  return ['Agents names the agent of each column that has one, with its program, model and level. Without model or level nothing is set, and the program uses its own default, which is not known here. modelFrom profile means that the model comes from the agent profile and not from the column. problem says why an agent cannot start. starts says whether a card that arrives in the column starts it. An agent that starts only by hand does nothing by itself and is no reason against a column. ownCards counts cards with an agent of their own.' +
      ` A column that is not listed has no agent. Cite "${AGENTS_SOURCE}" for a statement about agents, models, levels or runs.` + (context.available ? ' manager is the agent that answers here. available lists the enabled agents of this device and the levels their program takes. models lists what Codex offers on this device, with the levels of each model. What other programs offer is not known. ' +
        'runs counts ended runs of this project by agent, model and level. finished only means that the program ended normally. It says nothing about the quality of the result. minutes is the median of finished runs that worked alone.' : ''),
    ...(context.available ? ['When the person wants to know which agent, model or level fits, go through the columns that have an agent, one short paragraph each that begins with the name of the column. Say what is set now, whether you would keep or change it, why, and how sure you are. Base the reason on the work in that column, its cards and the runs. A handful of runs proves nothing. When nothing supports a choice, leave it open and say what is missing. ' +
      'Suggest only agents, models and levels from Agents. What you know about a model beyond that is general knowledge, so say so. You cannot change a setting. The person does that on the board with the pencil at the column.'] : []),
    `Agents: ${JSON.stringify(context)}`];
}
