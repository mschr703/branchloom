// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentPreviewPanel, usePreviewChoice } from '../../src/renderer/components/AgentPreviewPanel';
import { previewText } from '../../src/renderer/components/agent-preview-language';
import { TypedText } from '../../src/renderer/typed-text';
import { mountOfflineDocument } from '../../src/main/agent-preview-document';
import type { PreviewCommand, PreviewStatus } from '../../src/shared/agent-preview';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const t = previewText.de;
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
const click = (text: string) => act(async () => {
  const item = button(text);
  expect(item?.disabled, text).toBe(false);
  item!.click();
});

it('does not silently fall back to normal reading when approval is stale or rejected', async () => {
  const launch = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ origin: 'http://127.0.0.1:5000', previewId: 'v', approval: 'approved' });
  vi.stubGlobal('studio', { agentPreviewLaunch: launch });
  function Choice({ scope }: { scope: string }) {
    const choice = usePreviewChoice('c', 'a', scope, true, 'de', false);
    return <>{choice.option}<button disabled={choice.blocked}>Start</button></>;
  }
  await act(async () => root.render(<Choice scope="original" />));
  expect(launch).not.toHaveBeenCalled();
  await act(async () => host.querySelector('input')!.click());
  expect(button('Start')?.disabled).toBe(true);
  await click(t.check);
  expect(button('Start')?.disabled).toBe(false);
  expect(host.textContent).toContain('http://127.0.0.1:5000');
  await act(async () => root.render(<Choice scope="changed" />));
  expect(button('Start')?.disabled).toBe(true);
  await act(async () => host.querySelector('input')!.click());
  expect(button('Start')?.disabled).toBe(false);
});

it('shows ownership, accepts one proposed step, takes control, and closes the exact instance on unmount', async () => {
  const state: PreviewStatus = { available: true, active: null, previewId: 'v', agentName: 'Demo', origin: 'http://127.0.0.1:5000/', receipt: null };
  const command = vi.fn(async (input: PreviewCommand) => {
    if (input.op === 'prepare') state.active = { instanceId: input.instanceId, owner: 'review', revision: 1, expires: Date.now() + 50000, stepsLeft: 8,
      proposal: null, page: { height: 640, y: 0, total: 1300, sections: [{ index: 0, label: 'Read more', visible: true, open: false }] } };
    if (input.op === 'approve') {
      state.active!.owner = 'agent';
      state.active!.proposal = { id: 'one', action: { kind: 'toggle', index: 0 } };
      state.active!.revision++;
    }
    if (input.op === 'decide') {
      state.active!.proposal = null;
      state.active!.page.sections[0]!.open = true;
      state.active!.revision++;
    }
    if (input.op === 'take') { state.active!.owner = 'user'; state.active!.revision++; }
    if (input.op === 'move') { state.active!.page.y = 510; state.active!.revision++; }
    if (input.op === 'return') { state.active!.owner = 'pending'; state.active!.revision++; }
    return structuredClone(state);
  });
  const image = vi.fn(async () => 'data:image/png;base64,YnJhbmNobG9vbQ==');
  vi.stubGlobal('studio', { agentPreviewCommand: command, agentPreviewImage: image });
  let typed = 0;
  await act(async () => root.render(<TypedText.Provider value={change => { typed += change; }}>
    <AgentPreviewPanel cardId="c" cardTitle="Demo card" sessionId="s" language="de" initiallyOpen /></TypedText.Provider>));
  expect(image).not.toHaveBeenCalled();
  await click(t.prepare);
  expect(host.textContent).toContain(t.review);
  expect(host.textContent).toContain('Read more');
  await click(t.approve);
  expect(host.textContent).toContain(t.agent);
  expect(button(t.demoStart)).toBeUndefined();
  await click(t.permit);
  expect(command).toHaveBeenCalledWith(expect.objectContaining({ op: 'decide', proposalId: 'one', approved: true }));
  await click(t.take);
  expect(host.textContent).toContain(t.user);
  expect(button(t.permit)).toBeUndefined();
  expect(button(t.submit)?.disabled).toBe(true);
  await click(t.down);
  expect(host.textContent).toContain('510 px');
  const field = host.querySelector('input[type=text]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Continue here');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(typed).toBe(1);
  await click(t.submit);
  expect(typed).toBe(0);
  expect(host.textContent).toContain(t.pending);
  expect(host.textContent).not.toContain(t.acknowledged);
  await act(async () => root.render(null));
  expect(command).toHaveBeenLastCalledWith({ op: 'close', cardId: 'c', sessionId: 's', instanceId: state.active!.instanceId });
});

