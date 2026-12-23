// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ColumnFlowSettings } from '../../src/renderer/components/ColumnFlowSettings';
import { LocalWorkflowSettings } from '../../src/renderer/components/LocalWorkflowSettings';
import type { PhaseRules } from '../../src/shared/phase-rules';
import type { Column, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00Z';
const rule = (start: PhaseRules['start']): PhaseRules => ({ start, access: 'profile', next: 'project', nextColumnId: null });
const column = (id: string, position: number, more: Partial<Column> = {}): Column =>
  ({ id, projectId: 'p', name: id, position, autoStart: false, agentId: 'codex', model: null, effort: null, ...more });
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [column('Plan', 0), column('Build', 1), column('Check', 2, { autoStart: true }), column('Done', 3, { agentId: null })],
  phaseRules: { Build: rule('ask'), Check: rule('auto') },
  cards: [], agents: [{ id: 'codex', name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: { snapshot: vi.fn().mockResolvedValue(snapshot), phasePreview: vi.fn(() => new Promise(() => {})) } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

it('names in the project settings how the agent of a column starts, in the words of its rule', async () => {
  await act(async () => root.render(<LocalWorkflowSettings projectId="p" path="Projekt" language="de" />));
  const words = Object.fromEntries([...host.querySelectorAll('.local-workflow-settings > dl:last-child > div')].map(item =>
    [item.querySelector('dt')!.textContent, item.querySelector('small')?.textContent ?? item.querySelector('dd')!.textContent]));
  expect(words).toEqual({ Plan: 'Nichts starten', Build: 'Start anbieten, ich gebe ihn frei', Check: 'Agent sofort starten', Done: 'Noch kein Agent zugewiesen.' });
});

it('leaves the start to the rule below the agent and does not call an offered start manual', async () => {
  for (const item of snapshot.columns.slice(0, 3)) {
    await act(async () => root.render(<ColumnFlowSettings key={item.id} column={item} snapshot={snapshot} mutate={action => action()}
      onSelectCard={() => undefined} deleteReason="" />));
    expect(host.querySelector('[aria-labelledby="column-agent-title"] > p')!.textContent).toBe('Local Codex');
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="Wenn eine Karte hier ankommt"]')!.value).toBe({ Plan: 'none', Build: 'ask', Check: 'auto' }[item.id]);
  }
});
