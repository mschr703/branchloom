import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDeviceManager, runIsolatedTextReview } from '../../src/main/device-manager-cli';
import { runTeamSpecialist } from '../../src/main/team-manager-specialist-cli';
import { claudeFailures } from '../../src/shared/claude-failures';
import { deviceManagerErrors, deviceManagerFailure } from '../../src/shared/device-manager';
import type { AgentPreset } from '../../src/shared/types';
import type { CodexTokenUsage } from '../../src/shared/usage';
import { claudeStandIn, hideInstalledPrograms, type Start, type Turn } from './claude-stand-in';

const clara: AgentPreset = { id: 'clara', name: 'Clara', kind: 'claude', command: 'claude', args: [], model: null, enabled: true };
const schema = { type: 'object', additionalProperties: false, required: ['answer'], properties: { answer: { type: 'string' } } };
const words = (value: unknown) => {
  const { answer } = value as { answer: unknown };
  if (typeof answer !== 'string') throw new Error('Unusable');
  return answer;
};
type Change = { agent?: Partial<AgentPreset>; signal?: AbortSignal; effort?: 'low' | 'xhigh'; limit?: number; onUsage?: (usage: CodexTokenUsage) => void };

/** The managers, the planning and the reviewers of a plan ask this way. They name the program, never a path. */
function ask(turn: Turn | null, { agent, signal = new AbortController().signal, effort, limit, onUsage }: Change = {}) {
  const claude = claudeStandIn(...turn ? [turn] : []);
  vi.stubEnv('PATH', turn ? claude.path : '');
  if (!turn) hideInstalledPrograms(claude.folder);
  return { ...claude, answer: runIsolatedTextReview({ ...clara, ...agent }, signal, schema, 'Was fehlt?', words, onUsage, undefined, effort, limit) };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('advice from Claude Code on the isolated path', () => {
  it('brings one checked answer and what it cost', async () => {
    const onUsage = vi.fn(), f = ask({ answer: { answer: 'Das Menü.' } }, { agent: { model: 'sonnet' }, effort: 'low', onUsage });
    await expect(f.answer).resolves.toBe('Das Menü.');
    expect(onUsage.mock.calls).toEqual([[{ inputTokens: 150, cachedInputTokens: 30, outputTokens: 9 }]]);
    const [start] = f.starts(), { args, cwd, files, stdin } = start!;
    expect(f.starts()).toHaveLength(1);
    expect([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1], args[args.indexOf('--tools') + 1]]).toEqual(['sonnet', 'low', '']);
    expect([args.join(' ').includes('Was fehlt?'), stdin.includes('Was fehlt?')]).toEqual([false, true]);
    expect(files).toEqual([]);
    expect(existsSync(cwd)).toBe(false);
  });

  it.each<[Turn, string]>([
    ['signed out', claudeFailures.login], ['key refused', claudeFailures.login], ['limit', claudeFailures.limit],
    ['unknown model', claudeFailures.model], ['too old', claudeFailures.old],
    ['crash', 'DEVICE_MANAGER_FAILED'], ['uses a tool', 'DEVICE_MANAGER_FAILED'],
    ['never fits', deviceManagerErrors.invalidAnswer], [{ answer: { answer: 7 } }, deviceManagerErrors.invalidAnswer],
  ])('names the reason: %s', async (turn, reason) => {
    await expect(ask(turn).answer).rejects.toThrow(new Error(reason));
  });

  it('says that the program is missing', async () => {
    await expect(ask(null).answer).rejects.toThrow(new Error(claudeFailures.missing));
  });

  it('speaks for the manager of a team, told what it is there for', async () => {
    const reply = { answer: 'Beide Karten hängen zusammen.', references: [1, 2], proposals: [], draft: null };
    const claude = claudeStandIn({ answer: reply }), cards = ['Anmeldung', 'Sitzung'].map((title, i) => ({ number: i + 1, title, column: 'Planung', activity: 'Kein aktiver Lauf gemeldet', linked: false }));
    vi.stubEnv('PATH', claude.path);
    await expect(runDeviceManager({ agent: clara, signal: new AbortController().signal, question: 'Was gehört zusammen?', cards, effort: 'xhigh' }))
      .resolves.toMatchObject({ answer: reply.answer, references: [1, 2] });
    const [{ args }] = claude.starts() as [Start];
    expect(args[args.indexOf('--effort') + 1]).toBe('xhigh');
    expect(args).not.toContain('--model');
    expect(args[args.indexOf('--system-prompt') + 1]).toContain('You advise people on their project');
  });

  it('takes the part of a specialist in the team', async () => {
    const opinion = { role: 'design', observation: 'Die Ansicht ist offen.', question: 'Welche Größe ist relevant?' }, claude = claudeStandIn({ answer: opinion });
    vi.stubEnv('PATH', claude.path);
    const task = { role: 'design', title: 'Anzeige', activity: 'Geplant', blocker: 'planning', trigger: 'title' } as const;
    await expect(runTeamSpecialist(clara, new AbortController().signal, task)).resolves.toEqual(opinion);
    await expect(runTeamSpecialist({ ...clara, args: ['--extra'] }, new AbortController().signal, task)).rejects.toThrow('DEVICE_MANAGER_PROFILE');
    expect(claude.starts()).toHaveLength(1);
  });

  it('ends when the time is up or the person stops it', async () => {
    await expect(ask('silent', { limit: 300 }).answer).rejects.toThrow(new Error(deviceManagerErrors.timeout));
    const controller = new AbortController(), f = ask('silent', { signal: controller.signal });
    await vi.waitFor(() => expect(f.starts()).toHaveLength(1));
    controller.abort();
    await expect(f.answer).rejects.toThrow(new Error(deviceManagerErrors.cancelled));
  });

  it('starts nothing for a profile with options of its own or another program in its place', async () => {
    for (const agent of [{ args: ['--dangerously-skip-permissions'] }, { command: '/tmp/other' }, { enabled: false }]) {
      const f = ask({ answer: { answer: 'Das Menü.' } }, { agent });
      await expect(f.answer).rejects.toThrow(new Error('DEVICE_MANAGER_FAILED'));
      expect(f.starts()).toEqual([]);
    }
  });
});

it('keeps the reason of Claude Code and still hides everything else', () => {
  for (const reason of Object.values(claudeFailures)) expect(deviceManagerFailure(new Error(reason)).message).toBe(reason);
  expect(deviceManagerFailure(new Error('Claude Code said something private.')).message).toBe(deviceManagerErrors.unavailable);
});
