import type Database from 'better-sqlite3';
import type { TeamTrashEffects, TrashLinks } from '../shared/team-card-trash';

type Counted = Exclude<keyof TrashLinks, 'other'>;
/** Only data the team can already read is counted. Everything else merely reports that something is there. */
const counted: Record<Counted, readonly string[]> = {
  discussions: ['team_project_messages', 'team_manager_replies', 'team_board_comments', 'team_review_comments', 'team_coordination_messages'],
  drafts: ['team_card_drafts', 'team_card_planning_requests', 'team_card_change_requests', 'team_plan_requests', 'team_plan_bundles', 'team_work_area_requests'],
  dependencies: ['card_run_dependencies', 'whiteboard_edge_dependencies', 'card_splits', 'team_coordination_cards', 'team_workflow_bindings'],
  proofs: ['team_member_runs', 'design_card_proofs', 'team_review_rooms'],
};
/** On a private board everything belongs to the person who reads it, so the local work gets its own count as well. */
const countedLocally: Record<Counted, readonly string[]> = {
  discussions: [...counted.discussions, 'card_conversation_turns', 'card_waiting_messages', 'agent_questions', 'review_comments', 'conversation_card_requests'],
  drafts: [...counted.drafts, 'card_wireframes'],
  dependencies: [...counted.dependencies, 'workflow_plan_members'],
  proofs: [...counted.proofs, 'sessions', 'card_qa_reports', 'board_reviews', 'visual_check_results'],
};
/** The card's own content, history, its import marker and the receipts of its commands go with it. */
const own = new Set(['project_goal_cards', 'card_design_choices', 'rule_suggestions', 'card_style_off', 'creation_cards', 'card_creation_rules', 'card_needs', 'card_feedback_pictures', 'card_building_blocks', 'studio_pictures', 'run_explanations', 'design_reviews', 'team_card_reviews', 'team_run_reviews', 'team_member_run_notes', 'card_test_runs', 'whiteboard_hidden_cards', 'team_card_pages', 'team_card_paths', 'team_moved_runs', 'card_pages', 'card_dependency_releases', 'missing_code_confirmations', 'local_card_trash', 'card_agent_choices', 'team_card_agents', 'team_card_bases', 'card_workspaces', 'cards_without_studio', 'card_merges', 'card_acceptance_criteria', 'card_criteria_proposals', 'card_questions', 'card_question_looks', 'team_card_questions', 'manager_watch_cards', 'manager_cards', 'manager_actions', 'card_attachments', 'card_column_events', 'card_schedule_events', 'team_card_archive_states', 'team_card_archive_requests',
  'card_adoptions', 'workflow_adoptions', 'take_backs', 'team_card_trash_requests', 'team_card_commands', 'team_card_descriptions', 'team_card_creations', 'trello_imports', 'team_trello_ideas']);
/** Rows of a counted parent. They cannot exist without it and would only repeat it as other work. */
const nested = new Set(['team_card_draft_mutations', 'team_member_run_events', 'team_member_run_checkpoints', 'team_run_system_messages']);
/** Card IDs inside JSON or text, outside every foreign key. */
export const embeddedCards = [['workflows', 'card_ids_json'], ['notes', 'links_json'], ['project_chat_threads', 'turns_json'],
  ['team_manager_replies', 'cited_cards_json'], ['team_project_messages', 'body'], ['team_project_messages', 'protected_body'], ['team_workflow_plans', 'cards_json'],
  ['integration_batches', 'cards']] as const;

const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';

/** Scans the live schema, so a table added later protects its cards until it is listed here on purpose. */
export function linkedTables(db: Database.Database) {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];
  return names.flatMap(name => {
    const keys = db.pragma(`foreign_key_list(${quoted(name)})`) as { table: string; from: string }[];
    const columns = db.pragma(`table_info(${quoted(name)})`) as { name: string }[];
    const links = new Set([...keys.filter(key => key.table === 'cards').map(key => key.from),
      ...columns.map(column => column.name).filter(column => /(?:^|_)card_id$|^source_card$/.test(column))]);
    return links.size ? [{ name, columns: [...links].map(quoted), where: [...links].map(link => quoted(link) + '=@cardId').join(' OR ') }] : [];
  });
}

export function cardLinks(db: Database.Database, projectId: string, cardId: string, local = false): TrashLinks & Pick<TeamTrashEffects, 'trello'> {
  const groups = local ? countedLocally : counted;
  const links = { discussions: 0, drafts: 0, dependencies: 0, proofs: 0, other: false };
  for (const { name, where } of linkedTables(db)) {
    // Sharing a project must not disclose a private appointment or lock a shared card on its behalf.
    if (!local && name === 'local_calendar_events') continue;
    if (own.has(name) || nested.has(name)) continue;
    const kind = (Object.keys(groups) as Counted[]).find(key => groups[key].includes(name));
    if (kind) links[kind] += db.prepare(`SELECT count(*) FROM ${quoted(name)} WHERE ${where}`).pluck().get({ cardId }) as number;
    else links.other ||= !!db.prepare(`SELECT 1 FROM ${quoted(name)} WHERE ${where} LIMIT 1`).get({ cardId });
  }
  links.other ||= !!db.prepare("SELECT 1 FROM idea_match_links WHERE project_id=? AND source_kind='card' AND source_id=?").get(projectId, cardId) ||
    embeddedCards.some(([table, column]) => db.prepare(`SELECT 1 FROM ${table} WHERE project_id=? AND instr(${column},?) LIMIT 1`).get(projectId, cardId));
  // A shared Trello idea remembers its source even without a card. A direct import only knows the card.
  const trello = db.prepare('SELECT 1 FROM team_trello_ideas WHERE card_id=?').get(cardId) ? 'away' :
    db.prepare('SELECT 1 FROM trello_imports WHERE card_id=?').get(cardId) ? 'again' : 'none';
  return { ...links, trello };
}
