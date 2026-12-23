// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NoteText, SketchTextEditor } from '../../src/renderer/components/SketchTextEditor';

type Fields = { title: string; description: string };
let root: Root, host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const field = () => host.querySelector('textarea')!;
/** What a key does: it adds to whatever the field shows right now. */
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), field().value + text);
  field().dispatchEvent(new Event('input', { bubbles: true }));
});

it('keeps a new line at the end of a note until the next word follows', async () => {
  let saved: Fields = { title: '', description: '' };
  function Note() {
    const [value, setValue] = useState(saved);
    return <NoteText value={value} onChange={fields => { saved = fields; setValue(fields); }} />;
  }
  await act(async () => root.render(<Note />));
  await type('Erste');
  await type('\n');
  expect(field().value).toBe('Erste\n');
  expect(saved).toEqual({ title: 'Erste', description: '' });
  await type('Zweite');
  expect(saved).toEqual({ title: 'Erste', description: 'Zweite' });
  await type('\n\n');
  await type('Vierte');
  expect(saved).toEqual({ title: 'Erste', description: 'Zweite\n\nVierte' });
});

it.each([true, false])('loses no letter while the canvas is still drawing the one before (note: %s)', async multiline => {
  const heard: Fields[] = [];
  const show = (value: Fields) => act(async () => root.render(<SketchTextEditor value={value} multiline={multiline}
    onChange={fields => { heard.push(fields); }} onFinish={() => undefined} focusEditor={() => undefined} />));
  await show({ title: 'B', description: '' });
  await type('a');
  await type('h');
  expect(field().value).toBe('Bah');
  // The canvas catches up one letter at a time. An old state must not take back the newer one.
  await show({ title: 'Ba', description: '' });
  expect(field().value).toBe('Bah');
  await type('n');
  await show({ title: 'Bah', description: '' });
  await show({ title: 'Bahn', description: '' });
  expect(field().value).toBe('Bahn');
  expect(heard.at(-1)!.title).toBe('Bahn');
  // Undo, or a colleague: this text was not typed here.
  await show({ title: 'Bus', description: '' });
  expect(field().value).toBe('Bus');
});

it('goes on in the saved box with the line that was just started', async () => {
  const show = (title: string, typed?: string) => act(async () => root.render(<SketchTextEditor key={title} value={{ title, description: '' }} multiline typed={typed}
    onChange={() => undefined} onFinish={() => undefined} focusEditor={() => undefined} />));
  await show('Erste', 'Erste\n');
  expect(field().value).toBe('Erste\n');
  // Another box never inherits it.
  await show('Andere', 'Erste\n');
  expect(field().value).toBe('Andere');
});
