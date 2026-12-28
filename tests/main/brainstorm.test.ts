import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { brainstormIdeas, shareBrainstormFeature } from '../../src/main/brainstorm';
import { conversationAgent } from '../../src/main/conversation-agent';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamWorkspace, createTeamMemberInvite, revokeTeamMember } from '../../src/main/team-workspace';
import { randomUUID } from 'node:crypto';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import { StudioStore } from '../../src/main/store';
import type { BrainstormInput } from '../../src/shared/brainstorm';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-brainstorm-')); roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic market', path: root });
  const agent = store.saveAgent({ name: 'Fixture', kind: 'codex', command: process.execPath,
    args: ['--dangerously-bypass-approvals-and-sandbox'], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: 'low' });
  const request: BrainstormInput = { projectId: project.id, includeProject: false, turns: [{ role: 'user', text: 'Welche Funktionen?' }] };
  return { root, store, project, request };
}
const result = { reply: 'Für wen?', features: [{ title: 'Share', body: 'Share the list.' }, { title: 'Sync', body: 'Sync the list.' }] };

it('passes the personal brainstorming level to Codex and restores the workflow settings on reset', async () => {
  const { store, project, request } = fixture();
  try {
    const scope = { projectId: project.id, role: 'ideas' as const };
    const profile = store.workflowAgentSettings(), remote = {} as TeamRemoteClient;
    await expect(conversationAgent(store, remote, scope, profile.agentId, { effort: 'max' as never })).rejects.toThrow('Stufe');
    await conversationAgent(store, remote, scope, profile.agentId, { model: 'creative', effort: 'xhigh' });
    const run = (model: string, effort: string) => brainstormIdeas(store, request, remote, async call => {
      expect(call.args).toContain(model);
      expect(call.args).toContain(`model_reasoning_effort="${effort}"`);
      writeFileSync(call.outputPath, JSON.stringify(result));
    });
    await run('creative', 'xhigh');
    expect(store.workflowAgentSettings()).toEqual(profile);
    await conversationAgent(store, remote, scope, null);
    await run('synthetic', 'low');
  } finally { store.close(); }
});

it('keeps team context optional and sends only the selected draft through an authenticated Whiteboard command', async () => {
  const { store, root, project, request } = fixture();
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const service = new TeamCoordinatorHttp(store);
  try {
    const coordinatorUrl = await service.start();
    const team = { workspaceId: owner.workspaceId, expectedMemberId: member.member.id };
    const remote = new TeamRemoteClient({ get: async () => ({ ...team, memberId: member.member.id, coordinatorUrl,
      credential: member.credential }) } as never, {} as never);
    const agent = store.saveAgent({ name: 'Idea partner', kind: 'codex', command: process.execPath, args: [], model: 'ideas', enabled: true });
    const profile = { projectId: project.id, team, role: 'ideas' as const };
    await conversationAgent(store, remote, profile, agent.id);
    expect((await conversationAgent(store, remote, profile)).overrideId).toBe(agent.id);
    expect((await conversationAgent(store, remote, { ...profile, team: undefined })).overrideId).toBeNull();
    await expect(conversationAgent(store, remote, { ...profile, team: { ...team, expectedMemberId: owner.owner.id } }, null)).rejects.toThrow();
    await expect(conversationAgent(store, remote, { ...profile, role: 'design' }, agent.id)).rejects.toThrow();
    writeFileSync(join(root, 'README.md'), 'Private local file');
    store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Shared title', description: 'Unrelated description' });
    for (const includeProject of [false, true]) {
      await brainstormIdeas(store, { ...request, team, includeProject }, remote, async call => {
        expect(call.args).toContain('ideas');
        expect(call.args).not.toContain('synthetic');
        expect(call.stdin?.includes('Synthetic market')).toBe(includeProject);
        expect(call.stdin?.includes('Shared title')).toBe(includeProject);
        expect(call.stdin).not.toMatch(/Private local file|Unrelated description/);
        writeFileSync(call.outputPath, JSON.stringify(result));
      });
    }
    const scope = { projectId: project.id, ...team };
    expect((await remote.whiteboard(scope)).nodes).toHaveLength(0);
    const selected = { ...scope, ...result.features[1]!, mutationId: randomUUID() };
    const id = await shareBrainstormFeature(remote, selected);
    const nodes = (await remote.whiteboard(scope)).nodes;
    expect(nodes).toMatchObject([{ id, title: 'Sync', description: 'Sync the list.', planState: 'draft' }]);
    expect(JSON.stringify(nodes)).not.toMatch(/Welche Funktionen|Für wen|Share the list/);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    await expect(shareBrainstormFeature(remote, { ...selected, expectedMemberId: owner.owner.id })).rejects.toThrow('Teamkonto');
    revokeTeamMember(store.db, owner.credential, member.member.id);
    await expect(conversationAgent(store, remote, profile)).rejects.toThrow();
    await expect(conversationAgent(store, remote, profile, null)).rejects.toThrow();
    await expect(shareBrainstormFeature(remote, { ...selected, mutationId: randomUUID() })).rejects.toThrow();
    const executor = vi.fn();
    await expect(brainstormIdeas(store, { ...request, team }, remote, executor)).rejects.toThrow();
    expect(executor).not.toHaveBeenCalled();
  } finally { await service.close(); store.close(); }
});

