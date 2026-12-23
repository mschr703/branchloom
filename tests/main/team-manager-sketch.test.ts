import { describe, expect, it, vi } from 'vitest';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { teamManagerFixture as fixture, type Actor } from './team-manager-fixture';

const box = (id: string, title: string, shape: string | null = 'step', text = '', card: string | null = null) => ({ box: id, title, text, shape, card });
const line = (from: string, to: string, label = '') => ({ from, to, label });
const flow = { sketchTitle: 'Ablauf am Automaten', suggestionBoxes: [box('N1', 'Münze einwerfen'), box('N2', 'Reicht das Geld?', 'decision'), box('N3', 'Dose ausgeben', 'step', 'Mit Geräusch.')],
  suggestionLines: [line('N1', 'N2'), line('N2', 'N3', 'ja')] };
const drawn = { title: 'Ablauf am Automaten', boxes: [{ title: 'Münze einwerfen', text: '', shape: 'step' }, { title: 'Reicht das Geld?', text: '', shape: 'decision' },
  { title: 'Dose ausgeben', text: 'Mit Geräusch.', shape: 'step' }], lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: 'ja' }] };

it('draws below the answer, for everyone in the project, and writes nothing', async () => {
  const f = await fixture();
  const reply = await f.ask('Zeichne den Ablauf am Automaten', [{ ...flow, basis: 'general' }], { actor: f.editor, describes: false });
  expect(reply.sketch).toEqual(drawn);
  const [shown] = await f.client(f.viewer).listTeamManagerReplies({ ...f.scope(f.viewer), topicCardId: null });
  expect(shown!.sketch).toEqual(drawn);
  expect(f.store.db.prepare('SELECT COUNT(*) FROM whiteboard_nodes').pluck().get()).toBe(0);
  expect(f.prompts[0]).toContain('Afterwards everyone in this project can read the boxes');
});

it('hides a drawing made from descriptions like the answer above it', async () => {
  const f = await fixture();
  const reply = await f.ask('Zeichne den Ablauf', [flow]);
  expect(reply).toMatchObject({ sketch: drawn, usesDescriptions: true });
  const [hidden] = f.list(f.editor);
  expect(hidden).toMatchObject({ restricted: true });
  expect(hidden).not.toHaveProperty('sketch');
  expect(JSON.stringify(hidden)).not.toContain('Münze');
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  expect(f.list(f.editor)[0]!.sketch).toEqual(drawn);
});

it('asks once more when the boxes make no drawing, and then answers without one', async () => {
  const f = await fixture(), single = { ...flow, suggestionBoxes: flow.suggestionBoxes.slice(0, 1), suggestionLines: [] };
  const reply = await f.ask('Zeichne den Ablauf', [single, single]);
  expect(f.prompts[1]).toContain('Your previous reply could not be used because it drew fewer than two boxes');
  expect(reply).not.toHaveProperty('sketch');
  expect((await f.ask('Zeichne den Ablauf', [single, flow])).sketch).toEqual(drawn);
});

it('takes the first box for a drawing without a title, and none of these fields from an older agent', async () => {
  const f = await fixture();
  expect((await f.ask('Zeichne den Ablauf', [{ ...flow, sketchTitle: ' ' }])).sketch!.title).toBe('Münze einwerfen');
  expect((await f.ask('Zeichne den Ablauf', [{ ...flow, basis: undefined }], { describes: false })).sketch).toEqual(drawn);
  expect(await f.ask('Hallo', [{ basis: 'talk' }])).not.toHaveProperty('sketch');
  expect(await f.ask('Hallo', [{ basis: 'talk', sketchTitle: '', suggestionBoxes: [], suggestionLines: [] }])).not.toHaveProperty('sketch');
  expect(f.prompts).toHaveLength(4);
});

