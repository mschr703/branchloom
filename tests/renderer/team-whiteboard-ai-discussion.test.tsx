// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { WhiteboardChat, useWhiteboardChatHost } from '../../src/renderer/components/WhiteboardChat';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { TeamWhiteboardAiDiscussion } from '../../src/renderer/components/TeamWhiteboardAiDiscussion';
import type { TeamWhiteboardAiReply } from '../../src/shared/team-whiteboard-ai';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX, whiteboardManagerChanged } from '../../src/shared/team-whiteboard-ai';
import { recipientChanged } from '../../src/shared/project-chat';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

const workspaceId = 'workspace';
const projectId = 'project';
const memberId = 'member';
const nodeId = 'node';
const source = { id: nodeId, title: 'Saved plan', description: 'Build a page', revision: 1,
  planState: 'draft' as const };
const snapshot = { projectId, revision: 1, nodes: [source], edges: [] } as TeamWhiteboardSnapshot;
const reply: TeamWhiteboardAiReply = { workspaceId, projectId, memberId,
  sourceFingerprint: 'a'.repeat(64), sources: [source], connections: [],
  answer: 'Build the page, then review it.', citedNodeIds: [nodeId], model: 'qwen3:4b-instruct' };
const previousStudio = window.studio;
const workflowAgent = { key: 'w1', name: 'Planer', kind: 'codex', model: 'plan-model', effort: 'medium' };
const workflowAgentSettings = async () => ({ agentId: 'a', model: null, effort: null, recipient: workflowAgent });
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true); });
afterEach(() => { vi.unstubAllGlobals(); });
afterEach(() => { Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });

async function typeInto(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => { setter!.call(textarea, value); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
}

function mount(api: Record<string, unknown>) {
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const view = (currentSnapshot = snapshot, actor = memberId, selectedIds = [nodeId]) => <TeamWhiteboardAiDiscussion key={actor}
    workspaceId={workspaceId} projectId={projectId} memberId={actor} snapshot={currentSnapshot}
    nodeIds={selectedIds} canShare unavailable={false} />;
  return { host, root, view, unmount: async () => { await act(async () => { root.unmount(); }); host.remove(); } };
}

function codexControls(host: HTMLElement) {
  const provider = () => host.querySelector<HTMLSelectElement>('[data-team-wb-ai="provider"]')!;
  const button = (action: string) => host.querySelector<HTMLButtonElement>(`[data-team-wb-ai="${action}"]`);
  const choose = async (value: string) => {
    await act(async () => { provider().value = value; provider().dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const click = async (action: string) => act(async () => button(action)!.click());
  return { provider, button, choose, click };
}

it('requires a separate Codex confirmation for every question and never transfers answers between providers', async () => {
  const codexReply = { ...reply, provider: 'codex', model: 'Codex · Standard' };
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue(codexReply);
  const shareTeamWhiteboardAiDraft = vi.fn();
  const mounted = mount({ workflowAgentSettings, discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft });
  const { provider, button, choose, click } = codexControls(mounted.host);
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    expect(provider().value).toBe('');
    await choose('codex');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    expect(button('confirm')).toBeNull();
    await click('review');
    expect(mounted.host.textContent).toContain('an OpenAI');
    expect(discussTeamWhiteboardSelection).not.toHaveBeenCalled();
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'Review this?');
    expect(button('confirm')).toBeNull();
    await click('review');
    await click('confirm');
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledExactlyOnceWith({
      workspaceId, projectId, provider: 'codex', recipientKey: 'w1', question: 'Review this?', nodeIds: [nodeId],
      consent: { confirmed: true, expectedMemberId: memberId, expectedBoardRevision: 1 },
    });
    expect(mounted.host.textContent).toContain(reply.answer);
    expect(button('confirm')).toBeNull();
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'And now?');
    await click('review');
    expect(mounted.host.textContent).toContain('Fragen und Antworten');
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledOnce();
    await click('confirm');
    expect(discussTeamWhiteboardSelection.mock.calls[1]![0]).toMatchObject({
      provider: 'codex', question: 'And now?', history: [{ question: 'Review this?', reply: codexReply }],
      consent: { confirmed: true, expectedMemberId: memberId, expectedBoardRevision: 1 },
    });
    await choose('ollama');
    expect(mounted.host.textContent).not.toContain(reply.answer);
    expect(mounted.host.querySelector('.team-wb-ai-history')).toBeNull();
    expect(shareTeamWhiteboardAiDraft).not.toHaveBeenCalled();
  } finally { await mounted.unmount(); }
});

it('invalidates Codex confirmation when a snapshot changes, protects local attachments and never falls back', async () => {
  const discussTeamWhiteboardSelection = vi.fn().mockRejectedValue(new Error('Codex offline'));
  const mounted = mount({ workflowAgentSettings, discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft: vi.fn() });
  const { provider, button, choose, click } = codexControls(mounted.host);
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await choose('codex');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'Question');
    await click('review');
    const changed = { ...snapshot, revision: 2 };
    await act(async () => { mounted.root.render(mounted.view(changed)); });
    expect(button('confirm')).toBeNull();
    await click('review');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find(item => item.textContent === 'Abbrechen')!.click(); });
    expect(button('confirm')).toBeNull();
    expect(discussTeamWhiteboardSelection).not.toHaveBeenCalled();
    await click('review');
    await click('confirm');
    expect(provider().value).toBe('codex');
    expect(mounted.host.textContent).toContain('Codex offline');
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledOnce();
    expect(button('confirm')).toBeNull();
    expect(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!.value).toBe('Question');
    await act(async () => { mounted.root.render(mounted.view({ ...changed,
      nodes: [{ ...snapshot.nodes[0]!, localAttachment: true }] })); });
    expect(button('review')!.disabled).toBe(true);
    expect(mounted.host.textContent).toContain('lokale Anhänge');
  } finally { await mounted.unmount(); }
});

