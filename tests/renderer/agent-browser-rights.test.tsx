// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentBrowserSettings } from '../../src/renderer/components/AgentBrowserSettings';
import { agentBrowserCopy } from '../../src/renderer/components/agent-browser-language';
import { NO_BROWSER_RIGHTS, type AgentBrowserPolicy } from '../../src/shared/agent-browser';

const HERE = 'http://127.0.0.1:41001', t = agentBrowserCopy('de');
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, saved: AgentBrowserPolicy;
const save = vi.fn(async (input: AgentBrowserPolicy) => saved = { ...input, rights: input.enabled ? input.rights : NO_BROWSER_RIGHTS });
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); save.mockClear(); saved = { projectId: 'p', enabled: false, origin: '', rights: NO_BROWSER_RIGHTS };
  vi.stubGlobal('studio', { agentBrowserPolicy: async () => saved, agentBrowserAvailable: async () => true, setAgentBrowserPolicy: save });
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const open = () => act(async () => { root.render(<AgentBrowserSettings projectId="p" language="de" />); });
const box = (name: string) => [...mount.querySelectorAll<HTMLLabelElement>('label')].find(label => label.querySelector('strong')?.textContent === name)!.querySelector('input')!;
const click = (element: HTMLElement) => act(async () => { element.click(); });
const write = (selector: string, value: string) => act(async () => { const field = mount.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
const submit = () => click(mount.querySelector<HTMLButtonElement>('button[type="submit"]')!);
const names = [t('read'), t('navigate'), t('reload'), t('click'), t('type')], state = () => names.map(name => box(name).checked);

it('starts with everything off and offers each right on its own', async () => {
  await open();
  expect(state()).toEqual([false, false, false, false, false]);
  expect(names.slice(1).every(name => box(name).disabled)).toBe(true);
  expect(mount.textContent).toContain(t('noScript')); expect(mount.textContent).toContain(t('onlyLocal'));
  await write('input[type="url"]', HERE); await click(box(t('read'))); await click(box(t('click')));
  expect(save).not.toHaveBeenCalled();
  await submit();
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', enabled: true, origin: HERE, rights: { navigate: false, reload: false, click: true, type: false, targets: [] } });
  expect(mount.querySelector('[role="status"]')!.textContent).toBe(`Neu gestartete Kartenläufe dürfen auf ${HERE}: Lesen, Klicken. Laufende Agenten haben ihren bisherigen Zugriff verloren.`);
});

it('turns everything off as soon as the address is another one, and says so', async () => {
  saved = { projectId: 'p', enabled: true, origin: HERE, rights: { navigate: true, reload: true, click: true, type: true, targets: ['https://fonts.example'] } };
  await open(); expect(state()).toEqual([true, true, true, true, true]);
  await write('input[type="url"]', 'http://127.0.0.1:41002');
  expect(state()).toEqual([false, false, false, false, false]);
  expect(mount.querySelector('textarea')!.value).toBe('');
  expect(mount.textContent).toContain(t('moved'));
  await click(box(t('read'))); await write('input[type="url"]', 'http://127.0.0.1:41003');
  expect(state()).toEqual([true, false, false, false, false]);
});

it('takes the other rights away together with reading', async () => {
  saved = { projectId: 'p', enabled: true, origin: HERE, rights: { navigate: true, reload: false, click: true, type: false, targets: [] } };
  await open(); await click(box(t('read')));
  expect(state()).toEqual([false, false, false, false, false]);
  await click(box(t('read'))); expect(state()).toEqual([true, false, false, false, false]);
  await click(box(t('read'))); await submit();
  expect(save.mock.calls[0]![0]).toMatchObject({ enabled: false, rights: NO_BROWSER_RIGHTS });
  expect(mount.querySelector('[role="status"]')!.textContent).toBe(t('denied'));
});

it('sends further addresses one by one and keeps the form after a refusal', async () => {
  saved = { projectId: 'p', enabled: true, origin: HERE, rights: NO_BROWSER_RIGHTS };
  await open(); await write('textarea', ' https://fonts.example \n\nhttp://127.0.0.1:8000\n');
  save.mockRejectedValueOnce(new Error('Nur genaue Adressen.')); await submit();
  expect(save.mock.calls[0]![0].rights!.targets).toEqual(['https://fonts.example', 'http://127.0.0.1:8000']);
  expect(mount.querySelector('[role="alert"]')!.textContent).toBe('Nur genaue Adressen.');
  expect(mount.querySelector('textarea')!.value).toContain('https://fonts.example');
  expect(mount.textContent).toContain(t('unsaved'));
});

it('has every text in all five languages', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) for (const key of ['label', 'readHint', 'typeHint', 'saved', 'moved'] as const) expect(agentBrowserCopy(language)(key).length).toBeGreaterThan(5);
  expect(agentBrowserCopy('fr')('hint')).toContain('Vous');
});
