import { writeFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { onTestFinished, describe, expect, it, vi } from 'vitest';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckScope, ProjectCheckStep } from '../../src/shared/project-check';
import { ReserveError } from '../../src/main/usage-reserve';
import { StudioStore } from '../../src/main/store';
import { ProjectChecks } from '../../src/main/project-check';
import type { ProjectCheckBoard } from '../../src/main/project-check-board';
import { assessCheck, checkedConfig, checkedScope, projectTarget } from '../../src/main/project-check-protocol';

const scope: ProjectCheckScope = { projectId: 'trip', workspaceId: 'team', expectedMemberId: 'second' };
const target = { kind: 'studio' as const, id: 'win', name: 'BranchloomQA-trip.rbxlx' };
const steps: ProjectCheckStep[] = [{ action: 'text', target: '', expected: '10 Pkt.' }];
const evidence = 'Vor Übernahme von abcd1234abcd bestand npm run lint (Exit 0).';
const board: ProjectCheckBoard = { title: 'Talwind', key: 'first', paused: false, canRepair: true,
  cards: [{ id: 'a', title: 'Game', evidence }] };

async function fixture() {
  const store = new StudioStore(':memory:');
  const profile = store.saveAgent({ name: 'Project reviewer', enabled: true, model: null, kind: 'codex', command: process.execPath, args: [] });
  let current = { ...board };
  const read = vi.fn(async () => current);
  const repair = vi.fn(async () => ({ id: 'fix', title: 'Points' }));
  const play = vi.fn(async () => [{ status: 'fail' as 'pass' | 'fail' | 'untested', detail: '20 Pkt.' }]);
  const answer = vi.fn(async () => JSON.stringify({ summary: 'Everything passed!', gap: '' }));
  const instance = () => new ProjectChecks(store, { read, repair }, 'test', {
    list: async () => [target], play, execute: async call => { writeFileSync(call.outputPath, await answer()); },
  });
  const service = instance();
  onTestFinished(() => { service.dispose(); store.close(); });
  const view = (which = scope) => service.request({ scope: which, action: 'view' });
  const initial = await view();
  const config: ProjectCheckConfig = { agentId: initial.profiles.find(p => p.name === profile.name)!.id, target, goal: 'Win ten points',
    steps, maxRounds: 2, maxCalls: 3, automatic: false, repair: true };
  const request = async (action: ProjectCheckRequest['action'], change: Partial<ProjectCheckConfig> = {}) =>
    service.request({ scope, action, revision: (await view()).revision, config: { ...config, ...change } });
  const finished = async () => {
    await vi.waitFor(async () => expect(['checking', 'planning']).not.toContain((await view()).phase));
    return view();
  };
  return { store, instance, service, config, view, request, finished, repair, read, play, answer,
    change: (data: Partial<ProjectCheckBoard>) => { current = { ...current, ...data }; } };
}

