import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { sketchChanges } from '../../src/renderer/chat-sketch-layout';
import { MAX_SKETCH_BOXES, readSketch } from '../../src/shared/chat-sketch';
import type { ProjectChatInput } from '../../src/shared/project-chat';

const box = (id: string, title: string, shape: string | null = 'step', text = '') => ({ box: id, title, text, shape });
const line = (from: string, to: string, label = '') => ({ from, to, label });
const boxes = [box('N1', 'Münze einwerfen'), box('N2', 'Reicht das Geld?', 'decision'), box('N3', 'Dose ausgeben', 'step', 'Mit Geräusch.'), box('N4', 'Rest anzeigen')];
const lines = [line('N1', 'N2'), line('N2', 'N3', 'ja'), line('N2', 'N4', 'nein'), line('N4', 'N1')];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-sketch-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic vending game', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  async function ask(answer: object, extra: Partial<ProjectChatInput> = {}) {
    let prompt = '', schema = '';
    const reply = await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'Zeichne mir den Ablauf für unseren Automaten.' }], ...extra }, async call => {
      prompt = call.stdin!; schema = JSON.stringify(call);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Hier ist der Ablauf.', basis: 'general', organizeGoal: '', citedSourceIds: [], suggestionKind: 'canvas',
        suggestionTitle: 'Ablauf am Automaten', suggestionBody: 'Vom Einwurf bis zur Dose.', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [], ...answer }));
    });
    return { reply, prompt, schema };
  }
  return { store, project, ask };
}

describe('a sketch with several boxes from the private project chat', () => {
  it('keeps boxes and lines as a draft and writes nothing', async () => {
    const { store, project, ask } = fixture();
    const { reply, prompt } = await ask({ suggestionBoxes: boxes, suggestionLines: lines });
    expect(reply.suggestion).toEqual({ kind: 'canvas', title: 'Ablauf am Automaten', body: 'Vom Einwurf bis zur Dose.',
      // One note stays possible, for example in a cloud project.
      steps: ['Münze einwerfen', 'Reicht das Geld?', 'Dose ausgeben: Mit Geräusch.', 'Rest anzeigen'],
      sketch: { boxes: [{ title: 'Münze einwerfen', text: '', shape: 'step' }, { title: 'Reicht das Geld?', text: '', shape: 'decision' },
        { title: 'Dose ausgeben', text: 'Mit Geräusch.', shape: 'step' }, { title: 'Rest anzeigen', text: '', shape: 'step' }],
      lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: 'ja' }, { from: 1, to: 3, label: 'nein' }, { from: 3, to: 0, label: '' }] } });
    expect(prompt).toContain('suggestionBoxes');
    expect(whiteboardSnapshot(store, project.id).nodes).toEqual([]);
  });

  it.each([['no box', []], ['a single box', boxes.slice(0, 1)]])('stays one note with %s', async (_case, suggestionBoxes) => {
    const { reply } = await fixture().ask({ suggestionBoxes, suggestionLines: lines, suggestionSteps: ['Einwurf prüfen'] });
    expect(reply.suggestion).toEqual({ kind: 'canvas', title: 'Ablauf am Automaten', body: 'Vom Einwurf bis zur Dose.', steps: ['Einwurf prüfen'] });
  });

  it('never attaches boxes to a proposed card', async () => {
    const { reply } = await fixture().ask({ suggestionKind: 'task', suggestionBoxes: boxes, suggestionLines: lines, suggestionSteps: ['Bauen'] });
    expect(reply.suggestion).toEqual({ kind: 'task', title: 'Ablauf am Automaten', body: 'Vom Einwurf bis zur Dose.', steps: ['Bauen'] });
  });

  it('needs no description, because the boxes say it', async () => {
    const { reply } = await fixture().ask({ suggestionBody: ' ', suggestionBoxes: boxes, suggestionLines: lines });
    expect(reply.suggestion).toMatchObject({ kind: 'canvas', body: '', sketch: { boxes: { length: 4 } } });
  });

  it('hands the open sketch back so that a follow-up can correct it', async () => {
    const f = fixture(), sketch = readSketch(boxes, lines)!;
    const { prompt } = await f.ask({}, { sketch: { title: 'Ablauf am Automaten', ...sketch } });
    const given = JSON.parse(/^Current sketch: (.*)$/mu.exec(prompt)![1]!);
    expect(given).toEqual({ suggestionTitle: 'Ablauf am Automaten', suggestionBoxes: boxes, suggestionLines: lines });
    expect((await f.ask({})).prompt).not.toContain('Current sketch: ');
    // Without a sketch this is small talk. With one it can mean the drawing.
    const short: ProjectChatInput['turns'] = [{ role: 'user', text: 'Kürzer bitte' }];
    expect((await f.ask({}, { turns: short, sketch: { title: 'Ablauf am Automaten', ...sketch } })).prompt).toContain('Current sketch: ');
  });

  it('checks the returned sketch for secrets and form before it reaches the agent', async () => {
    const f = fixture(), sketch = readSketch(boxes, lines)!;
    await expect(f.ask({}, { sketch: { title: 'Ablauf', ...sketch, boxes: [...sketch.boxes, { title: 'Token', text: 'ghp_' + 'a1B2'.repeat(9), shape: 'note' }] } })).rejects.toThrow();
    const broken = await f.ask({}, { sketch: { title: 'Ablauf', boxes: 'x', lines: [] } as never });
    expect(broken.prompt).not.toContain('Current sketch: ');
  });
});

