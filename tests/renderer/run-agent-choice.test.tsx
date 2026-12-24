// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { RunAgentChoice, useRunSettings } from '../../src/renderer/components/RunAgentChoice';
import type { AgentPreset } from '../../src/shared/types';

const agents: AgentPreset[] = [{ id: 'claude', name: 'Synthetic Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true },
  { id: 'own', name: 'Synthetic CLI', kind: 'custom', command: 'synthetic', args: [], model: null, enabled: true }];
let host: HTMLElement, root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

function Choice({ last = '' }: { last?: string }) {
  const [own, setId] = useState('');
  const id = own || last;
  const chosen = agents.find(agent => agent.id === id);
  return <RunAgentChoice language="de" agents={agents} chosen={chosen} settings={useRunSettings({ id: 'card' }, chosen, null)} disabled={false}
    label={agent => agent.name} onAgent={setId} />;
}

it('keeps the field while an agent is chosen and shows model and level below it', async () => {
  await act(async () => root.render(<Choice />));
  const field = host.querySelector('select')!, details = host.querySelector('details')!;
  expect(details.open).toBe(true);
  expect(host.querySelector('summary')!.hidden).toBe(true);
  expect(host.querySelector('.agent-setup-level')).toBeNull();
  const choose = (id: string) => act(async () => { field.value = id; field.dispatchEvent(new Event('change', { bubbles: true })); });
  await choose('claude');
  // Whoever chooses with the arrow keys must not lose the field.
  expect(host.querySelector('select')).toBe(field);
  expect(details.open).toBe(true);
  expect(host.querySelector('summary')!.hidden).toBe(false);
  expect(host.querySelector('.agent-setup-level')).not.toBeNull();
  await choose('own');
  expect(host.querySelector('select')).toBe(field);
  expect(host.querySelector('.agent-setup-level')).toBeNull();
});

it('closes again when the agent of the last run becomes known only after opening the card', async () => {
  await act(async () => root.render(<Choice />));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  await act(async () => root.render(<Choice last="claude" />));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(host.querySelector('details')!.open).toBe(false);
  expect(host.querySelector('summary')!.textContent).toContain('Synthetic Claude');
});