it('asks a local model without sending a team message until a separate click', async () => {
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue(reply);
  const shareTeamWhiteboardAiDraft = vi.fn().mockResolvedValue({ message: { projectId, authorId: memberId,
    mutationId: 'unused', body: 'unused' }, repeated: false });
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledWith({ workspaceId, projectId, nodeIds: [nodeId], question: 'What next?', model: 'qwen3:4b-instruct', thinkingMode: 'fast' });
    expect(mounted.host.textContent).toContain('Build the page, then review it.');
    expect(mounted.host.textContent).toContain('Saved plan · Revision 1 · Entwurf');
    expect(shareTeamWhiteboardAiDraft).not.toHaveBeenCalled();
    const share = [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Als meinen Entwurf teilen')!;
    expect(share.disabled).toBe(false);
  } finally { await mounted.unmount(); }
});

it('keeps a local source-bound transcript and passes it to a follow-up without sharing', async () => {
  const second = { ...reply, answer: 'Review the saved page before release.' };
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValueOnce(reply).mockResolvedValueOnce(second);
  const shareTeamWhiteboardAiDraft = vi.fn();
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(mounted.host.textContent).toContain('Rückfrage an die AI');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'How should we check it?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Rückfrage aus Quellen')!.click(); });
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledTimes(2);
    expect(discussTeamWhiteboardSelection.mock.calls[1]![0]).toMatchObject({
      question: 'How should we check it?', history: [{ question: 'What next?', reply }],
    });
    expect(mounted.host.querySelector('.team-wb-ai-history')?.textContent).toContain('What next?');
    expect(mounted.host.querySelector('.team-wb-ai-answer')?.textContent).toContain(second.answer);
    expect(shareTeamWhiteboardAiDraft).not.toHaveBeenCalled();
    const changed = { ...snapshot, nodes: [{ ...source, revision: 2 }] } as TeamWhiteboardSnapshot;
    await act(async () => { mounted.root.render(mounted.view(changed)); });
    expect(mounted.host.querySelector('.team-wb-ai-history')).toBeNull();
    expect(mounted.host.textContent).not.toContain(second.answer);
  } finally { await mounted.unmount(); }
});

it('drops a pending follow-up and transcript when its saved source changes', async () => {
  let finish!: (value: TeamWhiteboardAiReply) => void;
  const pending = new Promise<TeamWhiteboardAiReply>((resolve) => { finish = resolve; });
  const second = { ...reply, answer: 'This late answer must stay hidden.' };
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValueOnce(reply).mockReturnValueOnce(pending);
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft: vi.fn() });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What changed?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Rückfrage aus Quellen')!.click(); });
    const changed = { ...snapshot, nodes: [{ ...source, revision: 2 }] } as TeamWhiteboardSnapshot;
    await act(async () => { mounted.root.render(mounted.view(changed)); });
    expect(mounted.host.querySelector('.team-wb-ai-history')).toBeNull();
    expect(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')?.value).toBe('What changed?');
    await act(async () => { finish(second); });
    expect(mounted.host.textContent).not.toContain(second.answer);
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledTimes(2);
  } finally { await mounted.unmount(); }
});

