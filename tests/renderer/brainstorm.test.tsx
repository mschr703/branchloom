// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import type { ProjectSnapshot } from '../../src/shared/types';

it('keeps a personal team brainstorming draft through navigation and only shares after confirmation', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const scope = { workspaceId: 'w', projectId: 'p' };
  const brainstormIdeas = vi.fn(async () => ({ reply: 'Refine?', features: [{ title: 'Sync', body: 'Sync a list.' }] }));
  const share = vi.fn(async () => 'new-node'), open = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWorkspace: async () => ({ member: { workspaceId: 'w', id: 'm' }, projects: [{ id: 'p', canEditDraft: true }] }),
    agents: async () => [{ id: 'codex', kind: 'codex', enabled: true, name: 'Local' }],
    conversationAgent: async () => ({ settings: { agentId: 'codex' }, workflowId: 'codex', overrideId: null }), brainstormIdeas, shareBrainstormFeature: share,
  });
  try {
    const view = <SharedIdeasView {...scope} onOpenWhiteboard={open} />;
    await act(async () => { root.render(view); });
    const question = host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(question, 'Personal question');
      question.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-ask button[type=submit]')!.click(); });
    expect(brainstormIdeas).toHaveBeenCalledWith({ projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' },
      includeProject: false, turns: [{ role: 'user', text: 'Personal question' }] });
    await act(async () => { root.render(null); });
    await act(async () => { root.render(view); });
    expect(host.textContent).toContain('Personal question');
    await act(async () => { host.querySelector<HTMLButtonElement>('.brainstorm-feature .text-button')!.click(); });
    expect(share).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.brainstorm-feature .secondary-button')!.click(); });
    expect(share).toHaveBeenCalledWith({ ...scope, title: 'Sync', body: 'Sync a list.', expectedMemberId: 'm', mutationId: expect.any(String) });
    await act(async () => { host.querySelector<HTMLButtonElement>('.brainstorm-feature .text-button')!.click(); });
    expect(open).toHaveBeenCalledWith('new-node');
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('lets a proposing member submit only the approved feature, never an acceptance or the private discussion', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  const prototype = HTMLDialogElement.prototype;
  const stubbed = !prototype.showModal;
  if (stubbed) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  }
  const projectId = 'proposal-project', workspaceId = 'team', expectedMemberId = 'member';
  const feature = { title: 'Search', body: 'Find by name.' };
  const node = { id: 'public', shape: 'card', title: feature.title, description: feature.body, projectId, planState: 'draft', revision: 1 };
  const submit = vi.fn(async input => ({ request: { ...input, status: 'pending', requestMutationId: input.mutationId,
    requesterId: expectedMemberId } }));
  const accept = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWorkspace: async () => ({ member: { workspaceId, id: expectedMemberId, role: 'member' }, projects: [
      { id: projectId, canProposePlan: true, canEditDraft: true, canAcceptPlan: false }] }),
    agents: async () => [{ id: 'codex', kind: 'codex', enabled: true, name: 'Local' }],
    conversationAgent: async () => ({ settings: { agentId: 'codex' }, workflowId: 'codex', overrideId: null }),
    brainstormIdeas: async () => ({ reply: 'Private reply', features: [feature] }),
    shareBrainstormFeature: async () => node.id,
    teamWhiteboard: async () => ({ projectId, nodes: [node], revision: 1, edges: [] }),
    teamBoard: async () => ({ columns: [{ id: 'safe', startsAgent: false, name: 'Safe' }], cards: [] }),
    listTeamPlanRequests: async () => [], listTeamPlanBundles: async () => [],
    previewTeamPlanRequest: async () => ({ projectId, nodeId: node.id, targetColumnId: 'safe', mode: 'create',
      cardId: null, cardTitle: node.title, title: node.title, description: node.description,
      columnName: 'Safe', sourceRevision: 1, previewToken: 'token' }),
    submitTeamPlanRequest: submit, acceptTeamWhiteboardPromotion: accept,
  });
  const click = (css: string) => act(async () => document.querySelector<HTMLElement>(css)!.click());
  try {
    await act(async () => root.render(<SharedIdeasView workspaceId={workspaceId} projectId={projectId} />));
    const question = document.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(question, 'Private request');
      question.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('.ideas-ask button[type=submit]');
    await click('.brainstorm-feature .text-button');
    await click('.brainstorm-feature .secondary-button');
    expect(submit).not.toHaveBeenCalled();
    await click('.brainstorm-feature .secondary-button');
    const column = document.querySelector<HTMLSelectElement>('[data-wb-batch=column]')!;
    await act(async () => {
      column.value = 'safe';
      column.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('[data-wb-batch=choose]');
    await click('[data-wb-batch=prepare]');
    expect(submit).not.toHaveBeenCalled();
    await click('[data-wb-batch=confirm]');
    expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId, expectedMemberId, projectId,
      nodeId: node.id, sourceRevision: node.revision, targetColumnId: 'safe' }));
    expect(JSON.stringify(submit.mock.calls)).not.toContain('Private');
    expect(accept).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    if (stubbed) {
      Reflect.deleteProperty(prototype, 'showModal');
      Reflect.deleteProperty(prototype, 'close');
    }
  }
});

it('discusses features without a saved idea, keeps unsaved writing private and only saves the chosen proposal', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const snapshot = { project: { id: 'private' }, columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', enabled: true, kind: 'codex' }],
    queue: { state: 'off' } } as unknown as ProjectSnapshot;
  const brainstormIdeas = vi.fn(async () => ({ reply: 'Welche passt?', features: [
    { title: '1. Suchen', body: 'Schneller finden.' }, { title: 'Filtern', body: 'Listen eingrenzen.' }] }));
  const saveIdea = vi.fn(async input => ({ ...input, id: 'saved', updatedAt: '2026-03-01T10:00:00Z' }));
  const convertIdeaToCard = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { ideas: async () => [], conversationAgent: async () => ({ settings: { agentId: 'codex' }, workflowId: 'codex', overrideId: null }), brainstormIdeas, saveIdea, convertIdeaToCard });
  const type = async (selector: string, value: string) => {
    const node = host.querySelector<HTMLTextAreaElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} />); });
    await type('.ideas-note-field textarea', 'Private working text');
    await type('.ideas-ask textarea', 'Welche Funktionen?');
    const send = host.querySelector<HTMLButtonElement>('.ideas-ask button[type="submit"]')!;
    await act(async () => { send.click(); });
    expect(brainstormIdeas).toHaveBeenCalledWith({ projectId: 'private', includeProject: false,
      turns: [{ role: 'user', text: 'Welche Funktionen?' }] });
    expect(Array.from(host.querySelectorAll('.brainstorm-feature h4'), h => h.textContent)).toEqual(['1. Suchen', '2. Filtern']);
    await type('.ideas-ask textarea', 'Und die zweite?');
    await act(async () => { send.click(); });
    expect(JSON.stringify(brainstormIdeas.mock.calls[1])).toContain('2. Filtern');
    expect(JSON.stringify(brainstormIdeas.mock.calls[1])).not.toContain('1. 1. Suchen');
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('.brainstorm-feature button')[1]!.click(); });
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.brainstorm-feature .secondary-button')!.click(); });
    expect(saveIdea).toHaveBeenCalledWith(expect.objectContaining({ title: 'Filtern', category: 'backlog', turns: [] }));
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')!.value).toBe('Private working text');
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
