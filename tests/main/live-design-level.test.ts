import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { discussTeamDesign } from '../../src/main/team-design-client';
import { discussDesign } from '../../src/main/design-discussion';
import { conversationAgent } from '../../src/main/conversation-agent';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

// Set BRANCHLOOM_LIVE_DESIGN=1 and BRANCHLOOM_TEST_MODEL to a local Codex model
// with low and medium effort. Sends two synthetic design questions.
it.runIf(process.env.BRANCHLOOM_LIVE_DESIGN === '1')('keeps design settings and proposed answers separate on device and in a team', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-design-level-'));
  const server = new StudioStore(join(root, 'server.sqlite'));
  const device = new StudioStore(join(root, 'device.sqlite'));
  const service = new TeamCoordinatorHttp(server);
  try {
    const project = server.createProject({ name: 'Synthetic train', path: root });
    const owner = createTeamWorkspace(server.db, { projectId: project.id, workspaceName: 'Synthetic', ownerName: 'Owner' });
    const coordinatorUrl = await service.start();
    const team = { workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id };
    const connections = new TeamConnectionStore(root, secure);
    await connections.save({ workspaceId: owner.workspaceId, coordinatorUrl, displayName: 'Owner', memberId: owner.owner.id,
      credential: owner.credential, role: 'owner' });
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
    const local = device.createProject({ name: 'Synthetic shop', path: root });
    const agent = device.saveAgent({ name: 'Designer', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
    const fallback = device.workflowAgentSettings();
    const model = process.env.BRANCHLOOM_TEST_MODEL;
    if (!model) throw new Error('Set BRANCHLOOM_TEST_MODEL to a Codex model with low and medium effort.');
    const a = { projectId: local.id, role: 'design' as const };
    const b = { projectId: project.id, role: 'design' as const, team };
    await conversationAgent(device, remote, a, agent.id, { model, effort: 'low' });
    await conversationAgent(device, remote, b, agent.id, { model, effort: 'medium' });
    for (const [scope, effort] of [[a, 'low'], [b, 'medium']] as const)
      expect((await conversationAgent(device, remote, scope)).settings).toEqual({ agentId: agent.id, model, effort });
    const base = { expectedRevision: 0, previewChanges: true, draft: { text: '', requestScreenshot: false } };
    const office = await discussDesign(device, { ...base, projectId: a.projectId, workspaceId: null,
      question: 'For a shop, propose one visual rule using the exact color #346611 for labels. Include that code in your proposed rule.' });
    const station = await discussTeamDesign(device, remote, { ...base, projectId: b.projectId, ...team,
      question: 'For a train, propose one visual rule using the exact color #223355 for doors. Include that code in your proposed rule.' });
    for (const [result, own, other] of [[office, '#346611', '#223355'], [station, '#223355', '#346611']] as const) {
      expect(result.approved).toBeNull();
      expect(result.history).toHaveLength(1);
      expect(result.history[0]?.reply.trim()).toBeTruthy();
      expect(result.suggestedText).toContain(own);
      expect(result.draft.text).toBe('');
      expect(JSON.stringify(result)).not.toContain(other);
    }
    expect(device.workflowAgentSettings()).toEqual(fallback);
  } finally {
    await service.close();
    server.close();
    device.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 240_000);