it('offers the model standard mode and drops an old answer when the mode changes', async () => {
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue(reply);
  const shareTeamWhiteboardAiDraft = vi.fn();
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    const mode = mounted.host.querySelector<HTMLSelectElement>('.team-wb-ai-mode select')!;
    expect(mode.value).toBe('fast');
    await act(async () => { mode.value = 'standard'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledWith(expect.objectContaining({ thinkingMode: 'standard' }));
    expect(mounted.host.textContent).toContain(reply.answer);
    await act(async () => { mode.value = 'fast'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mounted.host.textContent).not.toContain(reply.answer);
    expect([...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Als meinen Entwurf teilen')).toBeUndefined();
    expect(shareTeamWhiteboardAiDraft).not.toHaveBeenCalled();
  } finally { await mounted.unmount(); }
});

it('suggests installed local models and keeps manual entry available when Ollama is offline', async () => {
  const localOllamaModels = vi.fn().mockResolvedValue(['gemma4', 'qwen3:4b-instruct']);
  const mounted = mount({ localOllamaModels });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await act(async () => {
      const details = mounted.host.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(localOllamaModels).toHaveBeenCalledOnce();
    expect([...mounted.host.querySelectorAll('datalist option')].map((option) => option.getAttribute('value')))
      .toEqual(['gemma4', 'qwen3:4b-instruct']);
    expect(mounted.host.textContent).toContain('2 installierte Modelle');
    expect((mounted.host.querySelector('input[list]') as HTMLInputElement).value).toBe('qwen3:4b-instruct');
  } finally { await mounted.unmount(); }

  const offline = mount({ localOllamaModels: vi.fn().mockRejectedValue(new Error('offline')) });
  try {
    await act(async () => { offline.root.render(offline.view()); });
    await codexControls(offline.host).choose('ollama');
    await act(async () => {
      const details = offline.host.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(offline.host.textContent).toContain('Modellname kann manuell eingegeben werden');
    expect((offline.host.querySelector('input[list]') as HTMLInputElement).disabled).toBe(false);
  } finally { await offline.unmount(); }
});

it('waits for installed model discovery before sending a question', async () => {
  let finish!: (models: string[]) => void;
  const models = new Promise<string[]>((resolve) => { finish = resolve; });
  const mounted = mount({ localOllamaModels: vi.fn().mockReturnValue(models),
    discussTeamWhiteboardSelection: vi.fn() });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await act(async () => {
      const details = mounted.host.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    const ask = [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!;
    expect(ask.disabled).toBe(true);
    await act(async () => { finish(['gemma4']); });
    expect(ask.disabled).toBe(false);
    expect((mounted.host.querySelector('input[list]') as HTMLInputElement).value).toBe('gemma4');
  } finally { await mounted.unmount(); }
});

it('shows a readable missing-model error without Electron IPC wording', async () => {
  const mounted = mount({ discussTeamWhiteboardSelection: vi.fn().mockRejectedValue(new Error(
    "Error invoking remote method 'studio:discussTeamWhiteboardSelection': Error: Local Ollama rejected the question (HTTP 404). Check the installed model.")),
    shareTeamWhiteboardAiDraft: vi.fn() });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(mounted.host.querySelector('[role="alert"]')?.textContent)
      .toBe('Dieses Modell ist in Ollama nicht installiert. Wähle ein installiertes Modell.');
    expect(mounted.host.textContent).not.toContain('Error invoking remote method');
  } finally { await mounted.unmount(); }
});

it('shares only under the current human member after clicking the explicit action', async () => {
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue(reply);
  const shareTeamWhiteboardAiDraft = vi.fn(async (input: { reply: TeamWhiteboardAiReply; mutationId: string; body: string }) => ({
    message: { id: 'message', projectId, authorId: memberId, mutationId: input.mutationId,
      authorName: 'Synthetic member', body: TEAM_WHITEBOARD_AI_MESSAGE_PREFIX + input.body, createdAt: '2026-11-30T00:00:00Z' }, repeated: false,
  }));
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(shareTeamWhiteboardAiDraft).not.toHaveBeenCalled();
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Als meinen Entwurf teilen')!.click(); });
    expect(shareTeamWhiteboardAiDraft).toHaveBeenCalledOnce();
    expect(shareTeamWhiteboardAiDraft.mock.calls[0]![0].reply).toEqual(reply);
    expect(shareTeamWhiteboardAiDraft.mock.calls[0]![0].body).toContain('Build the page');
    expect(mounted.host.textContent).toContain('Keine Planfreigabe.');
  } finally { await mounted.unmount(); }
});

it('clears the model answer when the saved source changes or the member switches', async () => {
  const mounted = mount({ discussTeamWhiteboardSelection: vi.fn().mockResolvedValue(reply),
    shareTeamWhiteboardAiDraft: vi.fn() });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(mounted.host.textContent).toContain('Build the page, then review it.');
    const changed = { ...snapshot, nodes: [{ ...source, revision: 2 }] } as TeamWhiteboardSnapshot;
    await act(async () => { mounted.root.render(mounted.view(changed)); });
    expect(mounted.host.textContent).not.toContain('Build the page, then review it.');
    expect(mounted.host.textContent).toContain('Bitte erneut fragen');
    await act(async () => { mounted.root.render(mounted.view(changed, 'other-member')); });
    expect(mounted.host.textContent).not.toContain('Build the page, then review it.');
  } finally { await mounted.unmount(); }
});

it('allows a new question after selection changes during a pending model answer', async () => {
  let finish!: (value: TeamWhiteboardAiReply) => void;
  const pending = new Promise<TeamWhiteboardAiReply>((resolve) => { finish = resolve; });
  const discussTeamWhiteboardSelection = vi.fn().mockImplementationOnce(() => pending).mockResolvedValue(reply);
  const mounted = mount({ discussTeamWhiteboardSelection, shareTeamWhiteboardAiDraft: vi.fn() });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'First question');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    expect(mounted.host.textContent).toContain('Prüft Quellen');
    await act(async () => { mounted.root.render(mounted.view(snapshot, memberId, ['another-node'])); });
    expect(mounted.host.textContent).toContain('Antwort aus Quellen');
    await act(async () => { finish(reply); });
    expect(mounted.host.textContent).not.toContain('Build the page, then review it.');
  } finally { await mounted.unmount(); }
});

it('unlocks the composer after a source revision changes during a pending share', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => { finish = resolve; });
  const mounted = mount({ discussTeamWhiteboardSelection: vi.fn().mockResolvedValue(reply),
    shareTeamWhiteboardAiDraft: vi.fn().mockReturnValue(pending) });
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await codexControls(mounted.host).choose('ollama');
    await typeInto(mounted.host.querySelector<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!, 'What next?');
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')!.click(); });
    await act(async () => { [...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Als meinen Entwurf teilen')!.click(); });
    const changed = { ...snapshot, nodes: [{ ...source, revision: 2 }] } as TeamWhiteboardSnapshot;
    await act(async () => { mounted.root.render(mounted.view(changed)); });
    expect(mounted.host.textContent).toContain('Bitte erneut fragen');
    expect([...mounted.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort aus Quellen')?.disabled).toBe(false);
    await act(async () => { finish({ message: { projectId, authorId: memberId, mutationId: 'late', body: 'late' } }); });
    expect(mounted.host.textContent).not.toContain('Im Teamgespräch als dein AI-Entwurf geteilt');
  } finally { await mounted.unmount(); }
});

function PrivateHost({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const host = useWhiteboardChatHost(projectId, visible, () => { setVisible(true); return true; });
  return <WhiteboardChat.Provider value={host.bridge}>
    <aside>{children}</aside>
    <div data-private-slot ref={host.setSlot} hidden={!host.active} />
    {!host.active && <span>Other private conversation</span>}
  </WhiteboardChat.Provider>;
}

it('opens the current manager in private and detaches the selection without leaking it to a new conversation', async () => {
  const manager = { name:'Ria', kind:'codex', key:'profile1', model:'example-model', effort:'high' };
  const whiteboardManager = vi.fn().mockResolvedValue({ manager });
  const localOllamaModels = vi.fn();
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue({ ...reply, model:'Codex · example-model',
    provider:'codex', managerKey:manager.key });
  const mounted = mount({ whiteboardManager, workflowAgentSettings, localOllamaModels, discussTeamWhiteboardSelection });
  const { host } = mounted;
  const { provider, click, choose } = codexControls(host);
  const launch = async () => act(async () => host.querySelector<HTMLButtonElement>('aside button')!.click());
  try {
    await act(async () => { mounted.root.render(<PrivateHost>{mounted.view()}</PrivateHost>); });
    expect(whiteboardManager).not.toHaveBeenCalled();
    await launch();
    expect(whiteboardManager).toHaveBeenCalledExactlyOnceWith({workspaceId,projectId,memberId});
    expect(host.querySelector('aside textarea')).toBeNull();
    expect(host.querySelector('[data-private-slot]')?.textContent).toContain('Saved plan');
    expect(provider().value).toBe('manager');
    expect(provider().selectedOptions[0]!.textContent).toContain('Ria');
    expect(host.querySelector('[data-team-wb-ai="recipient"]')?.textContent).toContain('Ria · Codex · example-model · High');
    expect(localOllamaModels).not.toHaveBeenCalled();
    expect(discussTeamWhiteboardSelection).not.toHaveBeenCalled();
    await typeInto(host.querySelector('textarea')!, 'Sort the selected notes');
    await click('review');
    expect(discussTeamWhiteboardSelection).not.toHaveBeenCalled();
    await click('confirm');
    expect(discussTeamWhiteboardSelection.mock.calls[0]?.[0]).toMatchObject({
      workspaceId,projectId,managerKey:manager.key,provider:'codex',nodeIds:[nodeId],
      consent:{ confirmed:true, expectedMemberId:memberId, expectedBoardRevision:1 },
    });
    expect(host.querySelector('[data-private-slot]')?.textContent).toContain(reply.answer);
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-chat-context button')!.click());
    expect(host.textContent).toContain('Other private conversation');
    expect(host.textContent).not.toContain('Saved plan');
    whiteboardManager.mockResolvedValue({ manager: null, missing: 'none' });
    await launch();
    expect(provider().value).toBe('');
    expect(host.querySelector('textarea')!.disabled).toBe(true);
    expect(host.textContent).not.toContain(reply.answer);
    expect(localOllamaModels).not.toHaveBeenCalled();
    await choose('codex');
    expect(host.querySelector('textarea')!.disabled).toBe(false);
  } finally { await mounted.unmount(); }
});

const ria = { name:'Ria', kind:'claude', key:'profile1', model:'example-model', effort:'high' };
const openChat = (host: HTMLElement) => act(async () => host.querySelector<HTMLButtonElement>('aside button')!.click());
const missingLine = (host: HTMLElement) => host.querySelector('[data-team-wb-ai="missing"]');

it.each([
  ['none', 'noch kein Manager gewählt'], ['unusable', 'nicht einsatzbereit'], ['rights', 'Rechten'],
  ['paused', 'pausiert'], ['unreachable', 'nicht geprüft'],
])('says why the manager is missing (%s) and leaves the choice to the person', async (missing, text) => {
  const whiteboardManager = vi.fn().mockResolvedValue({ manager: null, missing });
  const localOllamaModels = vi.fn(), discussTeamWhiteboardSelection = vi.fn();
  const mounted = mount({ whiteboardManager, localOllamaModels, workflowAgentSettings, discussTeamWhiteboardSelection });
  const { host } = mounted;
  const { provider, click, choose } = codexControls(host);
  try {
    await act(async () => { mounted.root.render(<PrivateHost>{mounted.view()}</PrivateHost>); });
    await openChat(host);
    expect(missingLine(host)?.textContent).toContain(text);
    expect(provider().value).toBe('');
    expect(localOllamaModels).not.toHaveBeenCalled();
    whiteboardManager.mockResolvedValue({ manager: ria });
    await click('recheck');
    expect(whiteboardManager).toHaveBeenCalledTimes(2);
    expect(provider().value).toBe('manager');
    expect(missingLine(host)).toBeNull();
    // A deliberate other choice needs no reminder of the missing manager.
    whiteboardManager.mockResolvedValue({ manager: null, missing });
    await choose('codex');
    expect(missingLine(host)).toBeNull();
    expect(discussTeamWhiteboardSelection).not.toHaveBeenCalled();
  } finally { await mounted.unmount(); }
});

it('shows the new manager after a refused question and keeps the text unsent', async () => {
  const whiteboardManager = vi.fn().mockResolvedValueOnce({ manager: ria })
    .mockResolvedValue({ manager: { ...ria, key:'profile2', effort:'low' } });
  const discussTeamWhiteboardSelection = vi.fn().mockRejectedValueOnce(
    new Error(`Error invoking remote method 'studio:discussTeamWhiteboardSelection': Error: ${whiteboardManagerChanged}`));
  const mounted = mount({ whiteboardManager, discussTeamWhiteboardSelection });
  const { host } = mounted;
  const { provider, button, click } = codexControls(host);
  try {
    await act(async () => { mounted.root.render(<PrivateHost>{mounted.view()}</PrivateHost>); });
    await openChat(host);
    await typeInto(host.querySelector('textarea')!, 'Sort the selected notes');
    expect(host.querySelector('[data-team-wb-ai="recipient"]')?.textContent).toContain('Ria · Claude Code · example-model · High. Claude Code nutzt Anthropic.');
    expect(button('review')?.textContent).toBe('Anfrage an Claude Code prüfen');
    await click('review');
    expect(host.querySelector('[role="group"]')?.textContent).toContain('Verbindungen an Anthropic.');
    expect(button('confirm')?.textContent).toBe('Einmal an Claude Code senden');
    await click('confirm');
    expect(whiteboardManager).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-team-wb-ai="recipient"]')?.textContent).toContain('Low');
    expect(host.querySelector('textarea')!.value).toBe('Sort the selected notes');
    expect(host.querySelector('[role="status"].team-wb-ai-notice')?.textContent).toContain('hat sich geändert');
    expect(button('confirm')).toBeNull();
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledOnce();
    discussTeamWhiteboardSelection.mockResolvedValue({ ...reply, model:'Codex · example-model', provider:'codex', managerKey:'profile2' });
    await click('review');
    await click('confirm');
    expect(discussTeamWhiteboardSelection.mock.calls[1]![0]).toMatchObject({ managerKey:'profile2', question:'Sort the selected notes' });
    expect(host.textContent).toContain(reply.answer);
  } finally { await mounted.unmount(); }
});

it('keeps the private conversation when the manager cannot be checked for a moment', async () => {
  const whiteboardManager = vi.fn().mockResolvedValue({ manager: ria });
  const discussTeamWhiteboardSelection = vi.fn().mockResolvedValue({ ...reply, model:'Codex · example-model', provider:'codex', managerKey:ria.key });
  const mounted = mount({ whiteboardManager, discussTeamWhiteboardSelection });
  const { host } = mounted;
  const { provider, click } = codexControls(host);
  try {
    await act(async () => { mounted.root.render(<PrivateHost>{mounted.view()}</PrivateHost>); });
    await openChat(host);
    await typeInto(host.querySelector('textarea')!, 'Sort the selected notes');
    await click('review');
    await click('confirm');
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-chat-context button')!.click());
    whiteboardManager.mockResolvedValue({ manager: null, missing: 'unreachable' });
    await openChat(host);
    expect(provider().value).toBe('manager');
    expect(host.textContent).toContain(reply.answer);
    expect(missingLine(host)?.textContent).toContain('nicht geprüft');
    whiteboardManager.mockResolvedValue({ manager: null, missing: 'rights' });
    await click('recheck');
    expect(provider().value).toBe('');
    expect(host.textContent).not.toContain(reply.answer);
    expect(missingLine(host)?.textContent).toContain('Rechten');
  } finally { await mounted.unmount(); }
});

it('names the workflow agent before sending and never lets a changed one answer unseen', async () => {
  const settings = vi.fn().mockResolvedValueOnce({ agentId:'a', recipient:null }).mockImplementation(workflowAgentSettings);
  const discussTeamWhiteboardSelection = vi.fn().mockRejectedValueOnce(new Error(recipientChanged));
  const mounted = mount({ workflowAgentSettings: settings, discussTeamWhiteboardSelection });
  const { host } = mounted;
  const { button, choose, click } = codexControls(host);
  const line = () => host.querySelector('[data-team-wb-ai="recipient"]')?.textContent;
  try {
    await act(async () => { mounted.root.render(mounted.view()); });
    await choose('codex');
    expect(settings).toHaveBeenLastCalledWith('private');
    expect(line()).toContain('Noch kein Agent für Gespräche gewählt');
    await typeInto(host.querySelector('textarea')!, 'What next?');
    expect(button('review')!.disabled).toBe(true);
    await click('recheck');
    expect(line()).toContain('Planer · Codex · plan-model · Medium');
    await click('review');
    settings.mockResolvedValue({ agentId:'a', recipient:{ ...workflowAgent, key:'w2', effort:'high' } });
    await click('confirm');
    expect(discussTeamWhiteboardSelection.mock.calls[0]![0]).toMatchObject({ recipientKey:'w1' });
    expect(line()).toContain('High');
    expect(host.querySelector('.team-wb-ai-error')?.textContent).toContain('Es wurde nichts gesendet');
    expect(host.querySelector('textarea')!.value).toBe('What next?');
    expect(button('confirm')).toBeNull();
    expect(discussTeamWhiteboardSelection).toHaveBeenCalledOnce();
  } finally { await mounted.unmount(); }
});
