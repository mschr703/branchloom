import { execFileSync } from 'node:child_process';
import { expect, it, onTestFinished } from 'vitest';
import { decideDecisionDraft, suggestDecisions } from '../../src/main/decisions';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { exchangeManagerDecisions } from '../../src/main/manager-run-decisions';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { integrateResultBatch, previewResultBatch, resultBatchCandidates, resultBatchHistory } from '../../src/main/result-batch';
import { captureRunGit, recordSessionLaunch, recordSessionStartPackage } from '../../src/main/session-evidence';
import { commit, finishedCard, git, put } from './finished-card';

function cafe() {
  const f = finishedCard({ title: 'Drink prices' });
  onTestFinished(() => f.remove());
  const { cardId, columnId, projectId, repo, store, agentId } = f;
  const checkout = store.createCard({ projectId, columnId, title: 'Order a drink' }).id;
  put(repo, 'package.json', JSON.stringify({ private: true, scripts: { test: 'node check.cjs combined' } }));
  put(repo, 'prices.cjs', 'module.exports = { coffee: 3, tea: 2 };\n');
  put(repo, 'order.cjs', "module.exports = (item, coins) => ({ item, coins: coins - require('./prices.cjs')[item] });\n");
  put(repo, 'check.cjs', [
    "const assert = require('node:assert/strict');",
    "const prices = require('./prices.cjs'), order = require('./order.cjs');",
    "assert.deepEqual(order('tea', 10), { item: 'tea', coins: 8 });",
    "assert.deepEqual(order('coffee', 10), { item: 'coffee', coins: 10 - prices.coffee });",
    "if (process.argv[2] === 'combined') assert.deepEqual(order('coffee', 10), { item: 'coffee', coins: 10 });",
  ].join('\n'));
  commit(repo);
  const base = git(repo, 'rev-parse', 'HEAD');
  const begin = (id: string) => {
    const path = f.folder(id);
    const session = reserveCardSession(store, { cardId: id, agentId, worktreePath: path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
      promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
    recordSessionStartPackage(store, session.id, { characters: 10, parts: [{ id: 'title', characters: 10 }], left: [] });
    return session;
  };
  const approve = (cards: string[]) => {
    const words = 'Only coffee is free. Keep all other prices.';
    const [draft] = suggestDecisions(store, projectId, [{ decision: words, reason: '', words, cards, replaces: [] }], words);
    decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, language: 'en' });
  };
  const selection = { projectId, cardIds: [cardId, checkout] };
  return { ...f, begin, base, checkout, approve, selection, apply: (previewToken: string) =>
    integrateResultBatch(store, { ...selection, confirm: true, previewToken }) };
}

it('blocks a stale individual and joint approval but preserves an unrelated card after the proposal is kept', async () => {
  const f = cafe();
  for (const id of f.selection.cardIds) {
    await f.finish(f.begin(id), cwd => { put(cwd, id + '.txt', 'unchanged terms'); commit(cwd); });
  }
  enqueueIntegration(f.store, f.cardId);
  expect(prepareIntegration(f.store, f.cardId).state).toBe('ready');
  const preview = previewResultBatch(f.store, f.selection);
  f.approve([f.cardId]);
  expect(prepareIntegration(f.store, f.cardId)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('decision') });
  // It stays in sight with what changed, but only the other card is still free.
  expect(Object.fromEntries(resultBatchCandidates(f.store, f.projectId).map(row => [row.cardId, row.requirements]))).toStrictEqual({
    [f.cardId]: { changed: [{ kind: 'decision', change: 'new', text: 'Only coffee is free. Keep all other prices.', via: 'direct' }], nearby: [] },
    [f.checkout]: undefined,
  });
  await expect(f.apply(preview.previewToken)).rejects.toThrow('decision');
  expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
}, 120_000);

it.each([true, false])('checks the actual combined order after two green isolated runs, zero-price fallback bug %s', async bug => {
  const f = cafe();
  const priceRun = f.begin(f.cardId);
  f.approve(f.selection.cardIds);
  const { receipt } = exchangeManagerDecisions(f.store, priceRun.id, { decisions: 'read' }) as { receipt: string };
  const isolated = (cwd: string) => { commit(cwd); execFileSync(process.execPath, ['check.cjs'], { cwd, windowsHide: true }); };
  await f.finish(priceRun, cwd => {
    put(cwd, 'prices.cjs', 'module.exports = { coffee: 0, tea: 2 };\n');
    isolated(cwd);
    exchangeManagerDecisions(f.store, priceRun.id, { decisions: 'reply', receipt, outcome: 'considered' });
  });
  await f.finish(f.begin(f.checkout), cwd => {
    put(cwd, 'order.cjs', "const prices = require('./prices.cjs');\nmodule.exports = (item, coins) => ({ item, coins: coins - (prices[item] " + (bug ? '||' : '??') + " 1) });\n");
    isolated(cwd);
  });
  const preview = previewResultBatch(f.store, f.selection);
  if (bug) {
    await expect(f.apply(preview.previewToken)).rejects.toThrow('fehlgeschlagen');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(resultBatchHistory(f.store, f.projectId)).toEqual([]);
  } else {
    const done = await f.apply(preview.previewToken);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(done.integratedHead);
    execFileSync(process.execPath, ['check.cjs', 'combined'], { cwd: f.repo, windowsHide: true });
    expect(resultBatchHistory(f.store, f.projectId)).toEqual([done]);
  }
}, 120_000);
