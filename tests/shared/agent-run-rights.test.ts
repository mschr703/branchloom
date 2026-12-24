import { describe, expect, it } from 'vitest';
import { profileRights, runRights } from '../../src/shared/agent-run-rights';

describe('what a profile may do in an automatic run', () => {
  it('names only what Branchloom sets itself or what stands in the profile', () => {
    expect(runRights({ kind: 'codex', args: [] })).toEqual({ type: 'sandbox' });
    expect(runRights({ kind: 'claude', args: [] })).toEqual({ type: 'files' });
    expect(runRights({ kind: 'claude', args: ['--permission-mode', 'acceptEdits'] })).toEqual({ type: 'files' });
    expect(runRights({ kind: 'claude', args: ['--permission-mode', 'plan', '--permission-mode=auto'] })).toEqual({ type: 'mode', mode: 'auto' });
    expect(runRights({ kind: 'gemini', args: ['--yolo'] })).toEqual({ type: 'program' });
    expect(runRights({ kind: 'antigravity', args: [] })).toEqual({ type: 'program' });
    expect(runRights({ kind: 'custom', args: ['{prompt}'] })).toEqual({ type: 'program' });
  });

  it('names the argument that keeps the profile from starting, without its value', () => {
    expect(runRights({ kind: 'claude', args: ['--dangerously-skip-permissions'] })).toEqual({ type: 'refused', argument: '--dangerously-skip-permissions' });
    expect(runRights({ kind: 'claude', args: ['--permission-mode', 'bypassPermissions'] })).toEqual({ type: 'refused', argument: '--permission-mode bypassPermissions' });
    expect(runRights({ kind: 'claude', args: ['--add-dir=/shared/notes'] })).toEqual({ type: 'refused', argument: '--add-dir' });
  });

  it('adds commands only where the project allows them and the profile does not decide itself', () => {
    expect(runRights({ kind: 'claude', args: ['--verbose'] }, true)).toEqual({ type: 'commands' });
    expect(runRights({ kind: 'claude', args: ['--permission-mode', 'acceptEdits'] }, true)).toEqual({ type: 'files' });
    expect(runRights({ kind: 'claude', args: ['--settings=own.json'] }, true)).toEqual({ type: 'files' });
    expect(runRights({ kind: 'claude', args: ['--permission-mode', 'plan'] }, true)).toEqual({ type: 'mode', mode: 'plan' });
    expect(runRights({ kind: 'claude', args: ['--add-dir', '/data'] }, true)).toEqual({ type: 'refused', argument: '--add-dir' });
    expect(runRights({ kind: 'codex', args: [] }, true)).toEqual({ type: 'sandbox' });
    expect(runRights({ kind: 'custom', args: [] }, true)).toEqual({ type: 'program' });
  });

  it('leaves the answer to the project where only a profile is shown', () => {
    expect(profileRights({ kind: 'claude', args: [] })).toEqual({ type: 'project' });
    expect(profileRights({ kind: 'claude', args: ['--permission-mode', 'acceptEdits'] })).toEqual({ type: 'files' });
    expect(profileRights({ kind: 'codex', args: [] })).toEqual({ type: 'sandbox' });
  });
});
