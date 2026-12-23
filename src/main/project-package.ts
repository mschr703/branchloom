import type { CardPriority, ColumnTint } from '../shared/types';
import { columnLook, validColumnPurpose, type ColumnSymbol } from '../shared/column-plan';
import { labelKey, labelName, PROJECT_LABEL_LIMIT, validLabelColor, type LabelColor } from '../shared/project-labels';
import { PLAN_LIMITS, validateWorkflowPlan, type WorkflowPlan } from '../shared/workflow-plan';
import { cardLabels, cardPriority } from '../shared/card-metadata';
import { checkDependencyGraph } from './workflow-plan-dependencies';

export const PROJECT_PACKAGE_LIMIT = 8 * 1024 * 1024;

export const UNMAPPED_COLUMN = 'unassigned-column';
export interface PackageTemplate { plan: WorkflowPlan; cards: (string | null)[] }
export interface PackageLink { firstId: string; nextId: string }

export interface ProjectPackage {
  format: 'jarvis-studio-project';
  version: 1 | 2 | 3;
  templates: PackageTemplate[];
  links: PackageLink[];
  name: string;
  columns: Array<{ id: string; name: string; position: number; tint?: ColumnTint; purpose?: string; symbol?: ColumnSymbol }>;
  cards: Array<{ id: string; columnId: string; title: string; description: string; priority: CardPriority; labels: string[]; position: number; archived: boolean; criteria?: string[] }>;
  /** Label colors. Older packages only carry the names on their cards. */
  labels?: Array<{ name: string; color: LabelColor }>;
  notes: Array<{ title: string; body: string; tags: string[]; links: string[] }>;
  workflows: Array<{ name: string; cardIds: string[]; steps: Array<{ columnId: string; requireApproval: boolean }> }>;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} ist kein Objekt.`);
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) || /\0/.test(value)) throw new Error(`${label} ist ungültig.`);
  return value;
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label} enthält zu viele oder ungültige Einträge.`);
  return value;
}

function index(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1_000_000) throw new Error(`${label} ist ungültig.`);
  return value as number;
}

