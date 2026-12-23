import type Database from 'better-sqlite3';
import { stepFollowsColumn, type CardAgentChoice } from '../shared/card-agent-choice';
import { COLUMN_EFFORTS, columnSettings } from '../shared/column-settings';
import type { AgentPreset, Column, ColumnEffort, Workflow } from '../shared/types';
import { isCardReference } from './card-reference-lock';
import type { StudioStore } from './store';

export function installCardAgentChoices(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_agent_choices (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL,
    model TEXT,
    effort TEXT,
    chosen_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS step_agent_replacements (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    step_agent_id TEXT NOT NULL
  );`);
}

const fields = 'x.agent_id AS agentId, x.model, x.effort';

export function cardAgentChoices(db: Database.Database, projectId: string): Record<string, CardAgentChoice> {
  const rows = db.prepare(`SELECT x.card_id AS cardId, ${fields} FROM card_agent_choices x JOIN cards c ON c.id = x.card_id WHERE c.project_id = ?`)
    .all(projectId) as Array<CardAgentChoice & { cardId: string }>;
  return Object.fromEntries(rows.map(({ cardId, ...choice }) => [cardId, choice]));
}

/** Team projects still follow their columns. The choice stays saved, but the other devices could not see it. */
export function cardAgentChoice(db: Database.Database, cardId: string): CardAgentChoice | null {
  return db.prepare(`SELECT ${fields} FROM card_agent_choices x JOIN cards c ON c.id = x.card_id
    WHERE x.card_id = ? AND NOT EXISTS (SELECT 1 FROM team_projects t WHERE t.project_id = c.project_id)`).get(cardId) as CardAgentChoice | undefined ?? null;
}

function checkedChoice(agent: AgentPreset, input: { model: unknown; effort: unknown }): CardAgentChoice {
  if (!agent.enabled) throw new Error(`„${agent.name}“ ist abgeschaltet. Schalte das Profil ein oder wähle ein anderes.`);
  const model = typeof input.model === 'string' ? input.model.trim() || null : null;
  if ((input.model != null && typeof input.model !== 'string') || (model && (agent.kind === 'custom' || model.length > 200 || !/^[^\s\x00-\x1f\x7f-][^\s\x00-\x1f\x7f]*$/.test(model))))
    throw new Error(`Dieses Modell geht mit „${agent.name}“ nicht.`);
  const effort = (input.effort || null) as ColumnEffort | null;
  if (effort && (!COLUMN_EFFORTS.some(item => item.value === effort) || !['codex', 'antigravity'].includes(agent.kind) || (agent.kind === 'antigravity' && effort === 'ultra')))
    throw new Error(`Diese Denkstufe geht mit „${agent.name}“ nicht.`);
  return { agentId: agent.id, model, effort };
}

/** Saves what later starts of this card use. It starts nothing and leaves a running agent alone. */
export function setCardAgentChoice(store: StudioStore, input: { projectId: string; cardId: string; choice: CardAgentChoice | null }): CardAgentChoice | null {
  if (!input || typeof input.cardId !== 'string' || typeof input.projectId !== 'string') throw new Error('Diese Karte ist nicht verfügbar.');
  return store.db.transaction(() => {
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId) throw new Error('Die Karte gehört nicht zum gewählten Projekt.');
    if (!input.choice) {
      store.db.prepare('DELETE FROM card_agent_choices WHERE card_id = ?').run(card.id);
      return null;
    }
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(card.projectId))
      throw new Error('In Teamprojekten folgt eine Karte noch dem Agenten ihrer Spalte.');
    const choice = checkedChoice(store.agent(input.choice.agentId), input.choice);
    store.db.prepare(`INSERT INTO card_agent_choices (card_id, agent_id, model, effort, chosen_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(card_id) DO UPDATE SET agent_id = excluded.agent_id, model = excluded.model, effort = excluded.effort, chosen_at = excluded.chosen_at`)
      .run(card.id, choice.agentId, choice.model, choice.effort, new Date().toISOString());
    return choice;
  }).immediate();
}

/** The fixed agent, or a reason. Another agent never takes its place silently. */
function fixedAgent(store: StudioStore, choice: CardAgentChoice): AgentPreset {
  const agent = store.agents().find(item => item.id === choice.agentId);
  if (!agent) throw new Error('Der fest gewählte Agent dieser Karte ist nicht mehr eingerichtet. Wähle an der Karte einen anderen oder „Nach Spalte“.');
  if (!agent.enabled) throw new Error(`Der fest gewählte Agent „${agent.name}“ ist abgeschaltet. Schalte ihn ein oder wähle an der Karte einen anderen oder „Nach Spalte“.`);
  return agent;
}

/** The agent that starts when this card enters the column. The choice alone never makes a column start one. */
export function agentForEntry(store: StudioStore, cardId: string, column: Column): string | null {
  return column.autoStart && store.card(cardId).columnId !== column.id && !isCardReference(store.db, cardId) ? phaseAgent(store, cardId, column) : null;
}

/** The agent of this card in this column, whoever starts it. */
export function phaseAgent(store: StudioStore, cardId: string, column: Column): string | null {
  const choice = cardAgentChoice(store.db, cardId);
  return choice ? fixedAgent(store, choice).id : column.agentId;
}

/** The agent of a workflow step for this card. `replaces` names the agent of the column whose place the fixed one takes. */
export function agentForStep(store: StudioStore, workflow: Workflow, stepIndex: number, cardId: string): { agentId: string | null; replaces: string | null } {
  const step = workflow.steps[stepIndex]!;
  const choice = stepFollowsColumn(step, store.column(step.columnId), Boolean(workflow.plan)) ? cardAgentChoice(store.db, cardId) : null;
  if (!choice) return { agentId: step.agentId, replaces: null };
  const agent = fixedAgent(store, choice);
  if (workflow.steps.some(item => item.qualityReview && item.agentId === agent.id))
    throw new Error(`„${agent.name}“ ist an der Karte fest gewählt und soll in diesem Ablauf auch unabhängig prüfen. Wähle für eines von beiden einen anderen Agenten.`);
  return { agentId: agent.id, replaces: step.agentId };
}

/** A queue that stops at its deadline must recognise a run that took the place of its step's agent. */
export function recordStepAgentReplacement(db: Database.Database, sessionId: string, stepAgentId: string): void {
  db.prepare('INSERT INTO step_agent_replacements (session_id, step_agent_id) VALUES (?, ?)').run(sessionId, stepAgentId);
}

/** Model and effort for a start with this agent. The card's settings belong to its fixed agent, those of the column to the column's. */
export function launchSettings(store: StudioStore, cardId: string, agent: AgentPreset): { model: string | null; effort: ColumnEffort | null } {
  const choice = cardAgentChoice(store.db, cardId);
  const column = store.column(store.card(cardId).columnId);
  const source = choice?.agentId === agent.id ? choice : column.agentId === agent.id ? column : null;
  return source ? columnSettings(agent.kind, source.model, source.effort) : { model: null, effort: null };
}
