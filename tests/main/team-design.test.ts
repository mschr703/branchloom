import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamDesign } from '../../src/main/team-design';
import { discussTeamDesign } from '../../src/main/team-design-client';
import { conversationAgent } from '../../src/main/conversation-agent';
import { acceptTeamMemberInvite, createTeamWorkspace, createTeamMemberInvite, revokeTeamMember } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

it('hides a legacy path in the team design title while preserving the local project name', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-design-title-'));
  const server = new StudioStore(join(root, 'server.sqlite'));
  try {
    const project = server.createProject({ name: 'UI/UX', path: root });
    const owner = createTeamWorkspace(server.db, { projectId: project.id, workspaceName: 'Synthetic', ownerName: 'Owner' });
    const initial = teamDesign(server, owner.credential, project.id);
    expect(initial.projectName).toBe('UI/UX');

    const legacyName = '../sample/notes';
    server.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(legacyName, project.id);
    expect(teamDesign(server, owner.credential, project.id)).toEqual({ ...initial, projectName: '[Sensitive title hidden]' });
    expect(server.project(project.id).name).toBe(legacyName);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps owner dialogue separate from published rules and checks access and revisions on the coordinator', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-design-'));
  const server = new StudioStore(join(root, 'server.sqlite'));
  const device = new StudioStore(join(root, 'device.sqlite'));
  const project = server.createProject({ name: 'Synthetic game', path: root });
  const owner = createTeamWorkspace(server.db, { projectId: project.id, workspaceName: 'Synthetic', ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(server.db,
    createTeamMemberInvite(server.db, owner.credential, owner.workspaceId, 'editor').secret, 'Member');
  const service = new TeamCoordinatorHttp(server);
  try {
    const coordinatorUrl = await service.start();
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: owner.owner.id };
    const connections = new TeamConnectionStore(root, secure);
    await connections.save({ workspaceId: owner.workspaceId, coordinatorUrl, displayName: 'Owner', memberId: owner.owner.id,
      credential: owner.credential, role: 'owner' });
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
    const editor = (body?: object) => fetch(coordinatorUrl + '/v1/projects/' + project.id + '/design-guide', {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + member.credential, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const agent = device.saveAgent({ name: 'Fixture', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    device.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
    const designer = device.saveAgent({ name: 'Art director', kind: 'codex', command: process.execPath, args: [], model: 'visual', enabled: true });
    const choice = { projectId: project.id, role: 'design' as const,
      team: { workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id } };
    expect((await conversationAgent(device, remote, choice, designer.id)).overrideId).toBe(designer.id);
    expect((await conversationAgent(device, remote, { ...choice, role: 'ideas' })).overrideId).toBeNull();
    expect(device.workflowAgentSettings().agentId).toBe(agent.id);
    expect((await remote.teamDesign(scope)).ownerGuide?.revision).toBe(0);
    const draft = { text: '', requestScreenshot: false };
    const result = await discussTeamDesign(device, remote, { ...scope, draft, question: 'Private question', expectedRevision: 0 },
      async call => {
        expect(call.args).toContain('visual');
        expect(call.stdin).toContain('Synthetic game');
        expect(call.stdin).not.toContain('README.md');
        writeFileSync(call.outputPath, JSON.stringify({ reply: 'Private reply', rules: 'Warm light.' }));
      });
    expect(result.history).toHaveLength(1);
    expect(result.approved).toBeNull();
    const initial = await (await editor()).json();
    expect(initial).not.toHaveProperty('ownerGuide');
    expect(JSON.stringify(initial)).not.toMatch(/Private|Warm light/);
    const approve = { ...scope, expectedRevision: 1, action: 'approve' as const };
    expect((await editor(approve)).status).toBe(403);
    expect((await remote.teamDesign(scope, approve)).approved?.text).toBe('Warm light.');
    const published = await (await editor()).json();
    expect(published.approved.text).toBe('Warm light.');
    expect(JSON.stringify(published)).not.toMatch(/Private/);
    await expect(remote.teamDesign(scope, approve)).rejects.toThrow('neu laden');
    await expect(remote.teamDesign({ ...scope, expectedMemberId: member.member.id })).rejects.toThrow();
    // The design agent of the owner knows the style that everybody works with.
    await remote.teamStyle(scope, { ...scope, action: 'useStyle', expectedRevision: 0, card: { summary: 'Toy harbour at dusk', colours: [], shapes: '', detail: '', avoid: '', examples: [] } });
    await remote.teamDesign(scope, { ...scope, action: 'revoke', expectedRevision: 2 });
    expect((await (await editor()).json()).approved).toBeNull();
    const suggestion = await discussTeamDesign(device, remote, { ...scope, expectedRevision: 3, previewChanges: true,
      question: 'Change the palette?', draft: { text: 'Private edit', requestScreenshot: true, allowOwnerReview: true } },
      async call => {
        expect(call.stdin).toContain('Toy harbour at dusk');
        writeFileSync(call.outputPath, JSON.stringify({ reply: 'Consider blue.', rules: 'Cool light.' }));
      });
    expect(suggestion.suggestedText).toBe('Cool light.');
    const remoteGuide = (await remote.teamDesign(scope)).ownerGuide;
    expect(remoteGuide?.draft).toEqual({ text: 'Warm light.', requestScreenshot: false });
    expect(remoteGuide?.history.at(-1)?.reply).toBe('Consider blue.');
    expect(remoteGuide?.history.at(-1)).toMatchObject({ askedAt: expect.any(String), repliedAt: expect.any(String) });
    expect(JSON.stringify(remoteGuide)).not.toMatch(/Cool light|Private edit/);
    expect(JSON.stringify(await (await editor()).json())).not.toMatch(/Cool light|Consider blue|Private edit/);
    revokeTeamMember(server.db, owner.credential, member.member.id);
    expect((await editor()).status).toBe(401);
  } finally {
    await service.close(); server.close(); device.close(); rmSync(root, { recursive: true, force: true });
  }
});