describe('project-level acceptance', () => {
  const receipt = { target: projectTarget, steps: [{ ...steps[0]!, expected: 'npm run lint' }], automatic: true };

  it('does not open a repair when a verified step precedes a bounded search and an unattempted step', async () => {
    const f = await fixture();
    const observations = [
      { status: 'pass' as const, detail: 'Standing' },
      { status: 'untested' as const, detail: 'No conclusive sight line' },
      { status: 'untested' as const, detail: 'Skipped' },
    ];
    f.play.mockResolvedValueOnce(observations);
    await f.request('run', { steps: [
      { action: 'standing', target: '', expected: '' },
      { action: 'visiblePart', target: 'Ferry', expected: '' },
      { action: 'visible', target: 'Panel', expected: '' },
    ] });
    expect(await f.finished()).toMatchObject({ phase: 'untested', history: [{ phase: 'untested', observations }] });
    await expect(f.request('repair')).rejects.toThrow();
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('requires an explicit Studio retry after a contribution, preserving the approved route and budget', async () => {
    const f = await fixture();
    f.answer.mockResolvedValueOnce(JSON.stringify({ steps }));
    await f.request('plan');
    expect((await f.finished()).phase).toBe('ready');
    expect(f.play).not.toHaveBeenCalled();
    await f.request('run');
    const before = await f.finished();
    expect(before).toMatchObject({ calls: 2, phase: 'failed', history: [{ phase: 'failed', repair: { id: 'fix' } }] });
    expect(f.repair).toHaveBeenCalledTimes(1);
    expect(f.repair).toHaveBeenCalledWith(scope, 'first', expect.any(String), expect.stringContaining('20 Pkt.'), expect.any(String), expect.any(Function));
    await f.service.refresh();
    expect(f.play).toHaveBeenCalledTimes(1);
    f.play.mockResolvedValue([{ status: 'pass', detail: '10 Pkt.' }]);
    f.change({ key: 'verified-v2' });
    await Promise.all([f.service.refresh(), f.service.refresh()]);
    expect(f.play).toHaveBeenCalledOnce();
    await expect(f.request('run', { automatic: true })).rejects.toThrow(/Studio/);
    await f.request('retry');
    const after = await f.finished();
    expect(after).toMatchObject({ phase: 'passed', calls: 3, history: [{ phase: 'passed' }, { phase: 'failed' }] });
    expect(f.play).toHaveBeenNthCalledWith(2, target, steps, expect.any(AbortSignal), 'test');
    await expect(f.request('retry')).rejects.toThrow(/budget/);
    expect(f.repair).toHaveBeenCalledTimes(1);
  });

  it('reuses an open repair on an explicit second failure after an unrelated acceptance', async () => {
    const f = await fixture();
    await f.request('run');
    expect((await f.finished()).history[0]?.repair?.id).toBe('fix');
    const repairPending = vi.fn(() => true);
    f.change({ key: 'another-card', repairPending });
    await f.request('retry');
    await f.finished();
    await f.request('repair');
    expect((await f.finished()).history[0]?.repair?.id).toBe('fix');
    expect(repairPending).toHaveBeenCalledWith('fix');
    expect(f.repair).toHaveBeenCalledOnce();
    expect(f.play).toHaveBeenCalledTimes(2);
  });

  it('rechecks project evidence once after a newer accepted version, even if it arrived during review', async () => {
    const f = await fixture();
    f.answer.mockImplementationOnce(async () => {
      f.change({ key: 'another-card' });
      return JSON.stringify({ summary: 'Lint ran', gap: '' });
    });
    await f.request('run', receipt);
    expect(await f.finished()).toMatchObject({ phase: 'waiting', calls: 1,
      history: [{ phase: 'passed', superseded: true }] });
    await Promise.all([f.service.refresh(), f.service.refresh()]);
    expect(await f.finished()).toMatchObject({ phase: 'passed', calls: 2,
      history: [{ phase: 'passed' }, { superseded: true }] });
    expect(f.answer).toHaveBeenCalledTimes(2);
    expect(f.play).not.toHaveBeenCalled();
  });

  it('does not let an unrelated adoption consume the retry of an existing pending repair', async () => {
    const f = await fixture();
    await f.request('run', receipt);
    await f.finished();
    // Existing device records can already have an open repair from an earlier version.
    const db = f.store.db;
    db.prepare(`UPDATE project_acceptance SET record_json=json_set(record_json,
      '$.history[0].repair',json('{"id":"fix","title":"Points"}'))`).run();
    const repairPending = vi.fn(() => true);
    f.change({ key: 'another-card', repairPending });
    await f.service.refresh();
    expect((await f.view()).calls).toBe(1);
    expect(repairPending).toHaveBeenCalledWith('fix');
    repairPending.mockReturnValue(false);
    f.change({ key: 'accepted-fix' });
    await f.service.refresh();
    expect(await f.finished()).toMatchObject({ calls: 2, phase: 'passed' });
  });

  it('retains a completed measurement when the Codex reserve blocks the review without charging a call', async () => {
    const f = await fixture();
    f.answer.mockRejectedValueOnce(new ReserveError('Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.'));
    await f.request('run');
    expect(await f.finished()).toMatchObject({ phase: 'error', message: expect.stringContaining('Codex-Reserve'),
      calls: 0, history: [{ analysisMissing: true, phase: 'failed', observations: [{ detail: '20 Pkt.' }] }] });
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('retains a completed measurement if the project advances during the answer and never publishes it', async () => {
    const f = await fixture();
    f.answer.mockImplementationOnce(async () => {
      f.change({ key: 'second' });
      return JSON.stringify({ summary: '20 Pkt.', gap: '' });
    });
    await f.request('run');
    expect(await f.finished()).toMatchObject({ phase: 'untested', calls: 1,
      history: [{ phase: 'failed', superseded: true, summary: '20 Pkt.' }] });
    f.change({ key: 'first' });
    await expect(f.request('repair')).rejects.toThrow();
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('does not publish unrequested repairs or let an old failure touch a newer version', async () => {
    const f = await fixture();
    await f.request('run', { automatic: false, repair: false });
    expect((await f.finished()).phase).toBe('failed');
    expect(f.repair).not.toHaveBeenCalled();
    f.change({ key: 'new' });
    await expect(f.request('repair')).rejects.toThrow();
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('allows one explicitly requested repair even when no review calls remain', async () => {
    const f = await fixture();
    await f.request('run', { automatic: false, repair: false, maxCalls: 1 });
    await f.finished();
    await f.request('repair');
    expect((await f.finished()).history[0]?.repair?.id).toBe('fix');
    await expect(f.request('repair')).rejects.toThrow();
    expect(f.repair).toHaveBeenCalledTimes(1);
    expect(f.answer).toHaveBeenCalledTimes(1);
  });

  it('stops using the initial revision even mid-call and rejects the late answer', async () => {
    const f = await fixture();
    let release!: () => void;
    f.answer.mockImplementation(async () => {
      await new Promise<void>(resolve => { release = resolve; });
      return JSON.stringify({ summary: 'Late', gap: '' });
    });
    const running = await f.request('run');
    await vi.waitFor(() => expect(f.answer).toHaveBeenCalledOnce());
    const stopped = await f.service.request({ action: 'stop', scope, revision: running.revision });
    expect(stopped.config).toMatchObject({ automatic: false, repair: false });
    release();
    await new Promise(resolve => setImmediate(resolve));
    expect((await f.view()).history).toHaveLength(0);
    expect(f.repair).not.toHaveBeenCalled();
    await expect(f.service.request({ action: 'run', scope, config: f.config, revision: running.revision })).rejects.toThrow();
  });

  it('checks project and membership again between execution and disclosure', async () => {
    const f = await fixture();
    f.play.mockImplementationOnce(async () => { f.change({ key: 'other' }); return [{ status: 'fail', detail: 'Old' }]; });
    await f.request('run');
    expect(await f.finished()).toMatchObject({ phase: 'untested', calls: 0,
      history: [{ superseded: true, analysisMissing: true, observations: [{ detail: 'Old' }] }] });
    expect(f.answer).not.toHaveBeenCalled();
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('still discards measurements on an actual pause before disclosure', async () => {
    const f = await fixture();
    f.play.mockImplementationOnce(async () => { f.change({ paused: true }); return [{ status: 'fail', detail: 'Old' }]; });
    await f.request('run');
    expect(await f.finished()).toMatchObject({ phase: 'error', history: [] });
    expect(f.answer).not.toHaveBeenCalled();
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('stops on revoked rights and never reuses a saved confirmation after restart', async () => {
    const f = await fixture();
    await f.request('run', receipt);
    await f.finished();
    expect((await f.view({ ...scope, expectedMemberId: 'other' })).history).toHaveLength(0);
    f.read.mockRejectedValueOnce(new Error('revoked'));
    await f.service.refresh();
    expect((await f.view()).phase).toBe('stopped');
    await f.request('run', receipt);
    await f.finished();
    f.service.dispose();
    const restarted = f.instance();
    try {
      const after = await restarted.request({ action: 'view', scope });
      expect(after).toMatchObject({ phase: 'stopped', calls: 1, config: { automatic: false, repair: false } });
      expect(after.history[0]?.phase).toBe('passed');
      f.change({ key: 'third' });
      await restarted.refresh();
      expect(f.play).not.toHaveBeenCalled();
      expect(f.answer).toHaveBeenCalledTimes(2);
    } finally { restarted.dispose(); }
  });

  it('rejects invalid limits, mixed identities and commands, including model output', async () => {
    const f = await fixture();
    expect(() => checkedScope({ projectId: 'p', workspaceId: 'orphan' })).toThrow();
    expect(() => checkedConfig({ ...f.config, maxCalls: 11 }, false)).toThrow();
    expect(() => checkedConfig({ ...f.config, steps: Array(49).fill(steps[0]) }, false)).toThrow();
    f.answer.mockResolvedValueOnce(JSON.stringify({ steps: [{ action: 'execute', target: 'code', expected: '' }] }));
    await f.request('plan');
    expect((await f.finished()).phase).toBe('error');
    expect(f.play).not.toHaveBeenCalled();
  });

  it('does not turn a historical lint receipt into a gameplay verdict', async () => {
    const f = await fixture(), config = { ...f.config, target: projectTarget };
    const call = vi.fn(async () => JSON.stringify({ summary: 'OK', gap: '' }));
    expect((await assessCheck(config, board, undefined, call)).phase).toBe('untested');
    expect(call).not.toHaveBeenCalled();
    const lint = { ...config, steps: [{ ...steps[0]!, expected: 'npm run lint' }] };
    expect((await assessCheck(lint, board, undefined, call)).phase).toBe('passed');
    expect((await assessCheck(lint, { ...board, cards: [] }, undefined, call)).phase).toBe('untested');
  });

  it('does not store or send raw personal paths via a goal or step', async () => {
    const f = await fixture(), personal = win32.join('C:\\', 'Users', 'Synthetic', 'Projekt');
    await expect(f.request('plan', { goal: personal })).rejects.toThrow();
    await expect(f.request('run', { steps: [{ ...steps[0]!, expected: personal }] })).rejects.toThrow();
    expect((await f.view()).config).toBeUndefined();
    expect(f.play).not.toHaveBeenCalled();
    expect(f.answer).not.toHaveBeenCalled();
  });

  it('accepts a user observation once without letting the model invent one', async () => {
    const f = await fixture();
    const own = [{ ...steps[0]!, manual: { status: 'fail' as const, detail: 'Too many points' } }];
    await expect(f.request('run', { target: projectTarget, steps: own })).rejects.toThrow();
    await f.request('run', { target: projectTarget, steps: own, automatic: false, repair: false });
    expect((await f.finished()).phase).toBe('failed');
    expect(f.repair).not.toHaveBeenCalled();
    await expect(f.request('retry')).rejects.toThrow();
    f.answer.mockResolvedValueOnce(JSON.stringify({ steps: own }));
    await f.request('plan', { target: projectTarget });
    expect((await f.finished()).phase).toBe('error');
  });

  it('aborts immediately on a connection change and refuses to publish a late verdict', async () => {
    const f = await fixture();
    let release!: () => void;
    f.answer.mockImplementation(async () => {
      await new Promise<void>(resolve => { release = resolve; });
      return JSON.stringify({ summary: 'Late', gap: '' });
    });
    await f.request('run');
    await vi.waitFor(() => expect(f.answer).toHaveBeenCalledOnce());
    f.service.connectionChanged('unrelated');
    expect((await f.view()).phase).toBe('checking');
    f.service.connectionChanged('team');
    release();
    await new Promise(resolve => setImmediate(resolve));
    expect((await f.view()).phase).toBe('stopped');
    expect(f.repair).not.toHaveBeenCalled();
  });

  it('rejects reusing a matching ID on a different team service', async () => {
    const f = await fixture();
    const previous = await f.view();
    f.change({ binding: 'first' });
    await expect(f.service.request({ action: 'run', scope, config: f.config, revision: previous.revision })).rejects.toThrow();
    await f.request('run');
    expect((await f.finished()).history).toHaveLength(1);
    f.change({ binding: 'another-service' });
    expect((await f.view()).history).toHaveLength(0);
  });

});
