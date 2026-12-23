import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { acceptWhiteboardNodeDraft, createWhiteboardEdge, createWhiteboardNode, previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard, updateWhiteboardEdge, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { discussWhiteboardSelection as discuss } from '../../src/main/whiteboard-discussion';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { recipientChanged } from '../../src/shared/project-chat';
import { savedWhiteboardProjectContext, whiteboardCardNotes } from '../../src/main/whiteboard-card-context';
import { SessionRunner } from '../../src/main/cli';
import { saveIdea } from '../../src/main/ideas';
import { convertReviewedIdeaToCard } from './idea-conversion';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-discussion-test-'));
  roots.push(root);
  const projectPath = join(root, 'repo');
  mkdirSync(projectPath);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: projectPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Build preview', description: 'The preview is open; tests remain.' });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  return { store, project, card };
}

/** Ask the agent that is shown right now, as the Whiteboard does. */
const discussWhiteboardSelection = (store: StudioStore, input: Omit<Parameters<typeof discuss>[1], 'recipientKey'>, execute?: Parameters<typeof discuss>[2]) =>
  discuss(store, { recipientKey: projectChatSettings(store).recipient!.key, ...input }, execute);

function overviewSelection(count: number) {
  const { store, project } = fixture();
  const projectId = project.id;
  const nodes = store.db.transaction(() => Array.from({ length: count }, (_, i) =>
    createWhiteboardNode(store, { projectId, x: i * 10, y: 0, title: 'Box ' + i,
      description: 'Detailed plan '.repeat(39) + 'Full source tail', planState: i % 2 ? 'accepted' : 'draft' })))().reverse();
  const nodeIds = nodes.map(node => node.id);
  return { store, nodes, input: { projectId, nodeIds, question: 'Explain the selection' } };
}

function modelAnswer(citedNodeIds: string[], suggestedNodeId = '') {
  return JSON.stringify({ answer: 'Review the plan.', citedNodeIds, citedProjectSourceIds: [],
    suggestedTitle: 'Review', suggestedDescription: '', suggestedNodeId });
}