describe('reading a sketch', () => {
  it('leaves out what does not fit instead of losing the rest', () => {
    const sketch = readSketch([box('N1', ' Start '), box('N2', '   '), box('N1', 'Doppelt'), box('N3', 'Ziel', 'star'), 'x', box('N4', 'x'.repeat(200), null, 'y'.repeat(3_000))],
      [line('N1', 'N3', 'z'.repeat(200)), line('N1', 'N3'), line('N1', 'N1'), line('N2', 'N3'), line('N9', 'N1'), null, { from: 'N3', to: 'N4' }])!;
    expect(sketch.boxes.map(({ title, shape }) => [title.slice(0, 6), shape])).toEqual([['Start', 'step'], ['Ziel', 'card'], ['xxxxxx', 'card']]);
    expect([sketch.boxes[2]!.title.length, sketch.boxes[2]!.text.length, sketch.lines[0]!.label.length]).toEqual([120, 2_000, 120]);
    expect(sketch.lines.map(({ from, to }) => [from, to])).toEqual([[0, 1], [1, 2]]);
  });

  it('is no sketch without two boxes, and has an upper limit', () => {
    expect(readSketch(undefined, undefined)).toBeUndefined();
    expect(readSketch([box('N1', 'Allein')], [])).toBeUndefined();
    expect(readSketch(Array.from({ length: 80 }, (_, i) => box('N' + (i + 1), 'Box ' + i)), [])!.boxes).toHaveLength(MAX_SKETCH_BOXES);
    const many = Array.from({ length: 12 }, (_, i) => box('N' + (i + 1), 'Box ' + i));
    expect(readSketch(many, many.flatMap(from => many.map(to => line(from.box, to.box))))!.lines).toHaveLength(60);
  });
});

it('saves the previewed sketch in one step that can be taken back, below what is already there', () => {
  const { store, project } = fixture();
  const old = createWhiteboardNode(store, { projectId: project.id, title: 'Alt', description: '', x: 500, y: 900 });
  const steps = new WhiteboardHistory(store);
  const changes = sketchChanges({ title: 'Ablauf am Automaten', body: 'Vom Einwurf bis zur Dose.', sketch: readSketch(boxes, lines)! }, whiteboardSnapshot(store, project.id));
  steps.record(project.id, () => applyWhiteboardChanges(store, { projectId: project.id, changes }));
  const saved = whiteboardSnapshot(store, project.id);
  expect(saved.nodes.map(node => node.title).sort()).toEqual(['Ablauf am Automaten', 'Alt', 'Dose ausgeben', 'Münze einwerfen', 'Reicht das Geld?', 'Rest anzeigen']);
  expect(saved.nodes.filter(node => node.id !== old.id).every(node => node.planState === 'draft')).toBe(true);
  expect(saved.edges.map(edge => edge.label).sort()).toEqual(['', '', 'ja', 'nein']);
  expect(Math.min(...saved.nodes.filter(node => node.id !== old.id).map(node => node.y))).toBeGreaterThan(old.y + 110);
  steps.step({ projectId: project.id, direction: 'undo' });
  expect(whiteboardSnapshot(store, project.id).nodes.map(node => node.title)).toEqual(['Alt']);
});
