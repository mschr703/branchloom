import { describe, expect, it } from 'vitest';
import { runRights } from '../../src/shared/agent-run-rights';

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
});