it('knows the titles of all 300 cards of a team project from the real team server', async () => {
  const { store, project, request } = fixture();
  const columnId = store.snapshot(project.id).columns[0]!.id;
  store.db.transaction(() => { for (let index = 1; index <= 300; index++) store.createCard({ projectId: project.id, columnId, title: `Shared card ${index}` }); })();
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId: project.id, ownerName: 'Owner' });
  const service = new TeamCoordinatorHttp(store);
  try {
    const team = { workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id };
    const coordinatorUrl = await service.start();
    const remote = new TeamRemoteClient({ get: async () => ({ ...team, memberId: owner.owner.id, coordinatorUrl,
      credential: owner.credential }) } as never, {} as never);
    await brainstormIdeas(store, { ...request, team, includeProject: true }, remote, async call => {
      const { board } = JSON.parse(call.stdin!.split('\n').at(-1)!) as { board: { titles: string[]; partial: boolean } };
      expect(new Set(board.titles).size).toBe(300);
      expect(board.partial).toBe(false);
      writeFileSync(call.outputPath, JSON.stringify(result));
    });
  } finally { await service.close(); store.close(); }
});

it('brainstorms without any notes, keeps context optional and has no write or agent-start side effect', async () => {
  const { root, store, project, request } = fixture();
  try {
    writeFileSync(join(root, 'README.md'), 'Project description');
    store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Board title', description: 'Unrelated description' });
    const answer = await brainstormIdeas(store, request, undefined, async call => {
      expect(call.stdin).toContain('Welche Funktionen?');
      expect(call.stdin).not.toMatch(/Synthetic market|Project description|Board title/);
      expect(call.cwd).not.toBe(root);
      expect(call.args).toEqual(expect.arrayContaining(['read-only', '--ignore-user-config', '--ephemeral', '--model', 'synthetic']));
      expect(call.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      writeFileSync(call.outputPath, JSON.stringify(result));
    });
    expect(answer).toEqual(result);
    await brainstormIdeas(store, { ...request, includeProject: true, turns: [...request.turns,
      { role: 'assistant', text: 'Für wen?' }, { role: 'user', text: 'Neue Nutzer' }] }, undefined, async call => {
      expect(call.stdin).toContain('Für wen?');
      expect(call.stdin).toContain('Synthetic market');
      expect(call.stdin).toContain('Project description');
      expect(call.stdin).toContain('Board title');
      expect(call.stdin).not.toContain('Unrelated description');
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Ok', features: [] }));
    });
    expect(listIdeas(store, project.id)).toEqual([]);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
  } finally { store.close(); }
});

it('limits selected notes to the reviewed revision and rejects malformed proposals and credentials', async () => {
  const { store, request, project } = fixture();
  try {
    const note = saveIdea(store, { projectId: project.id, title: 'One source', body: 'Review text', category: 'idea', turns: [] });
    saveIdea(store, { projectId: project.id, title: 'Private other note', body: '', category: 'idea', turns: [] });
    const scope = { ...request, note: { id: note.id, updatedAt: note.updatedAt } };
    await expect(brainstormIdeas(store, scope, undefined, async call => {
      expect(call.stdin).toContain('Review text');
      expect(call.stdin).not.toContain('Private other note');
      saveIdea(store, { ...note, body: 'Changed' });
      writeFileSync(call.outputPath, JSON.stringify(result));
    })).rejects.toThrow('aktuell');
    const executor = vi.fn();
    await expect(brainstormIdeas(store, scope, undefined, executor)).rejects.toThrow('aktuell');
    await expect(brainstormIdeas(store, { ...request, turns: [{ role: 'user', text: posix.join('/home', project.id, 'sample.md') }] }, undefined, executor)).rejects.toThrow('gesperrt');
    expect(executor).not.toHaveBeenCalled();
    await expect(brainstormIdeas(store, request, undefined, async call =>
      writeFileSync(call.outputPath, JSON.stringify({ ...result, createCard: true })))).rejects.toThrow('Ungültige');
  } finally { store.close(); }
});
