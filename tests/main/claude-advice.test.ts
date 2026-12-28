import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withModelCalls } from '../../src/main/model-calls';
import { discussProject } from '../../src/main/project-chat';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { claudeFailures } from '../../src/shared/claude-failures';
import { claudeStandIn, type Start, type Turn } from './claude-stand-in';
import { planningProject } from './planning-paths';

const question = 'Was fehlt noch beim Menü?';
const reply = { answer: 'Das Menü ist noch offen.', basis: 'general', organizeGoal: '' };
const told: Turn = { answer: { ...reply, citedSourceIds: [], organizeFrom: 'cards', organizeIdeaIds: [], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '',
  suggestionSteps: [], suggestionBoxes: [], suggestionLines: [], changeCards: [], changeOld: '', changeTitle: '', changeMark: 'none', changeColumn: '', changeDue: '', changePriority: 'keep' } };
const toldTeam: Turn = { answer: { ...reply, citedMessageIds: [], citedCardIds: [] } };
type Choice = { args?: string[]; own?: string | null; model?: string | null; effort?: 'low' | 'high' | 'xhigh' | null };

/** The real conversation starts a stand-in program. No Claude Code, no account and no model takes part. */
function setup(turns: Turn[], { args = [], own = null, model = null, effort = null }: Choice = {}) {
  const claude = claudeStandIn(...turns), { store, projectId } = planningProject({ model: null, effort: null });
  const agent = store.saveAgent({ name: 'Clara', kind: 'claude', command: claude.command, args, model: own, enabled: true });
  return { store, projectId, agent, claude, model, effort };
}
function privately(turns: Turn[], choice?: Choice) {
  const f = setup(turns, choice);
  f.store.saveWorkflowAgentSettings({ agentId: f.agent.id, model: f.model, effort: f.effort });
  return { ...f, ask: async () => (await withModelCalls(f.store.db, 'discussProject', { projectId: f.projectId }, () =>
    discussProject(f.store, { projectId: f.projectId, turns: [{ role: 'user', text: question }] }))).answer };
}
function inTeam(turns: Turn[], choice?: Choice) {
  const f = setup(turns, choice), { credential } = createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic', projectId: f.projectId, ownerName: 'Owner' });
  saveTeamManagerSettings(f.store, { credential, expectedRevision: 0, agentId: f.agent.id, model: f.model, effort: f.effort, initiative: 'attentive' });
  const { id } = postTeamProjectMessage(f.store, { credential, projectId: f.projectId, mutationId: randomUUID(), body: question }).message;
  return { ...f, ask: async () => (await withModelCalls(f.store.db, 'requestTeamManagerReply', f.projectId, () =>
    requestTeamManagerReply(f.store, { credential, projectId: f.projectId, sourceMessageId: id, question, mutationId: randomUUID() }))).reply.body };
}
const given = ({ args }: Start, flag: string) => args.flatMap((arg, index) => arg === flag ? [args[index + 1]] : []);
const places = [['private', privately, told], ['team', inTeam, toldTeam]] as const;

afterEach(() => { vi.unstubAllEnvs(); });

