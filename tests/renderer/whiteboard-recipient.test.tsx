// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot, WhiteboardNode } from '../../src/shared/types';
import { recipientChanged } from '../../src/shared/project-chat';

vi.mock('@xyflow/react', async () => {
  const React = await import('react');
  const none = () => null;
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    useNodesState: (initial: unknown[]) => { const [nodes, set] = React.useState(initial); return [nodes, set, () => undefined]; },
    ReactFlow: ({ children, onInit }: { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      React.useEffect(() => { onInit({ fitView: async () => true, screenToFlowPosition: (at: unknown) => at }); }, [onInit]);
      return <div>{children}</div>;
    },
    NodeResizer: none, Background: none, Controls: none, MiniMap: none,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

const node = (id: string, x: number) => ({ id, projectId: 'p', title: id, description: '', x, y: 80, width: 220, height: null,
  shape: 'card', reference: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }) as WhiteboardNode;
const agents = [{ id: 'a', name: 'Planer' }, { id: 'b', name: 'Prüferin' }].map(agent =>
  ({ ...agent, kind: 'codex', command: 'codex', args: [], model: 'plan-model', enabled: true })) as unknown as ProjectSnapshot['agents'];
const planner = { key: 'k1', name: 'Planer', kind: 'codex', model: 'plan-model', effort: 'medium' };
const reviewer = { key: 'k2', name: 'Prüferin', kind: 'claude', model: 'plan-model', effort: null };

beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
afterEach(() => { vi.unstubAllGlobals(); });

async function open(chosen: typeof planner | typeof reviewer | null, onOpenAgents = vi.fn()) {
  const saved = [node('Hafen', 0), node('Wald', 240)];
  const choice = { current: chosen as typeof planner | typeof reviewer | null };
  const settings = vi.fn(async () => ({ agentId: choice.current === null ? null : choice.current.key === 'k1' ? 'a' : 'b',
    model: null, effort: null, recipient: choice.current }));
  const save = vi.fn(async ({ agentId }: { agentId: string }) => {
    choice.current = agentId === 'a' ? planner : reviewer;
    return { agentId, model: null, effort: null };
  });
  const ask = vi.fn().mockResolvedValue({ answer: 'Erst der Hafen.', sources: [], connections: [], citedNodeIds: [], citedProjectSourceIds: [],
    projectSources: [], indexedAt: null, suggestedTitle: '', suggestedDescription: '', suggestedNodeId: '' });
  vi.stubGlobal('studio', { whiteboard: async () => ({ nodes: saved, edges: [] }), whiteboardFreeLines: async () => [],
    workflowAgentSettings: settings, saveWorkflowAgentSettings: save, discussWhiteboardSelection: ask });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); });
  await act(async () => root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Demo' }, cards: [], agents } as unknown as ProjectSnapshot}
    mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} onOpenAgents={onOpenAgents} />));
  const find = <T extends HTMLElement = HTMLElement>(query: string) => document.querySelector<T>(query);
  const click = async (query: string) => act(async () => find(query)!.click());
  const type = async (text: string) => act(async () => {
    const field = find<HTMLTextAreaElement>('.wb-discussion textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.wb-select-all');
  return { find, click, type, ask, save, choice, onOpenAgents,
    line: () => find('.wb-recipient')?.textContent, send: () => find<HTMLButtonElement>('.wb-chat-submit')! };
}

it('names agent, model and level before sending and asks exactly this choice', async () => {
  const page = await open(planner);
  expect(page.line()).toContain('Empfänger · Planer · Codex · plan-model · Medium');
  expect(page.ask).not.toHaveBeenCalled();
  await page.click('.wb-chat-submit');
  expect(page.ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: 'k1' }));
  expect(page.find('.wb-discussion-answer')?.textContent).toContain('Erst der Hafen.');
  // The same agent continues without another question.
  await page.click('.wb-chat-submit');
  expect(page.ask).toHaveBeenCalledTimes(2);
});

it('offers a deliberate choice when no agent is set and never picks one alone', async () => {
  const page = await open(null);
  expect(page.send().disabled).toBe(true);
  expect(page.line()).not.toContain('Empfänger');
  await page.type('Was fehlt noch?');
  await page.click('.wb-recipient .project-agent-choose');
  const picker = page.find<HTMLSelectElement>('.project-agent-picker select')!;
  expect(picker.value).toBe('');
  await act(async () => { picker.value = 'b'; picker.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(page.save).not.toHaveBeenCalled();
  await page.click('.project-agent-picker .secondary-button');
  expect(page.save).toHaveBeenCalledExactlyOnceWith({ agentId: 'b', model: null, effort: null });
  expect(page.line()).toContain('Prüferin · Claude Code');
  expect(page.find<HTMLTextAreaElement>('.wb-discussion textarea')!.value).toBe('Was fehlt noch?');
  await page.click('.wb-chat-submit');
  expect(page.ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: 'k2', question: 'Was fehlt noch?' }));
});

it('leads to the agents when the choice needs a new profile', async () => {
  const page = await open(null);
  await page.click('.wb-recipient .project-agent-choose');
  await page.click('.project-agent-open-agents');
  expect(page.onOpenAgents).toHaveBeenCalledOnce();
});

it('keeps a refused question, shows the new agent and asks before the conversation moves to it', async () => {
  const page = await open(planner);
  await page.click('.wb-chat-submit');
  await page.type('Und danach?');
  page.choice.current = reviewer;
  page.ask.mockRejectedValueOnce(new Error(`Error invoking remote method 'studio:discussWhiteboardSelection': Error: ${recipientChanged}`));
  await page.click('.wb-chat-submit');
  expect(page.find('.wb-discussion [role="alert"]')?.textContent).toContain('Es wurde nichts gesendet');
  expect(page.line()).toContain('Prüferin · Claude Code');
  expect(page.find<HTMLTextAreaElement>('.wb-discussion textarea')!.value).toBe('Und danach?');
  expect(page.send().disabled).toBe(true);
  await page.click('.wb-recipient [role="alert"] button');
  expect(page.send().disabled).toBe(false);
  await page.click('.wb-chat-submit');
  expect(page.ask).toHaveBeenLastCalledWith(expect.objectContaining({ recipientKey: 'k2', question: 'Und danach?',
    history: [expect.anything(), { role: 'assistant', text: 'Erst der Hafen.' }] }));
  expect(page.ask).toHaveBeenCalledTimes(3);
});