it('knows its latest drawing when someone wants it changed', async () => {
  const f = await fixture();
  await f.ask('Hallo', [{ basis: 'talk' }]);
  await f.ask('Zeichne den Ablauf', [{ ...flow, sketchTitle: 'Alter Ablauf' }]);
  await f.ask('Zeichne ihn neu', [flow]);
  expect(f.prompts[1]).not.toContain('return the complete corrected sketch');
  await f.ask('Füge das Wechselgeld hinzu', [flow]);
  const earlier = JSON.parse(/^Earlier manager replies: (\[.*\])$/mu.exec(f.prompts[3]!)![1]!) as { drawn?: unknown }[];
  // One is enough. An older one only takes room.
  expect(earlier.map(reply => reply.drawn)).toEqual([undefined, undefined, flow]);
  expect(f.prompts[3]).toContain('return the complete corrected sketch');
  expect(f.prompts[3]).not.toContain('Alter Ablauf');
  // Someone without the descriptions does not carry it into the next question either.
  await f.ask('Und die Farbe?', [{ basis: 'talk' }], { actor: f.editor, describes: false });
  expect(f.prompts[4]).not.toContain('Münze');
});

it('asks the agent for every field, so strict schemas accept the request', async () => {
  const f = await fixture();
  for (const describes of [true, false]) await f.ask('Hallo', [{ basis: 'talk' }], { describes });
  for (const { properties, required } of f.schemas) {
    expect(required.toSorted()).toEqual(Object.keys(properties).toSorted());
    expect(required).toEqual(expect.arrayContaining(['sketchTitle', 'suggestionBoxes', 'suggestionLines']));
  }
});

it('neither saves nor passes on a secret inside a drawing', async () => {
  const f = await fixture(), secret = `sk-${'A'.repeat(24)}`;
  await expect(f.ask('Zeichne den Ablauf', [{ ...flow, suggestionBoxes: [...flow.suggestionBoxes, box('N4', 'Schlüssel', null, secret)] }])).rejects.toThrow(/^(?!.*sk-A)/);
  expect(f.list(f.host as Actor)).toEqual([]);
  await f.ask('Zeichne den Ablauf', [flow]);
  f.store.db.prepare("UPDATE team_manager_replies SET protected_json=replace(protected_json, 'Mit Geräusch.', ?)").run(secret);
  await expect(f.ask('Und jetzt?', [{ basis: 'talk' }])).rejects.toThrow(/^(?!.*sk-A)/);
  expect(f.prompts).toHaveLength(2);
});

it('checks a drawing from the team server before the app shows it', async () => {
  const f = await fixture();
  await f.ask('Zeichne den Ablauf', [{ ...flow, basis: 'general' }], { actor: f.editor, describes: false });
  const read = async (sketch: unknown) => {
    f.store.db.prepare("UPDATE team_manager_replies SET finding_json=json_set(finding_json, '$.sketch', json(?))").run(JSON.stringify(sketch));
    return (await f.client(f.viewer).listTeamManagerReplies({ ...f.scope(f.viewer), topicCardId: null }))[0]!.sketch;
  };
  // A later version may know more shapes and more fields.
  expect(await read({ ...drawn, color: 'red', boxes: drawn.boxes.map((item, i) => i ? item : { ...item, shape: 'cloud' }) }))
    .toEqual({ ...drawn, boxes: drawn.boxes.map((item, i) => i ? item : { ...item, shape: 'card' }) });
  await expect(read(drawn)).resolves.toEqual(drawn);
  // An answer that is withheld must not carry one.
  const client = f.client(f.viewer), answered = vi.spyOn(client as unknown as { authenticated: (...args: unknown[]) => Promise<unknown> }, 'authenticated');
  const [reply] = f.list(f.viewer);
  const withheld = { ...reply!, basis: undefined, usesDescriptions: true, restricted: true, citedCards: [] };
  answered.mockResolvedValueOnce({ replies: [{ ...withheld, sketch: undefined }] }).mockResolvedValueOnce({ replies: [{ ...withheld, sketch: drawn }] });
  await expect(client.listTeamManagerReplies({ ...f.scope(f.viewer), topicCardId: null })).resolves.toHaveLength(1);
  await expect(client.listTeamManagerReplies({ ...f.scope(f.viewer), topicCardId: null })).rejects.toThrow('invalid manager reply');
  for (const broken of [null, 'x', { ...drawn, title: 7 }, { ...drawn, title: ' ' }, { ...drawn, boxes: drawn.boxes.slice(0, 1) }, { ...drawn, boxes: [null, null] }, { title: 'x' }])
    await expect(read(broken)).rejects.toThrow('invalid manager reply');
});