describe.each(places)('a question to Claude Code in the %s conversation', (_place, open, good) => {
  it('starts it without tools, settings, a saved conversation or the options of the profile', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'synthetic'); vi.stubEnv('SOME_PRIVATE_VALUE', 'private');
    const f = open([good], { args: ['--dangerously-skip-permissions'], own: 'model-of-the-profile', model: 'chosen-model', effort: 'high' });
    expect(await f.ask()).toBe(reply.answer);
    expect(f.store.usageSessions({ projectId: f.projectId, since: new Date(Date.now() - 86_400_000).toISOString() }).calls)
      .toMatchObject([{ purpose: 'manager', provider: 'claude', model: 'chosen-model', agentId: f.agent.id, agentName: f.agent.name }]);
    const starts = f.claude.starts(), start = starts[0]!;
    expect(starts).toHaveLength(1);
    expect(given(start, '--tools')).toEqual(['']);
    expect(given(start, '--setting-sources')).toEqual(['']);
    expect(given(start, '--permission-mode')).toEqual(['dontAsk']);
    expect(start.args).toEqual(expect.arrayContaining(['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']));
    expect(start.args).not.toContain('--dangerously-skip-permissions');
    expect([given(start, '--model'), given(start, '--effort')]).toEqual([['chosen-model'], ['high']]);
    expect(JSON.parse(given(start, '--json-schema')[0]!)).toMatchObject({ type: 'object', additionalProperties: false });
    expect(start.env.ANTHROPIC_API_KEY).toBe('synthetic');
    expect(start.env).not.toHaveProperty('SOME_PRIVATE_VALUE');
  });

  it('hands over the material on standard input, in an empty folder that is gone afterwards', async () => {
    const f = open([good]);
    await f.ask();
    const [start] = f.claude.starts(), { type, message } = JSON.parse(start!.stdin) as { type: string; message: { role: string; content: { type: string; text: string }[] } };
    expect([type, message.role, message.content.map(part => part.type)]).toEqual(['user', 'user', ['text']]);
    expect(message.content[0]!.text).toContain(question);
    expect(start!.args.join(' ')).not.toContain(question);
    expect(start!.files).toEqual([]);
    expect(start!.cwd).not.toContain(f.store.project(f.projectId).path);
    expect(existsSync(start!.cwd)).toBe(false);
  });

  it('takes the model of the profile and leaves the rest to the program', async () => {
    const f = open([good, good], { own: 'model-of-the-profile' });
    await f.ask();
    f.store.saveAgent({ ...f.agent, model: null });
    await f.ask();
    expect(f.claude.starts().map(start => [given(start, '--model'), given(start, '--effort')])).toEqual([[['model-of-the-profile'], []], [[], []]]);
  });

  it('counts the call with its tokens', async () => {
    const f = open(['limit', good]);
    await expect(f.ask()).rejects.toThrow();
    await f.ask();
    const { calls } = f.store.usageSessions({ projectId: f.projectId, since: new Date(Date.now() - 60_000).toISOString() });
    expect(calls!.map(({ purpose, completed, tokens }) => ({ purpose, completed, tokens })).reverse()).toEqual([
      { purpose: 'manager', completed: false, tokens: undefined },
      { purpose: 'manager', completed: true, tokens: { inputTokens: 150, cachedInputTokens: 30, outputTokens: 9 } }]);
  });

  it('gives an unusable answer one second look', async () => {
    const f = open([{ answer: { answer: 'Ohne Form.' } }, good]);
    expect(await f.ask()).toBe(reply.answer);
    expect(f.claude.starts()).toHaveLength(2);
  });

  it.each<[Turn, string]>([
    ['limit', claudeFailures.limit], ['signed out', claudeFailures.login], ['key refused', claudeFailures.login],
    ['unknown model', claudeFailures.model], ['too old', claudeFailures.old],
    ['crash', 'Workflow agent failed or timed out (failed).'], ['never fits', 'Workflow agent failed or timed out (answer).'],
    ['uses a tool', 'Workflow agent failed or timed out (failed).'],
  ])('names the reason once for "%s" and answers the next question again', async (turn, reason) => {
    const f = open([turn, good]);
    await expect(f.ask()).rejects.toThrow(reason);
    expect(f.claude.starts()).toHaveLength(1);
    expect(await f.ask()).toBe(reply.answer);
  });

  it('says that Claude Code is missing, and never starts another program instead', async () => {
    const f = open([good]);
    f.store.saveAgent({ ...f.agent, command: 'claude-that-is-not-installed' });
    await expect(f.ask()).rejects.toThrow(claudeFailures.missing);
    expect(f.claude.starts()).toEqual([]);
  });
});

it('shows the chosen Claude Code as the recipient of a private conversation', () => {
  const f = privately([told], { model: 'chosen-model', effort: 'low' });
  expect(projectChatSettings(f.store).recipient).toMatchObject({ name: 'Clara', model: 'chosen-model', effort: 'low' });
  f.store.saveAgent({ ...f.agent, enabled: false });
  expect(projectChatSettings(f.store).recipient).toBeNull();
});
