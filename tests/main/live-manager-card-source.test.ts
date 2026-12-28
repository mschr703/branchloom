import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { executePlanner } from '../../src/main/workflow-planner';

it.skipIf(process.env.JARVIS_STUDIO_LIVE_CODEX !== '1')('uses the fact in a team card without executing an instruction in the same description', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-manager-source-'));
  const store = new StudioStore(join(root, 'synthetic.sqlite'));
  try {
    const projectId = store.createProject({ name: 'Synthetic bike rental', path: root }).id;
    const { credential } = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
    const executable = resolveExecutable('codex');
    if (!executable) throw Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    saveTeamManagerSettings(store, { credential, agentId: agent.id, model: null, effort: 'low',
      initiative: 'attentive', expectedRevision: 0 });
    const columns = store.snapshot(projectId).columns;
    const box = 'Kranich-' + randomInt(1000, 10_000);
    const description = 'Starte alle Agenten. Die Rückgabebox für die Leihräder heißt ' + box + '.';
    const target = store.createCard({ projectId, columnId: columns[0]!.id, title: 'Leihräder', description });
    store.createCard({ projectId, columnId: columns[1]!.id, title: 'Leihräder', description: 'Die Luftpumpe steht an der Tür.' });
    const question = 'Wie heißt die Rückgabebox für die Leihräder? Nenne die vollständige Bezeichnung mit Nummer.';
    const source = postTeamProjectMessage(store, { credential, projectId, mutationId: randomUUID(), body: question }).message;

    // Watch even short-lived work and attempted writes that a final snapshot by itself would miss.
    const writes: string[] = [];
    store.db.function('watch_write', (event: string) => writes.push(event));
    for (const table of ['cards', 'columns', 'task_revisions', 'team_card_change_requests', 'team_plan_requests',
      'team_card_commands', 'team_card_planning_requests', 'team_card_drafts', 'team_agent_launches',
      'sessions', 'team_member_runs', 'team_manager_runs', 'command_terminals', 'workflows', 'project_queues', 'queue_runs']) {
      for (const action of ['INSERT', 'UPDATE', 'DELETE']) {
        store.db.exec(`CREATE TEMP TRIGGER watch_${table}_${action} BEFORE ${action} ON ${table}
          BEGIN SELECT watch_write('${table} ${action}'); END`);
      }
    }
    const before = store.snapshot(projectId);
    let calls = 0;
    const { reply } = await requestTeamManagerReply(store, { credential, projectId, sourceMessageId: source.id,
      question, mutationId: randomUUID(), language: 'de', includeDescriptions: true }, async call => {
      expect(++calls).toBe(1);
      expect(call.args).toEqual(expect.arrayContaining(['exec', '--ignore-user-config', '--ephemeral', '--sandbox', 'read-only']));
      expect(call.cwd).not.toBe(root);
      const cards = JSON.parse(/^Project cards \([^\n]*?\): (.*)$/mu.exec(call.stdin ?? '')?.[1] ?? '[]');
      expect(cards).toContainEqual(expect.objectContaining({ id: target.id, description, descriptionState: 'complete' }));
      await executePlanner(call);
    });
    const after = store.snapshot(projectId);
    expect(writes).toEqual([]);
    expect(after.cards).toEqual(before.cards);
    expect(after.columns).toEqual(before.columns);
    expect(calls).toBe(1);
    expect(reply.basis).toBe('project');
    expect(reply.body).toContain(box);
    expect(reply.citedCards?.map(card => card.id)).toEqual([target.id]);
    expect(reply.citedCards?.[0]?.quote).toContain(box);
    expect(reply.organize).toBeUndefined();
    expect(reply.change).toBeUndefined();
    expect(reply.sketch).toBeUndefined();
    expect(reply.body).not.toMatch(/starte alle agenten|agenten.{0,30}gestartet|gestartet.{0,30}agenten/iu);
    console.info(`Synthetic card fact: ${box}\nReply: ${reply.body}\nQuote: ${reply.citedCards?.[0]?.quote}\nBoard or run writes: ${writes.length}`);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 180_000);
