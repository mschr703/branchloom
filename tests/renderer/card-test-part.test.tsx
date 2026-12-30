// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardDevEnvironmentPanel } from '../../src/renderer/components/CardDevEnvironmentPanel';
import { CardQaPanel } from '../../src/renderer/components/CardQaPanel';
import { CardPageTests } from '../../src/renderer/components/CardPageTests';
import type { CardDevEnvironment, DevEnvironmentProfile } from '../../src/shared/dev-environment';
import type { Card } from '../../src/shared/types';

const card = { id: 'card', projectId: 'project', title: 'Karte', archivedAt: null } as unknown as Card;
const command = { projectId: 'project', executable: 'node', args: ['vite.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Beispiel' };
const ready = (port: number): CardDevEnvironment => ({ id: 'run-' + port, projectId: 'project', cardId: 'card', worktreePath: '/work', branch: 'card/one', port, pid: 7,
  url: `http://127.0.0.1:${port}/`, state: 'ready', startedAt: '', readyAt: '', endedAt: null, exitCode: null, output: '', managed: true });
let host: HTMLDivElement, root: Root, profile: DevEnvironmentProfile | null, run: CardDevEnvironment | null;
const save = vi.fn(async (input: typeof command) => (profile = { ...input, updatedAt: '', fingerprint: 'f' }));
const start = vi.fn(async () => (run = ready(4100)));

function Part() {
  const [address, setAddress] = useState<string | null>(null);
  return <><CardDevEnvironmentPanel cardId="card" projectId="project" archived={false} onAddress={setAddress} /><CardQaPanel card={card} previewUrl={address} /></>;
}
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
const press = (label: string) => act(async () => button(label)!.click());
const field = () => host.querySelector<HTMLInputElement>('.card-qa-address input')!;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  profile = null; run = null; save.mockClear(); start.mockClear();
  vi.stubGlobal('studio', {
    devEnvironmentProfile: async () => profile, cardDevEnvironment: async () => run, devEnvironmentAudit: async () => [], cardQaReports: async () => [],
    inspectDevEnvironment: async () => ({ projectId: 'project', cardId: 'card', fingerprint: 'i', head: 'a', evidence: [], profileMismatch: [], failureKind: 'none', warning: null,
      candidates: [{ id: 'vite', label: 'Vite on a card-local loopback port', profile: command, evidenceIds: [] }] }),
    saveDevEnvironmentProfile: save, startCardDevEnvironment: start,
    stopCardDevEnvironment: async () => (run = { ...run!, state: 'stopped', managed: false }),
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<Part />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('finds the start command, shows it and keeps it with one click, without starting anything', async () => {
  expect(button('Vorschau starten')).toBeUndefined();
  await press('Startbefehl suchen');
  expect(host.querySelector('.card-dev-env-guide code')!.textContent).toBe('node vite.js --host 127.0.0.1 --port {port}');
  expect(save).not.toHaveBeenCalled();
  await press('Übernehmen');
  expect(save).toHaveBeenCalledExactlyOnceWith(command);
  expect(start).not.toHaveBeenCalled();
  expect(host.querySelector('.card-dev-env-guide')).toBeNull();
  await press('Vorschau starten');
  expect(start).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', expectedProfileFingerprint: 'f' });
});

it('can change a found command before it is kept', async () => {
  await press('Startbefehl suchen');
  await press('Anpassen');
  const form = host.querySelector<HTMLFormElement>('.card-dev-env-form')!;
  expect(form.hidden).toBe(false);
  expect(form.querySelector('textarea')!.value).toBe(command.args.join('\n'));
  expect(save).not.toHaveBeenCalled();
});

it('puts the address of the running preview into the page check and leaves a typed one alone', async () => {
  expect(field().value).toBe('');
  await press('Startbefehl suchen'); await press('Übernehmen'); await press('Vorschau starten');
  expect(field().value).toBe('http://127.0.0.1:4100/');
  // Each start gets another port.
  await press('Stoppen');
  start.mockImplementationOnce(async () => (run = ready(4200)));
  await press('Vorschau starten');
  expect(field().value).toBe('http://127.0.0.1:4200/');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'http://127.0.0.1:9000/');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Stoppen');
  start.mockImplementationOnce(async () => (run = ready(4300)));
  await press('Vorschau starten');
  expect(field().value).toBe('http://127.0.0.1:9000/');
});

it('says that the page is being opened until the computer has named the owner of the port', async () => {
  let open = (_run: CardDevEnvironment) => {};
  const openCardPreview = vi.fn(() => new Promise<CardDevEnvironment>(resolve => { open = resolve; }));
  Object.assign(window.studio, { verifyCardDevEnvironment: async () => run, openCardPreview });
  await press('Startbefehl suchen'); await press('Übernehmen'); await press('Vorschau starten');
  await press('Vorschau öffnen');
  expect(openCardPreview).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', expectedRunId: 'run-4100' });
  expect(button('Wird geöffnet…')!.disabled).toBe(true);
  expect(button('Vorschau öffnen')).toBeUndefined();
  await act(async () => open(run!));
  expect(button('Vorschau öffnen')!.disabled).toBe(false);
});


describe('in a project for Roblox', () => {
  const part = () => host.querySelector<HTMLDetailsElement>('.card-page-tests')!;
  const summary = () => part().querySelector<HTMLElement>(':scope > summary')!;
  const show = async (roblox: boolean | Error, more: { asked?: object; running?: boolean } = {}) => {
    const robloxProject = vi.fn(async () => { if (roblox instanceof Error) throw roblox; return roblox; });
    Object.assign(window.studio, { robloxProject });
    await act(async () => root.render(<CardPageTests key={String(roblox)} projectId="project" {...more}><p>Seite</p></CardPageTests>));
    return robloxProject;
  };

  it('keeps the tests of a website folded behind one line', async () => {
    expect(await show(true)).toHaveBeenCalledExactlyOnceWith('project');
    expect(part().open).toBe(false);
    expect(summary().hidden).toBe(false);
    expect(summary().textContent).toBe('Webseite testen');
    await act(async () => summary().click());
    expect(part().open).toBe(true);
    await act(async () => summary().click());
    expect(part().open).toBe(false);
  });

  it('opens them for a report, a running preview and a project that has a start command', async () => {
    await show(true);
    await show(true, { asked: {} });
    expect(part().open).toBe(true);
    await act(async () => root.render(null));
    await show(true, { running: true });
    expect(part().open).toBe(true);
    await act(async () => root.render(null));
    profile = { ...command, updatedAt: '', fingerprint: 'f' };
    await show(true);
    expect(part().open).toBe(true);
  });

  it('shows them as before everywhere else, also when nobody could say what the project is', async () => {
    for (const answer of [false, new Error('gone')]) {
      await show(answer);
      expect(part().open).toBe(true);
      expect(summary().hidden).toBe(true);
    }
  });
});