describe('with cards that exist', () => {
  const number = (prompt: string, title: string) => new RegExp(`"(C\\d+)"[^\\]}]*"${title}"`, 'u').exec(prompt)![1]!;
  const linked = (prompt: string) => ({ ...flow, suggestionBoxes: [box('N1', 'Automat', 'decision', 'Preis offen.', number(prompt, 'Cola-Maschine')), box('N2', 'Dose ausgeben')], suggestionLines: [line('N1', 'N2')] });

  it.each([true, false])('links the box to the card and proves the answer with it, descriptions %s', async describes => {
    const f = await fixture();
    const reply = await f.ask('Zeichne den Ablauf mit unseren Karten', [linked], { actor: describes ? f.host : f.editor, describes });
    expect(reply.sketch!.boxes).toEqual([{ title: 'Cola-Maschine', text: '', shape: 'card', cardId: f.card.id }, { title: 'Dose ausgeben', text: '', shape: 'step' }]);
    expect(reply.citedCards!.map(card => card.id)).toEqual([f.card.id]);
    expect(reply).not.toHaveProperty('unproven');
    const [shown] = await f.client(f.host as Actor).listTeamManagerReplies({ ...f.scope(f.host as Actor), topicCardId: null });
    expect(shown!.sketch).toEqual(reply.sketch);
  });

  it('keeps a title back that looks like a secret', async () => {
    const f = await fixture(), secret = 'ghp_' + 'a1B2'.repeat(9), card = f.create('Zugang ' + secret);
    const reply = await f.ask('Zeichne den Ablauf', [prompt => {
      expect(prompt).not.toContain(secret);
      return { ...flow, suggestionBoxes: [box('N1', 'Zugang', 'step', '', number(prompt, '\\[Sensitive title hidden\\]')), box('N2', 'Dose ausgeben')], suggestionLines: [] };
    }]);
    expect(reply.sketch!.boxes[0]).toMatchObject({ title: '[Sensitive title hidden]', cardId: card.id });
    expect(JSON.stringify(f.list(f.host))).not.toContain(secret);
  });

  it('knows the card of its latest drawing by the ID on the board', async () => {
    const f = await fixture();
    await f.ask('Zeichne den Ablauf', [linked]);
    await f.ask('Füge das Wechselgeld hinzu', [{ basis: 'talk' }]);
    const [earlier] = JSON.parse(/^Earlier manager replies: (\[.*\])$/mu.exec(f.prompts[1]!)![1]!) as { drawn: { suggestionBoxes: { card: string | null }[] } }[];
    expect(f.prompts[1]).toContain('"Cola-Maschine"');
    expect(earlier!.drawn.suggestionBoxes.map(item => item.card)).toEqual([expect.stringMatching(/^C\d+$|^[0-9a-f-]{36}$/u), null]);
    f.store.setCardArchived({ id: f.card.id, archived: true });
    await f.ask('Und jetzt?', [{ basis: 'talk' }]);
    expect(/^Earlier manager replies: (.*)$/mu.exec(f.prompts[2]!)![1]).not.toContain(`"card":"${f.card.id}"`);
  });

  it('reads the card in a drawing from the team server only as an ID', async () => {
    const f = await fixture();
    await f.ask('Zeichne den Ablauf', [linked], { actor: f.editor, describes: false });
    const read = async (cardId: unknown) => {
      f.store.db.prepare("UPDATE team_manager_replies SET finding_json=json_set(finding_json, '$.sketch.boxes[0].cardId', json(?))").run(JSON.stringify(cardId));
      return (await f.client(f.viewer).listTeamManagerReplies({ ...f.scope(f.viewer), topicCardId: null }))[0]!.sketch!.boxes[0];
    };
    expect(await read(f.card.id)).toHaveProperty('cardId', f.card.id);
    for (const cardId of [7, '', { id: f.card.id }, 'x'.repeat(300)]) expect(await read(cardId)).not.toHaveProperty('cardId');
  });
});