it.each(Object.keys(previewText) as (keyof typeof previewText)[])('keeps a replay human-only until its note is edited and submitted in %s', async language => {
  const text = previewText[language];
  const label = 'Synthetic section label';
  const state: PreviewStatus = { available: true, active: null, previewId: 'v', agentName: 'Demo', origin: null, receipt: null };
  const command = vi.fn(async (input: PreviewCommand) => {
    if (input.op === 'prepare') state.active = { instanceId: input.instanceId, owner: 'user', revision: 1, expires: Date.now() + 50000,
      stepsLeft: 8, proposal: null, page: { height: 640, y: 0, total: 1300, sections: [{ index: 0, label, visible: true, open: false }] } };
    const view = state.active!;
    if (input.op === 'demo-start') view.demo = { state: 'recording', startY: 0, steps: [] };
    if (input.op === 'move') {
      view.page.sections[0]!.open = true;
      view.demo!.steps.push({ kind: 'toggle', index: 0, open: true, y: 0 });
    }
    if (input.op === 'demo-replay') view.demo!.state = 'matched';
    if (input.op === 'demo-discard') delete view.demo;
    if (input.op === 'return') view.owner = 'pending';
    if (input.op !== 'status' && input.op !== 'prepare') view.revision++;
    return structuredClone(state);
  });
  vi.stubGlobal('studio', { agentPreviewCommand: command, agentPreviewImage: async () => 'data:image/png;base64,YnJhbmNobG9vbQ==' });
  await act(async () => root.render(<AgentPreviewPanel cardId="c" cardTitle="Demo" sessionId="s" language={language} initiallyOpen />));
  await click(text.prepare);
  const note = host.querySelector<HTMLInputElement>('input[type=text]')!;
  const edit = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note, value);
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const long = 'a'.repeat(240);
  await edit(long);
  await click(text.demoStart);
  expect(button(text.demoReplay)?.disabled).toBe(true);
  expect(button(text.submit)?.disabled).toBe(true);
  await click(`${text.expand} · ${label}`);
  expect(host.querySelector('ol')?.textContent).toContain(`${text.demoSection} 1 ${text.opened}`);
  expect(button(text.demoAdd)).toBeUndefined();
  await click(text.demoReplay);
  expect(command).toHaveBeenLastCalledWith({ op: 'demo-replay', confirmed: true, cardId: 'c', sessionId: 's',
    instanceId: state.active!.instanceId, revision: 3 });
  expect(host.textContent).toContain(text.demoMatched);
  expect(note.value).toBe(long);
  expect(button(text.demoAdd)?.disabled).toBe(true);
  expect(button(text.down)?.disabled).toBe(true);
  expect(host.textContent).toContain(text.demoSpace);
  await edit('Keep this');
  const count = command.mock.calls.length;
  await click(text.demoAdd);
  expect(command).toHaveBeenCalledTimes(count);
  expect(note.value).toContain('Keep this');
  expect(note.value).toContain(`1. ${text.demoSection} 1 ${text.opened}`);
  expect(note.value).not.toContain(label);
  expect(button(text.demoAdd)?.disabled).toBe(true);
  const draft = note.value;
  await click(text.demoEnd);
  expect(button(text.down)?.disabled).toBe(false);
  await click(text.demoStart);
  await click(text.demoDiscard);
  expect(note.value).toBe(draft);
  expect(command.mock.calls.every(([input]) => !('note' in input))).toBe(true);
  await edit(draft + '!');
  await click(text.submit);
  expect(command).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'return', confirmed: true, note: draft + '!' }));
  expect(button(text.demoStart)).toBeUndefined();
});

