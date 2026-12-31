import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { claudeFailures } from '../../src/shared/claude-failures';
import type { DeviceManagerSettings } from '../../src/shared/device-manager';
import type { TeamWhiteboardAiInput } from '../../src/shared/team-whiteboard-ai';
import { StudioStore } from '../../src/main/store';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { setProjectRunPause } from '../../src/main/project-pause';
import { rememberPlanningProfile } from '../../src/main/project-planning-profile';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { whiteboardManager } from '../../src/main/team-whiteboard-manager';
import { discussTeamWhiteboardSelection } from '../../src/main/team-whiteboard-ai';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';

const launch = vi.hoisted(() => vi.fn());
vi.mock('../../src/main/device-manager-cli', () => ({ runIsolatedTextReview: launch }));

/** Asks a silent team server again at once instead of after four seconds. Every other timer keeps its time, also the ones of the connection. */
function withoutTheWait() {
  const real = setTimeout, spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((done: () => void, ms?: number, ...rest: []) =>
    real(done, ms === 4_000 && new Error().stack!.includes('team-patience') ? 0 : ms, ...rest)) as typeof setTimeout);
  onTestFinished(() => spy.mockRestore());
}
const silence = () => new Error('Coordinator is unavailable.');

function fixture(hosted = false) {
  const root = mkdtempSync(join(tmpdir(),'whiteboard-manager-'));
  const store = new StudioStore(join(root,'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root,{recursive:true,force:true,maxRetries:5}); });
  const projectId = store.createProject({name:'Test',path:root}).id;
  const host = hosted ? createTeamWorkspace(store.db,{workspaceName:'Team',projectId,ownerName:'Owner'}) : null;
  const memberId = host?.owner.id ?? randomUUID(), workspaceId = host?.workspaceId ?? randomUUID();
  const scope = { projectId, workspaceId, memberId };
  const agent = store.saveAgent({kind:'codex',name:'Local manager',model:'test-model',
    enabled:true,command:'codex',args:[]});
  const other = store.saveAgent({kind:'codex',name:'Other agent',model:agent.model,
    enabled:true,command:'codex',args:[]});
  if (host) saveTeamManagerSettings(store,{credential:host.credential,agentId:agent.id,model:'host-model',
    effort:'medium',initiative:'balanced',expectedRevision:0});
  const config: DeviceManagerSettings = { ...scope,agentId:agent.id,effort:'xhigh',revision:1,attempts:0,limit:4,
    profiles:[agent,other].map(({id,name,kind,model})=>({id,name,kind,model,efforts:['high','xhigh']})) };
  const manager = { settings:vi.fn(async () => config) };
  const nodeId = randomUUID();
  const project = { id:projectId,name:'Synthetic',canManageTask:true,canStartAgent:true,canAcceptPlan:true,archived:false };
  const session = { memberId,fingerprint:randomUUID() };
  const workspace = vi.fn(async () => ({ member:{id:memberId,workspaceId,role:'owner',revokedAt:null},projects:[project] }));
  const checkoutSession = vi.fn(async () => ({...session}));
  const postProjectMessage = vi.fn();
  const board = vi.fn(async () => ({projectPauseState:'active'}));
  const remote = { workspace, checkoutSession, postProjectMessage, board, whiteboard:vi.fn(async () => ({projectId,revision:1,
    nodes:[{id:nodeId,projectId,title:'Station',description:'Test signal',planState:'draft',revision:1}],edges:[]})) } as unknown as TeamRemoteClient;
  const profiles = { store,remote,manager };
  const state = () => whiteboardManager(profiles,scope);
  const display = async () => (await state()).manager;
  const fetchImpl = vi.fn();
  const workflow = vi.spyOn(store,'workflowAgentSettings').mockReturnValue({agentId:other.id,model:other.model,effort:'low'});
  const ask = (managerKey: string | undefined, history?: TeamWhiteboardAiInput['history']) =>
    discussTeamWhiteboardSelection(remote,{projectId,workspaceId,nodeIds:[nodeId],question:'Private test question',
      provider:'codex',managerKey,history,
      ...(managerKey === undefined && {recipientKey:projectChatSettings(store).recipient!.key}),consent:{confirmed:true,expectedBoardRevision:1,expectedMemberId:memberId}},
      {store,whiteboardProfiles:profiles,fetchImpl});
  const result = () => ({answer:'Private reply',citedNodeIds:['B1']});
  launch.mockReset().mockImplementation(async () => result());
  return { state,board,store,scope,remote,checkoutSession,agent,other,config,session,project,manager,ask,display,workflow,
    workspace,fetchImpl,result,postProjectMessage };
}

it('resolves only the loopback host profile and uses its explicit model and effort', async () => {
  const f = fixture(true);
  const shown = await f.display();
  expect(shown).toEqual({name:f.agent.name,kind:'codex',model:'host-model',effort:'medium',key:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(f.checkoutSession).toHaveBeenCalledWith(f.scope.workspaceId,undefined,true);
  expect(f.manager.settings).not.toHaveBeenCalled();
  const reply = await f.ask(shown!.key);
  expect(reply).toMatchObject({provider:'codex',model:'Codex · host-model',managerKey:shown!.key});
  expect(launch.mock.calls[0]![0]).toMatchObject({id:f.agent.id,model:'host-model'});
  expect(launch.mock.calls[0]![7]).toBe('medium');
  expect(f.workflow).not.toHaveBeenCalled();
});

it('names the program next to its answer, for the manager and for the workflow agent', async () => {
  const f = fixture(true);
  for (const agent of [f.agent,f.other]) f.store.saveAgent({...agent,kind:'claude',command:'claude'});
  const shown = (await f.display())!;
  expect(shown.kind).toBe('claude');
  expect(await f.ask(shown.key)).toMatchObject({model:'Claude Code · host-model'});
  expect(await f.ask(undefined)).toMatchObject({model:'Claude Code · test-model'});
  expect(launch.mock.calls.map(([agent]) => [agent.id,agent.kind])).toEqual([[f.agent.id,'claude'],[f.other.id,'claude']]);
});

it('says why Claude Code has no answer and keeps every other reason to itself', async () => {
  const f = fixture(true), key = (await f.display())!.key;
  launch.mockRejectedValueOnce(new Error(claudeFailures.login));
  await expect(f.ask(key)).rejects.toThrow(new Error(claudeFailures.login));
  launch.mockRejectedValueOnce(new Error('Something private'));
  await expect(f.ask(key)).rejects.toThrow('Der Agent konnte nicht antworten');
});

it('waits longer for Extra High than for the other levels', async () => {
  const wait = vi.spyOn(AbortSignal, 'timeout');
  onTestFinished(() => wait.mockRestore());
  for (const hosted of [true, false]) {
    const f = fixture(hosted);
    await f.ask((await f.display())!.key);
    // The host asks with Medium, this device with Extra High.
    expect(wait).toHaveBeenLastCalledWith(hosted ? 90_000 : 240_000);
  }
});

it('keeps device selection, follow-up turns and manager keys private even with two agents using the same model', async () => {
  const f = fixture();
  const shown = await f.display();
  expect(shown).toEqual({name:f.agent.name,kind:'codex',model:f.agent.model,effort:'xhigh',key:expect.any(String)});
  expect(f.manager.settings).toHaveBeenCalledWith(f.scope);
  const reply = await f.ask(shown!.key);
  const history = [{question:'Prior private question',reply}];
  await f.ask(shown!.key,history);
  expect(launch.mock.calls[0]![7]).toBe('xhigh');
  const prompt = launch.mock.calls[1]![3];
  expect(prompt).toContain('Prior private question');
  expect(prompt).toContain('Private reply');
  const calls = JSON.stringify([f.workspace.mock.calls,f.checkoutSession.mock.calls,vi.mocked(f.remote.whiteboard).mock.calls]);
  for (const secret of [shown!.key,f.agent.id,f.agent.name]) {
    expect(prompt).not.toContain(secret);
    expect(calls).not.toContain(secret);
  }
  for (const secret of ['Private test question','Private reply','Prior private question']) expect(calls).not.toContain(secret);
  f.config.agentId = f.other.id;
  const changed = await f.display();
  expect(changed!.key).not.toBe(shown!.key);
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
  await expect(f.ask(changed!.key,history)).rejects.toThrow('history');
  expect(f.workflow).not.toHaveBeenCalled();
  await expect(f.ask(undefined,history)).rejects.toThrow('history');
  expect(launch).toHaveBeenCalledTimes(2);
  expect(f.fetchImpl).not.toHaveBeenCalled();
  expect(f.postProjectMessage).not.toHaveBeenCalled();
});

it('refuses missing, foreign, invalid or saved planning choices instead of falling back to another profile', async () => {
  const f = fixture();
  const shown = await f.display();
  rememberPlanningProfile(f.store,{projectId:f.scope.projectId,team:{workspaceId:f.scope.workspaceId,
    expectedMemberId:f.scope.memberId}},f.other.id);
  f.config.agentId = null;
  expect(await f.display()).toBeNull();
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
  f.config.agentId = randomUUID();
  expect(await f.display()).toBeNull();
  f.config.agentId = f.agent.id;
  f.config.profiles[0]!.efforts = ['high'];
  expect(await f.display()).toBeNull();
  f.config.profiles[0]!.efforts = ['xhigh'];
  f.config.memberId = randomUUID();
  expect(await f.display()).toBeNull();
  f.config.memberId = f.scope.memberId;
  f.project.archived = true;
  expect(await f.display()).toBeNull();
  f.project.archived = false;
  f.session.fingerprint = randomUUID();
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
  await expect(f.ask('')).rejects.toThrow('Bestätige');
  setProjectRunPause(f.store,{projectId:f.scope.projectId,paused:true});
  expect(await f.display()).toBeNull();
  expect(launch).not.toHaveBeenCalled();
  expect(f.workflow).not.toHaveBeenCalled();
  expect(f.fetchImpl).not.toHaveBeenCalled();
});

it.each(['effort','rights','session','revision'])('suppresses an answer after a change of %s during execution',async reason=>{
  const f = fixture();
  const shown = await f.display();
  launch.mockImplementationOnce(async () => {
    if (reason==='rights') f.project.canStartAgent = false;
    if (reason==='effort') f.config.effort = 'high';
    if (reason==='revision') f.config.revision++;
    if (reason==='session') f.session.fingerprint = randomUUID();
    return f.result();
  });
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
  expect(launch).toHaveBeenCalledOnce();
  expect(f.workflow).not.toHaveBeenCalled();
  expect(f.postProjectMessage).not.toHaveBeenCalled();
});

it.each(['whiteboard','session','device','restart'])('keeps the paid answer when the team server is silent for a moment at its end: %s',async part=>{
  withoutTheWait();
  const f = fixture();
  const shown = await f.display();
  launch.mockImplementationOnce(async () => {
    if (part==='whiteboard') vi.mocked(f.remote.whiteboard).mockRejectedValueOnce(silence());
    if (part==='session') f.checkoutSession.mockRejectedValueOnce(silence());
    if (part==='device') f.manager.settings.mockRejectedValueOnce(new Error('DEVICE_MANAGER_UNAVAILABLE'));
    if (part==='restart') f.workspace.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 502).')).mockRejectedValueOnce(silence());
    return f.result();
  });
  expect(await f.ask(shown!.key)).toMatchObject({answer:'Private reply',managerKey:shown!.key});
  expect(launch).toHaveBeenCalledOnce();
});

it.each(['rights','effort'])('still suppresses the answer if the first word after the silence is a change of %s',async reason=>{
  withoutTheWait();
  const f = fixture();
  const shown = await f.display();
  launch.mockImplementationOnce(async () => {
    f.checkoutSession.mockRejectedValueOnce(silence());
    if (reason==='rights') f.project.canStartAgent = false; else f.config.effort = 'high';
    return f.result();
  });
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
});

it('asks nobody for a paid answer while the team server is silent before it',async()=>{
  const f = fixture();
  const shown = await f.display();
  f.checkoutSession.mockRejectedValueOnce(silence());
  // Nobody knows of another manager, so nothing claims one.
  await expect(f.ask(shown!.key)).rejects.toThrow('Coordinator is unavailable.');
  f.manager.settings.mockRejectedValueOnce(new Error('DEVICE_MANAGER_UNAVAILABLE'));
  await expect(f.ask(shown!.key)).rejects.toThrow('Coordinator is unavailable.');
  // Any other failure is an answer. Then the manager on the screen no longer counts.
  f.checkoutSession.mockRejectedValueOnce(new Error('The sign-in on this device is damaged.'));
  await expect(f.ask(shown!.key)).rejects.toThrow('Managerprofil');
  expect(launch).not.toHaveBeenCalled();
});

it('says why no manager can answer instead of hiding every reason behind the same empty choice', async () => {
  const f = fixture();
  const missing = async () => {
    const state = await f.state();
    expect(state.manager).toBeNull();
    return state.missing;
  };
  expect((await f.state()).missing).toBeUndefined();
  f.config.agentId = null;
  expect(await missing()).toBe('none');
  f.config.agentId = randomUUID();
  expect(await missing()).toBe('unusable');
  f.config.agentId = f.agent.id;
  const profile = f.store.agent(f.agent.id);
  f.store.saveAgent({...profile,enabled:false});
  expect(await missing()).toBe('unusable');
  f.store.saveAgent(profile);
  f.project.canStartAgent = false;
  expect(await missing()).toBe('rights');
  f.project.canStartAgent = true;
  // The manager service refuses other admins and paused projects with the same code.
  f.manager.settings.mockRejectedValue(new Error('DEVICE_MANAGER_DENIED'));
  expect(await missing()).toBe('rights');
  f.board.mockResolvedValue({projectPauseState:'paused'});
  expect(await missing()).toBe('paused');
  f.manager.settings.mockRejectedValue(new Error('DEVICE_MANAGER_UNAVAILABLE'));
  expect(await missing()).toBe('unreachable');
  f.manager.settings.mockResolvedValue(f.config);
  setProjectRunPause(f.store,{projectId:f.scope.projectId,paused:true});
  expect(await missing()).toBe('paused');
  setProjectRunPause(f.store,{projectId:f.scope.projectId,paused:false});
  f.checkoutSession.mockRejectedValueOnce(new Error('private server detail'));
  const offline = await f.state();
  expect(offline).toEqual({manager:null,missing:'unreachable'});
  f.checkoutSession.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  expect(await missing()).toBe('rights');
  expect((await f.state()).manager?.name).toBe(f.agent.name);
  expect(f.workflow).not.toHaveBeenCalled();
});

it('tells the host of a local team that no manager is chosen yet', async () => {
  const f = fixture(true);
  f.store.db.prepare('UPDATE team_manager_settings SET agent_id=NULL WHERE workspace_id=?').run(f.scope.workspaceId);
  expect(await f.state()).toEqual({manager:null,missing:'none'});
});
