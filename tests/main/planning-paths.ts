import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished } from 'vitest';
import { brainstormIdeas } from '../../src/main/brainstorm';
import { discussDesign } from '../../src/main/design-discussion';
import { DevEnvironmentRunner } from '../../src/main/dev-environment';
import { askForCards, ownBoard } from '../../src/main/feedback-cards';
import { GuidedDevEnvironment } from '../../src/main/guided-dev-environment';
import { askForIcons } from '../../src/main/icon-proposal';
import { discussIdea, discussIdeaSelection, previewIdeaSelection, saveIdea } from '../../src/main/ideas';
import { askForModels } from '../../src/main/model-proposal';
import { discussProject } from '../../src/main/project-chat';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { explain } from '../../src/main/run-explanation';
import { StudioStore } from '../../src/main/store';
import { askForStyle } from '../../src/main/style-proposal';
import { discussTaskDraft } from '../../src/main/task-draft';
import { createTeamManagerBrief } from '../../src/main/team-manager-brief';
import { suggestManagerRelations } from '../../src/main/team-manager-relations';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { suggestCardPlaces } from '../../src/main/whiteboard-card-suggestion';
import { discussWhiteboardSelection } from '../../src/main/whiteboard-discussion';
import { discussWhiteboardLevel } from '../../src/main/whiteboard-level-talk';
import { proposeCardWireframe } from '../../src/main/wireframe-proposal';
import { proposeWorkflow, type PlannerExecutor } from '../../src/main/workflow-planner';
import { emptyStyle } from '../../src/shared/project-style';

export type Profile = { kind?: 'codex' | 'claude' | 'gemini'; command?: string; own?: string; model: string | null; effort: 'low' | 'medium' | 'high' | 'xhigh' | null };