it('lets the user stop a replay immediately and ignores a late result for the closed copy', async () => {
  const active: NonNullable<PreviewStatus['active']> = {
    instanceId: 'offline-1234-example', owner: 'user', revision: 4, expires: Date.now() + 50000, stepsLeft: 8,
    proposal: null, page: { height: 640, y: 512, total: 1300, sections: [] },
    demo: { state: 'recording', startY: 0, steps: [{ kind: 'down', y: 512 }] },
  };
  const result = { available: true, active, previewId: 'v', agentName: 'Demo', origin: null, receipt: null };
  let finish!: (value: PreviewStatus) => void;
  const replay = new Promise<PreviewStatus>(resolve => { finish = resolve; });
  let closed = false;
  const command = vi.fn(async (input: PreviewCommand) => {
    if (input.op === 'demo-replay') return replay;
    if (input.op === 'close') closed = true;
    return closed ? { ...result, active: null } : result;
  });
  vi.stubGlobal('studio', { agentPreviewCommand: command, agentPreviewImage: async () => 'data:image/png;base64,YnJhbmNobG9vbQ==' });
  await act(async () => root.render(<AgentPreviewPanel cardId="c" cardTitle="Demo" sessionId="s" language="de" initiallyOpen />));
  await click(t.demoReplay);
  expect(button(t.demoDiscard)?.disabled).toBe(true);
  await click(t.stop);
  expect(command).toHaveBeenLastCalledWith({ op: 'close', cardId: 'c', sessionId: 's', instanceId: active.instanceId });
  await act(async () => finish({ ...result, active: { ...active, demo: { ...active.demo!, state: 'matched' } } }));
  expect(host.textContent).not.toContain(t.demoMatched);
  expect(button(t.demoAdd)).toBeUndefined();
  expect(button(t.prepare)?.disabled).toBe(false);
});

it('keeps all controls translated in the five supported languages', () => {
  expect(Object.keys(previewText).sort()).toEqual(['de','en','fr','ru','zh-CN']);
  for (const copy of Object.values(previewText)) {
    expect(Object.keys(copy).sort()).toEqual(Object.keys(t).sort());
    expect(Object.values(copy).every(s => s.trim())).toBe(true);
  }
});

it('reconstructs only passive text and native disclosures, with no executable attributes or live links', () => {
  const html = '<script>alert(1)</script><style>body{display:none}</style><img src="/trap"><a href="/trap">Read</a>' +
    '<details name="link"><summary onclick="forbidden()"><em>More</em></summary>Local</details>';
  const detached = document.createElement('iframe');
  document.body.append(detached);
  try {
    const doc = detached.contentDocument!;
    const reader = mountOfflineDocument(doc, html);
    expect(doc.body.innerHTML).toBe('<main>Read<details><summary>More</summary>Local</details></main>');
    const target = doc.querySelector('summary')!;
    target.getBoundingClientRect = () => ({ top: 0, left: 0, width: 100, height: 24 } as DOMRect);
    doc.elementFromPoint = () => doc.body;
    expect(() => reader.act('toggle', 0)).toThrow('target-unavailable');
    doc.elementFromPoint = () => target;
    expect(reader.act('toggle', 0).sections[0]?.open).toBe(true);
    const win = doc.defaultView!;
    let position = 24.5;
    Object.defineProperty(win, 'scrollY', { configurable: true, get: () => position });
    win.scrollTo = vi.fn((_x: number, y: number) => { position = y; }) as typeof win.scrollTo;
    const marked = reader.mark(true);
    expect(reader.act('toggle', 0).sections[0]?.open).toBe(false);
    position = 400;
    expect(reader.restore()).toEqual(marked);
    expect(win.scrollTo).toHaveBeenCalledWith(0, 24.5);
    expect(() => reader.restore()).toThrow('unavailable');
    reader.mark(true);
    reader.mark(false);
    expect(() => reader.restore()).toThrow('unavailable');
    reader.mark(true);
    target.textContent = 'Other section';
    expect(() => reader.restore()).toThrow('target-unavailable');
    for (const tag of ['<form></form>', '<input type=password>', '<iframe></iframe>', '<div contenteditable>Private</div>'])
      expect(() => mountOfflineDocument(doc, html + tag)).toThrow('unsupported');
  } finally { detached.remove(); }
});
