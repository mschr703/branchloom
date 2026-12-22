import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codexManagerEfforts, codexModels } from '../../src/main/codex-manager-efforts';

let home = '';
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'branchloom-codex-models-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

function catalog(models: unknown, fetchedAt = new Date(Date.now() - 60_000).toISOString()) {
  writeFileSync(join(home, 'models_cache.json'), JSON.stringify({ fetched_at: fetchedAt, models }));
}
const levels = (...names: string[]) => names.map(effort => ({ effort, description: 'Synthetic' }));

it('lists every advertised level in a fixed order and marks models the CLI hides', () => {
  catalog([
    { slug: 'model-a', supported_reasoning_levels: levels('ultra', 'xhigh', 'low', 'persistent') },
    { slug: 'model-b', visibility: 'hide', supported_reasoning_levels: levels('medium') },
    { slug: 'model-c', visibility: 'list', supported_reasoning_levels: [] },
  ]);
  expect(codexModels(home)).toEqual([
    { id: 'model-a', efforts: ['low', 'xhigh', 'ultra'] },
    { id: 'model-b', efforts: ['medium'], hidden: true },
    { id: 'model-c', efforts: [] },
  ]);
  // The isolated text launcher accepts fewer levels than a card run.
  expect([...codexManagerEfforts(home)]).toEqual([['model-a', ['low', 'xhigh']], ['model-b', ['medium']]]);
});

it('offers nothing from a stale, ambiguous, malformed or missing catalog', () => {
  expect(codexModels(home)).toEqual([]);
  const model = { slug: 'model-a', supported_reasoning_levels: levels('high') };
  catalog([model], new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString());
  expect(codexModels(home)).toEqual([]);
  catalog([model, model, { slug: 'model-b', supported_reasoning_levels: levels('low') }]);
  expect(codexModels(home)).toEqual([{ id: 'model-b', efforts: ['low'] }]);
  catalog([{ slug: '--config', supported_reasoning_levels: levels('high') }, { slug: 'two words' }, { slug: 7 }]);
  expect(codexModels(home)).toEqual([]);
  writeFileSync(join(home, 'models_cache.json'), '{');
  expect(codexModels(home)).toEqual([]);
});