export function planningProject({ kind = 'codex', command = process.execPath, own, model, effort }: Profile) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-profile-')), path = join(root, 'project');
  mkdirSync(path);
  writeFileSync(join(path, 'package.json'), JSON.stringify({ name: 'synthetic', scripts: { dev: 'vite' } }));
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base']])
    expect(spawnSync('git', args, { cwd: path, windowsHide: true }).status).toBe(0);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Synthetic', path }).id;
  const [cardId] = ['Menü bauen', 'Menü prüfen'].map(title => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id);
  const agentId = store.saveAgent({ name: 'Synthetic planner', kind, command, args: [], model: own ?? null, enabled: true }).id;
  return { store, projectId, cardId: cardId!, agentId, model, effort };
}
type Fixture = ReturnType<typeof planningProject>;
/** The planning role of a project on this device. */
const local = (ask: (f: Fixture, execute: PlannerExecutor) => Promise<unknown>) => (f: Fixture, execute: PlannerExecutor) => {
  f.store.saveWorkflowAgentSettings({ agentId: f.agentId, model: f.model, effort: f.effort });
  return ask(f, execute);
};
/** The manager that the owner has chosen for the team. */
const shared = (ask: (f: Fixture & { scope: { credential: string; projectId: string }; workspaceId: string; revision: number }, execute: PlannerExecutor) => Promise<unknown>) => (f: Fixture, execute: PlannerExecutor) => {
  const { store, projectId, cardId, agentId, model, effort } = f;
  const { credential, workspaceId } = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret, 'Colleague');
  setTeamCapabilityGrant(store.db, credential, projectId, member.member.id, 'start_agent', true);
  reserveTeamMemberRun(store, { credential: member.credential, projectId, cardId, expectedRevision: 0, deviceId: randomUUID(), mutationId: randomUUID() });
  const { revision } = saveTeamManagerSettings(store, { credential, expectedRevision: 0, agentId, model, effort, initiative: 'attentive' });
  return ask({ ...f, scope: { credential, projectId }, workspaceId, revision }, execute);
};
const turns = [{ role: 'user' as const, text: 'Was fehlt noch?' }];
/** Everything that asks a model for advice through the read-only command line, by the file that starts it. */
export const planningPaths: Record<string, (f: Fixture, execute: PlannerExecutor) => Promise<unknown>> = {
  // Also asks for proposed criteria and for the regular look of the manager.
  'manager-call.ts': local(({ store, projectId }, execute) => discussProject(store, { projectId, turns }, execute)),
  'ideas.ts': local(({ store, projectId }, execute) => discussIdea(store, { projectId, title: '', body: '', category: 'idea', turns }, execute)),
  'ideas.ts, several at once': local(({ store, projectId }, execute) => {
    const selection = { projectId, ideaIds: ['Menü', 'Karte'].map(title => saveIdea(store, { projectId, title, body: '', category: 'idea', turns: [] }).id) };
    return discussIdeaSelection(store, { ...selection, previewToken: previewIdeaSelection(store, selection).previewToken, turns }, execute);
  }),
  'brainstorm.ts': local(({ store, projectId }, execute) => brainstormIdeas(store, { projectId, includeProject: false, turns }, undefined, execute)),
  'task-draft.ts': local(({ store, projectId }, execute) => discussTaskDraft(store, { projectId, turns }, execute)),
  'workflow-planner.ts': local(({ store, projectId }, execute) => proposeWorkflow(store, { projectId, request: 'Plane das Menü.' }, execute)),
  'whiteboard-discussion.ts': local(({ store, projectId }, execute) => discussWhiteboardSelection(store, { projectId, question: 'Was fehlt?', recipientKey: projectChatSettings(store).recipient!.key,
    nodeIds: [createWhiteboardNode(store, { projectId, x: 0, y: 0, title: 'Menü', description: '', planState: 'draft' }).id] }, execute)),
  'whiteboard-level-talk.ts': local(({ store, projectId }, execute) => discussWhiteboardLevel(store, { projectId, boardId: null, question: 'Was fehlt?', recipientKey: projectChatSettings(store).recipient!.key }, execute)),
  'whiteboard-card-suggestion.ts': local(({ store, projectId, cardId }, execute) => suggestCardPlaces(store, { projectId, cardIds: [cardId], wish: '', recipientKey: projectChatSettings(store).recipient!.key }, execute)),
  'wireframe-proposal.ts': local(({ store, projectId, cardId }, execute) => proposeCardWireframe(store, { projectId, cardId }, execute)),
  'design-discussion.ts': local(({ store, projectId }, execute) => discussDesign(store, { projectId, expectedRevision: 0, workspaceId: null, draft: { text: 'Hell.', requestScreenshot: false }, question: 'Was passt?' }, execute)),
  'guided-dev-environment.ts': local(({ store, projectId, cardId }, execute) => new GuidedDevEnvironment(store, new DevEnvironmentRunner(store), execute).advise({ projectId, cardId })),
  'feedback-cards.ts': async ({ store, projectId, agentId, model, effort }, execute) => {
    const round = { id: randomUUID(), scope: { projectId }, startedAt: '', spokenMs: 2_000, ended: true, interrupted: false, readerId: agentId, language: 'de', waiting: 0, pieces: [{ id: 1, at: 0, until: 2_000, text: 'Das Menü ist zu klein.' }], pictures: [] };
    return askForCards({ round, project: ownBoard(store, projectId, round), agent: store.agent(agentId), settings: { model, effort }, pictures: [] }, execute);
  },
  'run-explanation.ts': async ({ store, agentId, model, effort }, execute) => explain([{ source: 'report', work: true, value: { new: 'Das Menü ist größer.' } }], store.agent(agentId), { model, effort }, 'de', execute),
  'icon-proposal.ts': async ({ store, agentId, model, effort }, execute) =>
    askForIcons({ project: { name: 'Beispielprojekt', rules: '', style: '' }, wish: 'Münze, golden', set: [], agent: store.agent(agentId), settings: { model, effort }, language: 'de' }, execute),
  'model-proposal.ts': async ({ store, agentId, model, effort }, execute) =>
    askForModels({ project: { name: 'Beispielprojekt', rules: '', style: '' }, wish: 'Marktstand aus Holz', agent: store.agent(agentId), settings: { model, effort }, language: 'de' }, execute),
  'style-proposal.ts': async ({ store, agentId, model, effort }, execute) =>
    askForStyle({ project: { name: 'Beispielprojekt', rules: '' }, card: { ...emptyStyle(), examples: [{ name: 'Inselwelt', like: 'das weiche Licht' }] }, pictures: [], agent: store.agent(agentId), settings: { model, effort }, language: 'de' }, execute),
  'team-manager-brief.ts': shared(({ store, scope }, execute) => createTeamManagerBrief(store, scope, execute)),
  'team-manager-relations.ts': shared(({ store, scope, workspaceId, agentId, revision }, execute) => suggestManagerRelations(store, { ...scope, workspaceId, expectedManagerId: agentId, expectedManagerRevision: revision }, execute)),
  'team-manager-replies.ts': shared(({ store, scope }, execute) => requestTeamManagerReply(store, { ...scope, mutationId: randomUUID(), question: 'Was fehlt noch?',
    sourceMessageId: postTeamProjectMessage(store, { ...scope, mutationId: randomUUID(), body: 'Was fehlt noch?' }).message.id }, execute)),
};