function unique(values: string[], label: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${label} enthält doppelte IDs.`);
}

function templates(raw: unknown, columns: Set<string>, cards: Set<string>): PackageTemplate[] {
  return list(raw, 'Workflow-Vorlagen', 2_000).map(item => {
    const row = object(item, 'Workflow-Vorlage');
    const plan = validateWorkflowPlan(row.plan, { allowUnassigned: true });
    const assigned = new Set<string>();
    const ids = list(row.cards, 'Kartenvorschläge', PLAN_LIMITS.tasks).map(value => {
      if (value === null) return null;
      const id = string(value, 'Kartenvorschlag', 100);
      if (!cards.has(id) || assigned.has(id)) throw Error('Kartenvorschlag fehlt oder ist doppelt.');
      assigned.add(id);
      return id;
    });
    if (ids.length !== plan.tasks.length) throw Error('Prüfe die Kartenvorschläge für jede Aufgabe.');
    for (const task of plan.tasks) for (const step of task.steps) {
      if (!columns.has(step.columnId) && step.columnId !== UNMAPPED_COLUMN)
        throw Error('Workflow-Vorlage verweist auf eine fehlende Spalte.');
      if (step.agentId || step.useWorktree || (step.role && !step.unassigned))
        throw Error('Wähle die Profile für importierte Vorlagen erst auf dem Zielgerät.');
    }
    return { plan, cards: ids };
  });
}

function links(raw: unknown, cards: Set<string>): PackageLink[] {
  const result = list(raw, 'Kartenverbindungen', PLAN_LIMITS.after * cards.size).map(item => {
    const row = object(item, 'Kartenverbindung');
    return { firstId: string(row.firstId, 'Vorgänger', 100), nextId: string(row.nextId, 'Nachfolger', 100) };
  });
  checkDependencyGraph(cards, result.map(edge => ({ childCardId: edge.nextId, prerequisiteCardId: edge.firstId })));
  return result;
}

/** Parse a user-selected, untrusted JSON package. No path or executable setting is accepted. */
export function parseProjectPackage(json: string): ProjectPackage {
  if (Buffer.byteLength(json, 'utf8') > PROJECT_PACKAGE_LIMIT) throw new Error('Projektpaket ist größer als 8 MiB.');
  let raw: unknown;
  try { raw = JSON.parse(json) as unknown; } catch { throw new Error('Projektpaket enthält kein gültiges JSON.'); }
  const root = object(raw, 'Projektpaket');
  if (root.format !== 'jarvis-studio-project' || (root.version !== 1 && root.version !== 2 && root.version !== 3)) throw new Error('Unbekanntes Projektpaket-Format oder Version.');
  const version = root.version;
  const name = string(root.name, 'Projektname', 200).trim();
  const columns = list(root.columns, 'Spalten', 100).map((item) => {
    const row = object(item, 'Spalte');
    if (row.tint !== undefined && (typeof row.tint !== 'string' || !['default', 'lilac', 'blue', 'sand', 'coral'].includes(row.tint)))
      throw new Error('Spaltenfarbe ist ungültig.');
    if (row.purpose !== undefined && !validColumnPurpose(row.purpose)) throw new Error('Spaltenzweck ist ungültig.');
    return { id: string(row.id, 'Spalten-ID', 100), name: string(row.name, 'Spaltenname', 200).trim(), position: index(row.position, 'Spaltenposition'), tint: row.tint as ColumnTint | undefined, ...columnLook(row) };
  });
  if (!columns.length) throw new Error('Projektpaket enthält keine Spalten.');
  unique(columns.map((item) => item.id), 'Spalten');
  const columnIds = new Set(columns.map((item) => item.id));
  if (version === 3 && columnIds.has(UNMAPPED_COLUMN)) throw Error('Ungültige Spalten-ID.');
  const cards = list(root.cards, 'Karten', 10_000).map((item) => {
    const row = object(item, 'Karte');
    const columnId = string(row.columnId, 'Karten-Spalte', 100);
    if (!columnIds.has(columnId)) throw new Error('Karte verweist auf eine fehlende Spalte.');
    if (typeof row.archived !== 'boolean') throw new Error('Kartenarchivstatus ist ungültig.');
    const criteria = version === 1 ? [] : list(row.criteria, 'Abnahmekriterien', 30).map((value) => string(value, 'Abnahmekriterium', 500).trim());
    return { id: string(row.id, 'Karten-ID', 100), columnId, title: string(row.title, 'Kartentitel', 200).trim(), description: string(row.description, 'Kartenbeschreibung', 30_000, true), priority: cardPriority(row.priority), labels: cardLabels(row.labels), position: index(row.position, 'Kartenposition'), archived: row.archived, criteria };
  });
  unique(cards.map((item) => item.id), 'Karten');
  const cardIds = new Set(cards.map((item) => item.id));
  const labels = root.labels === undefined ? undefined : list(root.labels, 'Labels', PROJECT_LABEL_LIMIT).map((item) => {
    const row = object(item, 'Label');
    if (!validLabelColor(row.color)) throw new Error('Labelfarbe ist ungültig.');
    return { name: labelName(row.name), color: row.color };
  });
  if (labels) unique(labels.map((item) => labelKey(item.name)), 'Labels');
  const notes = list(root.notes, 'Notizen', 5_000).map((item) => {
    const row = object(item, 'Notiz');
    const tags = list(row.tags, 'Tags', 50).map((value) => string(value, 'Tag', 80).trim());
    const links = list(row.links, 'Links', 100).map((value) => string(value, 'Link', 200).trim());
    return { title: string(row.title, 'Notiztitel', 200).trim(), body: string(row.body, 'Notiztext', 200_000, true), tags, links };
  });
  const workflows = list(root.workflows, 'Workflows', 2_000).map((item) => {
    const row = object(item, 'Workflow');
    const ids = list(row.cardIds, 'Workflow-Karten', 10_000).map((value) => string(value, 'Workflow-Karten-ID', 100));
    if (!ids.length || ids.some((id) => !cardIds.has(id))) throw new Error('Workflow verweist auf eine fehlende Karte.');
    unique(ids, 'Workflow-Karten');
    const steps = list(row.steps, 'Workflow-Schritte', 30).map((value) => {
      const step = object(value, 'Workflow-Schritt');
      const columnId = string(step.columnId, 'Workflow-Spalte', 100);
      if (!columnIds.has(columnId)) throw new Error('Workflow verweist auf eine fehlende Spalte.');
      if (typeof step.requireApproval !== 'boolean') throw new Error('Workflow-Freigabe ist ungültig.');
      return { columnId, requireApproval: step.requireApproval };
    });
    if (!steps.length) throw new Error('Workflow enthält keine Schritte.');
    return { name: string(row.name, 'Workflow-Name', 200).trim(), cardIds: ids, steps };
  });
  if (version < 3 && [root.templates, root.links].some(value => value !== undefined && (!Array.isArray(value) || value.length)))
    throw Error('Projektpaket-Version unterstützt keine Workflow-Vorlagen oder Kartenverbindungen.');
  return { format: 'jarvis-studio-project', version, name, columns, cards, ...(labels ? { labels } : {}), notes, workflows,
    templates: version === 3 ? templates(root.templates, columnIds, cardIds) : [],
    links: version === 3 ? links(root.links, cardIds) : [] };
}
