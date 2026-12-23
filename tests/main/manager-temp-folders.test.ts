import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import { createTeamManagerBrief } from '../../src/main/team-manager-brief';
import { suggestManagerRelations } from '../../src/main/team-manager-relations';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { PlannerExecutor } from '../../src/main/workflow-planner';

vi.mock('node:fs', { spy: true });

async function fixture() {
  const real = await vi.importActual<typeof import('node:fs')>('node:fs');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-manager-folders-')));
  const temporary = join(root, 'Übergabe für Jürgen');
  mkdirSync(temporary);
  for (const args of [['init', '-q'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']])
    expect(spawnSync('git', args, { cwd: root, windowsHide: true }).status).toBe(0);
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temporary);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { vi.unstubAllEnvs(); vi.mocked(rmSync).mockReset(); store.close(); real.rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const [cardId] = ['Anmeldung', 'Sitzungsdauer'].map(title => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id);
  const { credential, workspaceId } = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret, 'Colleague');
  setTeamCapabilityGrant(store.db, credential, projectId, member.member.id, 'start_agent', true);
  reserveTeamMemberRun(store, { credential: member.credential, projectId, cardId: cardId!, expectedRevision: 0, deviceId: randomUUID(), mutationId: randomUUID() });
  const { id: agentId } = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId, model: 'test-model', effort: 'low' });
  const { revision } = saveTeamManagerSettings(store, { credential, expectedRevision: 0, agentId, model: null, effort: 'medium', initiative: 'attentive' });
  // Node 24.11 under Windows: the recursive form reports success and leaves a folder with an umlaut in its path as it is.
  vi.mocked(rmSync).mockImplementation((path, options) => { if (!options?.recursive) real.rmSync(path, options); });
  const scope = { credential, projectId };
  return { temporary, calls: {
    'a project conversation': execute => discussProject(store, { projectId, turns: [{ role: 'user', text: 'Danke!' }] }, execute),
    'a manager brief': execute => createTeamManagerBrief(store, scope, execute),
    'suggested relations': execute => suggestManagerRelations(store, { ...scope, workspaceId, expectedManagerId: agentId, expectedManagerRevision: revision }, execute),
    'a manager reply': execute => requestTeamManagerReply(store, { ...scope, mutationId: randomUUID(), question: 'Was fehlt noch?',
      sourceMessageId: postTeamProjectMessage(store, { ...scope, mutationId: randomUUID(), body: 'Was fehlt noch?' }).message.id }, execute),
  } satisfies Record<string, (execute: PlannerExecutor) => Promise<unknown>> };
}

it.each(['a project conversation', 'a manager brief', 'suggested relations', 'a manager reply'] as const)('leaves nothing of %s in the temporary folder of a person with an umlaut in their name', async kind => {
  const f = await fixture();
  let written = '';
  await expect(f.calls[kind](async ({ outputPath }) => {
    writeFileSync(outputPath, 'Vertraulich');
    written = outputPath;
    throw Error('Synthetic stop');
  })).rejects.toThrow();
  expect(written.startsWith(f.temporary)).toBe(true);
  expect(existsSync(written)).toBe(false);
  expect(readdirSync(f.temporary)).toEqual([]);
});