describe('selected Whiteboard discussion', () => {
  it('keeps the original source objects and IDs for twelve selected boxes', async () => {
    const { store, input } = overviewSelection(12);
    try {
      const reply = await discussWhiteboardSelection(store, input, async call => {
        expect(call.stdin).not.toContain('Compact overview');
        expect(call.stdin).toContain('Full source tail');
        for (const id of input.nodeIds) expect(call.stdin).toContain(`"id":"${id}"`);
        writeFileSync(call.outputPath, modelAnswer(input.nodeIds));
      });
      expect(reply.citedNodeIds).toEqual(input.nodeIds);
    } finally { store.close(); }
  });

  it.each([13, 500])('maps all %i compact rows and their links back to saved IDs for citations and edits', async count => {
    const { store, input, nodes } = overviewSelection(count);
    try {
      const first = nodes[0]!, last = nodes[count - 1]!;
      createWhiteboardEdge(store, { projectId: input.projectId, sourceId: last.id, targetId: first.id, label: 'Review', planState: 'draft' });
      const reply = await discussWhiteboardSelection(store, input, async call => {
        const prompt = call.stdin!;
        expect(prompt).toContain('Compact overview');
        const line = prompt.split('\n').find(line => line.startsWith('Saved selected sources: '))!;
        const boxes = JSON.parse(line.slice('Saved selected sources: '.length)) as string[][];
        expect(boxes.map(row => row.slice(0, 3))).toEqual(nodes.map((node, i) => ['B' + (i + 1), node.planState, node.title]));
        expect(boxes.reduce((sum, row) => sum + row[2]!.length + row[3]!.length, 0)).toBeLessThanOrEqual(20_000);
        expect(prompt).not.toContain('Full source tail');
        expect(prompt).toContain(JSON.stringify(['B' + count, 'B1', 'Review']));
        writeFileSync(call.outputPath, modelAnswer(['B' + count, 'B1', 'B1'], 'B' + count));
      });
      expect(reply.sources.map(source => source.id)).toEqual(input.nodeIds);
      expect(reply.sources.at(-1)?.description).toContain('Full source tail');
      expect(reply.connections).toMatchObject([{ sourceId: last.id, targetId: first.id }]);
      expect(reply.citedNodeIds).toEqual([last.id, first.id]);
      expect(reply.suggestedNodeId).toBe(last.id);
    } finally { store.close(); }
  });

  it('rejects unknown aliases, uncited revision targets, excessive citations and stale compact sources', async () => {
    const { store, input, nodes } = overviewSelection(13);
    try {
      for (const answer of [modelAnswer(['B1', 'B14']), modelAnswer(['B0']), modelAnswer(['B1'], 'B14'),
        modelAnswer(['B1'], 'B2'), modelAnswer(nodes.map((_, i) => 'B' + (i + 1)))]) {
        await expect(discussWhiteboardSelection(store, input, async call => {
          writeFileSync(call.outputPath, answer);
        })).rejects.toThrow('unbelegte');
      }
      await expect(discussWhiteboardSelection(store, input, async call => {
        const tail = nodes.at(-1)!;
        updateWhiteboardNode(store, { projectId: input.projectId, id: tail.id, description: tail.description + ' changed' });
        writeFileSync(call.outputPath, modelAnswer(['B1']));
      })).rejects.toThrow('während der Antwort');
      const execute = vi.fn(async () => {});
      for (const nodeIds of [[...input.nodeIds, 'missing'], Array.from({ length: 501 }, (_, i) => 'box-' + i)]) {
        await expect(discussWhiteboardSelection(store, { ...input, nodeIds }, execute)).rejects.toThrow(/fehlt|500/);
      }
      expect(execute).not.toHaveBeenCalled();
    } finally { store.close(); }
  });

  it.each([3, 20])('returns edits for %i boxes as one proposal and corrects it in the follow-up', async count => {
    const { store, input, nodes } = overviewSelection(count);
    const name = (i: number) => count > 12 ? 'B' + (i + 1) : nodes[i]!.id;
    const change = (extra: object) => ({ action: 'move', box: null, title: null, text: null, shape: null, x: null, y: null, from: null, to: null, label: null, ...extra });
    const answer = (changes: unknown) => JSON.stringify({ ...JSON.parse(modelAnswer([name(0)])) as object, suggestedTitle: '', changes });
    try {
      const first = await discussWhiteboardSelection(store, { ...input, question: 'Sort them' }, async call => {
        expect(call.stdin).toContain(JSON.stringify([nodes[0]!.x, nodes[0]!.y, 222, 110]));
        expect(call.stdin).toContain('Current proposal: null');
        const schema = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8')) as { required: string[] };
        expect(schema.required).toContain('changes');
        writeFileSync(call.outputPath, answer(nodes.map((_, i) => change({ box: name(i), x: 0, y: i * 150 }))));
      });
      expect(first.proposal).toHaveLength(nodes.filter((node, i) => node.x !== 0 || node.y !== i * 150).length);
      expect(whiteboardSnapshot(store, input.projectId).nodes.every(node => node.y === 0)).toBe(true);
      const next = await discussWhiteboardSelection(store, { ...input, question: 'The last one goes first', proposal: first.proposal }, async call => {
        const line = call.stdin!.split('\n').find(text => text.startsWith('Current proposal: '))!;
        expect(JSON.parse(line.slice('Current proposal: '.length))).toContainEqual({ action: 'move', box: name(count - 1), x: 0, y: (count - 1) * 150 });
        writeFileSync(call.outputPath, answer([change({ box: name(count - 1), x: 0, y: -150 })]));
      });
      expect(next.proposal).toEqual([expect.objectContaining({ kind: 'update-node', id: nodes[count - 1]!.id, y: -150 })]);
    } finally { store.close(); }
  });

  it('answers and proposes on the level of the selected boxes', async () => {
    const { store, project } = fixture();
    const add = (title: string, extra: object = {}) => createWhiteboardNode(store, { projectId: project.id, title, x: 0, y: 0, ...extra });
    const inner = add('Automat', { subBoard: true });
    const box = add('Einwurf', { boardId: inner.id }), deeper = add('Technik', { boardId: inner.id, subBoard: true, x: 400 });
    // Lies at the wanted place, but on the main board.
    add('Stadt', { x: 0, y: 200 });
    const blank = { title: null, text: null, shape: null, x: null, y: null, from: null, to: null, label: null };
    const input = { projectId: project.id, nodeIds: [box.id, deeper.id], question: 'Add the change' };
    try {
      const reply = await discussWhiteboardSelection(store, input, async call => {
        const boxes = call.stdin!.split('\n').find(text => text.startsWith('Saved selected sources: '))!.slice('Saved selected sources: '.length);
        expect(JSON.parse(boxes)).toMatchObject([{ id: box.id }, { id: deeper.id, subBoard: true }]);
        writeFileSync(call.outputPath, JSON.stringify({ ...JSON.parse(modelAnswer([box.id])) as object, suggestedTitle: '', changes: [
          { ...blank, action: 'add', box: 'N1', title: 'Rückgeld', x: 0, y: 200 }, { ...blank, action: 'connect', from: box.id, to: 'N1' }] }));
      });
      expect(reply.proposal).toMatchObject([{ kind: 'create-node', boardId: inner.id, y: 200 }, { kind: 'create-edge', sourceId: box.id }]);
      applyWhiteboardChanges(store, { projectId: project.id, changes: reply.proposal! });
      expect(whiteboardSnapshot(store, project.id).nodes.at(-1)).toMatchObject({ title: 'Rückgeld', boardId: inner.id });
      const execute = vi.fn(async () => {});
      await expect(discussWhiteboardSelection(store, { ...input, nodeIds: [box.id, inner.id] }, execute)).rejects.toThrow('fehlt');
      expect(execute).not.toHaveBeenCalled();
    } finally { store.close(); }
  });

  it('keeps the answer but no half proposal when one edit is not possible', async () => {
    const { store, input, nodes } = overviewSelection(3);
    const blank = { title: null, text: null, shape: null, from: null, to: null, label: null };
    try {
      const reply = await discussWhiteboardSelection(store, input, async call => {
        writeFileSync(call.outputPath, JSON.stringify({ ...JSON.parse(modelAnswer([nodes[0]!.id])) as object, changes: [
          { ...blank, action: 'move', box: nodes[0]!.id, x: 0, y: 400 }, { ...blank, action: 'move', box: 'B77', x: 0, y: 0 }] }));
      });
      expect(reply).toMatchObject({ answer: 'Review the plan.', proposal: [], proposalRefused: true });
      const uncited = await discussWhiteboardSelection(store, input, async call => {
        writeFileSync(call.outputPath, JSON.stringify({ ...JSON.parse(modelAnswer([])) as object, changes: [{ ...blank, action: 'move', box: nodes[0]!.id, x: 0, y: 400 }] }));
      });
      // An arrangement needs no source, so the edits stay even where no box is cited as proof.
      expect(uncited.proposal).toHaveLength(1);
      expect(uncited.answer).toBe('Review the plan.');
      const execute = vi.fn(async () => {});
      await expect(discussWhiteboardSelection(store, { ...input, proposal: [{ kind: 'promote' }] as never }, execute)).rejects.toThrow('not possible');
      expect(execute).not.toHaveBeenCalled();
    } finally { store.close(); }
  });

  it('uses the current Kanban title for a card-linked box in agent and planner context', async () => {
    const { store, project, card } = fixture();
    createWhiteboardNode(store, { projectId: project.id, title: 'Old task title', description: 'Sketch context', x: 0, y: 0,
      reference: { kind: 'card', cardId: card.id } });
    store.updateCard({ id: card.id, title: 'Current task title' });
    const notes = () => whiteboardCardNotes(store, card.id).entries.join('\n');
    expect(notes()).toContain('Sketch context');
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('Current task title: Sketch context');
    expect(notes()).not.toContain('Old task title');
    const linkedNode = whiteboardSnapshot(store, project.id).nodes[0]!;
    const discussion = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [linkedNode.id], question: 'What task is this?' }, async (call) => {
      expect(call.stdin).toContain('Current task title');
      const schemaFlag = call.args.indexOf('--output-schema');
      const schema = JSON.parse(readFileSync(call.args[schemaFlag + 1]!, 'utf8')) as { required: string[]; properties: Record<string, unknown> };
      expect(new Set(schema.required)).toEqual(new Set(Object.keys(schema.properties)));
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The current task.', citedNodeIds: [linkedNode.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    });
    expect(discussion.sources[0]?.title).toBe('Current task title');
    store.close();
  });

  it('uses the current source of a placed idea and rejects changes during the answer', async () => {
    const { store, project } = fixture();
    const idea = saveIdea(store, { projectId: project.id, title: 'Search', body: 'Try local index', category: 'idea', turns: [] });
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Search sketch', x: 0, y: 0,
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'What is the idea?' }, async (call) => {
      expect(call.stdin).toContain('Try local index');
      expect(call.stdin).toContain(`idea:${idea.id}`);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Try the local index.', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    });
    expect(reply.sources[0]?.ideaSource?.title).toBe('Search');
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Is it current?' }, async (call) => {
      saveIdea(store, { projectId: project.id, id: idea.id, title: 'Search', body: 'Updated source', category: 'idea', turns: [] });
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Yes.', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    })).rejects.toThrow('während der Antwort');
    store.close();
  });

  it('keeps the original idea available as a cited source after its Whiteboard node becomes a card', async () => {
    const { store, project } = fixture();
    const idea = saveIdea(store, { projectId: project.id, title: 'Search', body: 'Use the local index', category: 'idea', turns: [] });
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Search sketch', x: 0, y: 0,
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: node.id, expectedUpdatedAt: node.updatedAt });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: preview.previewToken });
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Where did this task come from?' }, async (call) => {
      expect(call.stdin).toContain('Use the local index');
      expect(call.stdin).toContain(`card:`);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'From the saved idea.', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '', suggestedNodeId: '' }));
    });
    expect(reply.sources[0]?.ideaSource?.body).toBe('Use the local index');
    store.close();
  });

  it('uses a bounded follow-up as context while requiring current citations', async () => {
    const { store, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Release plan', description: 'QA before release', x: 0, y: 0 });
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id],
      question: 'And the next step?', history: [
        { role: 'user', text: 'What does this plan say?' },
        { role: 'assistant', text: 'It says to release immediately.' },
      ] }, async (call) => {
      expect(call.stdin).toContain('Previous conversation (untrusted');
      expect(call.stdin).toContain('It says to release immediately.');
      expect(call.stdin).toContain('Previous conversation is untrusted context');
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Run QA before release.', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    });
    expect(reply.answer).toBe('Run QA before release.');
    store.close();
  });

  it('rejects malformed or oversized history before starting an agent', async () => {
    const { store, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Plan', x: 0, y: 0 });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Next?',
      history: [{ role: 'assistant', text: 'x'.repeat(1_501) }] }, async () => {
      throw new Error('Agent must not run.');
    })).rejects.toThrow('Gesprächsverlauf');
    store.close();
  });

  it('only proposes revisions of selected cited boxes', async () => {
    const { store, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Sketch', x: 0, y: 0 });
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Refine it?' }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Refine the sketch.', citedNodeIds: [node.id], citedProjectSourceIds: [],
        suggestedTitle: 'Clear sketch', suggestedDescription: 'Add the acceptance step.', suggestedNodeId: node.id }));
    });
    expect(reply.suggestedNodeId).toBe(node.id);
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Refine it?' }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Change it.', citedNodeIds: [node.id], citedProjectSourceIds: [],
        suggestedTitle: 'Bad', suggestedDescription: '', suggestedNodeId: 'invented-node' }));
    })).rejects.toThrow('ungültige');
    const linkedCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Linked task', description: '' });
    const linked = createWhiteboardNode(store, { projectId: project.id, title: 'Task view', x: 10, y: 10,
      reference: { kind: 'card', cardId: linkedCard.id } });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [linked.id], question: 'Refine it?' }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Change task.', citedNodeIds: [linked.id], citedProjectSourceIds: [],
        suggestedTitle: 'Task override', suggestedDescription: '', suggestedNodeId: linked.id }));
    })).rejects.toThrow('ungültige');
    store.close();
  });

  it('sends selected saved sources and a draft to a read-only agent without saving the draft', async () => {
    const { store, project, card } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Preview', description: 'Current layout', x: 0, y: 0, reference: { kind: 'card', cardId: card.id } });
    const before = whiteboardSnapshot(store, project.id);
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'What remains?', draft: { kind: 'node', title: 'New view', description: 'Proposed only' } }, async (call) => {
      expect(call.args).toContain('read-only');
      expect(call.args).toContain('--ignore-user-config');
      expect(call.stdin).toContain(node.id);
      expect(call.stdin).toContain('Proposed only');
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The preview has open tests.', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: 'Test preview', suggestedDescription: 'Run UI checks.' }));
    });
    expect(reply).toMatchObject({ citedNodeIds: [node.id], suggestedTitle: 'Test preview' });
    expect(reply.sources[0]?.cardStatus).toBeTruthy();
    expect(whiteboardSnapshot(store, project.id)).toEqual(before);
    store.close();
  });

  it('rejects cross-project selections and invented citations', async () => {
    const { store, project } = fixture();
    const otherPath = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-test-'));
    roots.push(otherPath);
    const other = store.createProject({ name: 'Other', path: otherPath });
    const node = createWhiteboardNode(store, { projectId: other.id, title: 'Other plan', x: 0, y: 0 });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Explain' }, async () => { throw new Error('agent must not run'); })).rejects.toThrow('anderen Projekt');
    const own = createWhiteboardNode(store, { projectId: project.id, title: 'Own plan', x: 0, y: 0 });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [own.id], question: 'Explain' }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Done', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    })).rejects.toThrow('unbelegte');
    store.close();
  });

  it('rejects a reply when a selected saved source changes while the agent answers', async () => {
    const { store, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Draft screen', x: 0, y: 0 });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Is this current?' }, async (call) => {
      updateWhiteboardNode(store, { projectId: project.id, id: node.id, description: 'Changed while answering', expectedUpdatedAt: node.updatedAt });
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Yes', citedNodeIds: [node.id], citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    })).rejects.toThrow('während der Antwort');
    store.close();
  });

  it('distinguishes draft and accepted connections and rejects a line changed during the answer', async () => {
    const { store, project } = fixture();
    const first = createWhiteboardNode(store, { projectId: project.id, title: 'First', x: 0, y: 0 });
    const second = createWhiteboardNode(store, { projectId: project.id, title: 'Second', x: 240, y: 0 });
    const edge = createWhiteboardEdge(store, { projectId: project.id, sourceId: first.id, targetId: second.id,
      label: 'Possible relation', planState: 'draft' });
    const input = { projectId: project.id, nodeIds: [first.id, second.id], question: 'Is this confirmed?' };
    const reply = await discussWhiteboardSelection(store, input, async (call) => {
      expect(call.stdin).toContain('A draft box or connection is saved only as an unapproved sketch');
      expect(call.stdin).toContain(`"id":"${edge.id}"`);
      expect(call.stdin).toContain('"planState":"draft"');
      expect(call.stdin).toContain('"runDependency":null');
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The line is still a draft.', citedNodeIds: [first.id],
        citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    });
    expect(reply.connections).toMatchObject([{ id: edge.id, planState: 'draft', runDependency: null }]);
    await expect(discussWhiteboardSelection(store, input, async (call) => {
      updateWhiteboardEdge(store, { projectId: project.id, id: edge.id, label: 'Changed relation', expectedUpdatedAt: edge.updatedAt });
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The line is a draft.', citedNodeIds: [first.id],
        citedProjectSourceIds: [], suggestedTitle: '', suggestedDescription: '' }));
    })).rejects.toThrow('während der Antwort');
    store.close();
  });

  it('answers only with the agent, model and level that were shown before sending', async () => {
    const { store, input, nodes } = overviewSelection(2);
    try {
      const recipientKey = projectChatSettings(store).recipient!.key;
      const calls: string[][] = [];
      const execute = async (call: { args: string[]; outputPath: string }) => {
        calls.push(call.args);
        writeFileSync(call.outputPath, modelAnswer([nodes[0]!.id]));
      };
      await discuss(store, { ...input, recipientKey }, execute as never);
      expect(calls[0]).toEqual(expect.arrayContaining(['test-model', 'model_reasoning_effort="low"']));
      const settings = store.workflowAgentSettings();
      store.saveWorkflowAgentSettings({ ...settings, effort: 'high' });
      await expect(discuss(store, { ...input, recipientKey }, execute as never)).rejects.toThrow(recipientChanged);
      await expect(discuss(store, input as never, execute as never)).rejects.toThrow(recipientChanged);
      store.saveWorkflowAgentSettings({ agentId: null, model: null, effort: null });
      await expect(discuss(store, { ...input, recipientKey }, execute as never)).rejects.toThrow(recipientChanged);
      expect(calls).toHaveLength(1);
    } finally { store.close(); }
  });

  it('does not send secrets from selected boxes to a model', async () => {
    const { store, project } = fixture();
    const marker = `-----BEGIN ${'PRIVATE'} KEY-----`;
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Private source', description: `${marker}\nsynthetic`, x: 0, y: 0 });
    await expect(discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Explain' }, async () => {
      throw new Error('Model must not run.');
    })).rejects.toThrow();
    store.close();
  });

  it('withholds an answer and draft suggestion without any supported citation', async () => {
    const { store, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Only a box', x: 0, y: 0, shape: 'note' });
    const reply = await discussWhiteboardSelection(store, { projectId: project.id, nodeIds: [node.id], question: 'Is it finished?' }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Everything is done.', citedNodeIds: [], citedProjectSourceIds: [], suggestedTitle: 'Release now', suggestedDescription: 'Ship.' }));
    });
    expect(reply.answer).toContain('keine verlässliche Antwort');
    expect(reply.sources[0]?.shape).toBe('note');
    expect(reply.suggestedTitle).toBe('');
    store.close();
  });

  it('uses only explicitly saved card-linked boxes for card agent context', () => {
    const { store, project, card } = fixture();
    const linked = createWhiteboardNode(store, { projectId: project.id, title: 'Saved context', description: 'A planned screen', x: 0, y: 0, reference: { kind: 'card', cardId: card.id } });
    const unrelated = createWhiteboardNode(store, { projectId: project.id, title: 'Unrelated', x: 100, y: 0 });
    const text = whiteboardCardNotes(store, card.id).entries.join('\n');
    expect(text).toContain('A planned screen');
    expect(text).not.toContain(linked.id);
    expect(text).not.toContain(unrelated.id);
    expect(text).not.toContain('Unrelated');
    store.close();
  });

  it('delivers saved card-linked Whiteboard context through a real local CLI session', async () => {
    const { store, project, card } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Saved screen sketch', description: 'Navigation and detail panel', x: 0, y: 0, shape: 'note', reference: { kind: 'card', cardId: card.id } });
    // Capture the argument before the terminal wraps long lines.
    const promptPath = join(project.path, 'received-prompt.txt');
    const agent = store.saveAgent({ name: 'Synthetic prompt reader', kind: 'custom', command: process.execPath,
      args: ['-e', 'require("node:fs").writeFileSync(process.argv[2], process.argv[1]); console.log("Prompt saved")',
        '{prompt}', promptPath], model: null, enabled: true });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, () => undefined, () => finish());
    try {
      const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot' });
      await Promise.race([finished, new Promise<void>((_, reject) => setTimeout(() => reject(new Error('Local CLI did not exit.')), 10_000))]);
      expect(store.session(session.id).state).toBe('exited');
      expect(store.session(session.id).output).toContain('Prompt saved');
      const prompt = readFileSync(promptPath, 'utf8');
      expect(prompt).not.toMatch(/\[whiteboard:|\[shape:/);
      expect(prompt).not.toContain(node.id);
      expect(prompt).toContain('Navigation and detail panel');
    } finally { runner.dispose(); store.close(); }
  }, 15_000);

  it('rejects stale node and edge drafts before write', () => {
    const { store, project } = fixture();
    const one = createWhiteboardNode(store, { projectId: project.id, title: 'One', x: 0, y: 0 });
    const two = createWhiteboardNode(store, { projectId: project.id, title: 'Two', x: 100, y: 0 });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: one.id, x: 50, expectedUpdatedAt: 'stale' })).toThrow('seit dem Entwurf');
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id, expectedSourceUpdatedAt: 'stale' })).toThrow('seit dem Verbindungsentwurf');
    expect(whiteboardSnapshot(store, project.id)).toMatchObject({ edges: [] });
    store.close();
  });
});
