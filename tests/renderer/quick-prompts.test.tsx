// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { QuickPrompts, type PromptRun } from '../../src/renderer/components/QuickPrompts';
import { agentPrompts, quickPromptText } from '../../src/renderer/components/quick-prompt-language';
import { managerPromptText } from '../../src/renderer/components/manager-prompt-language';
import { personalPromptText } from '../../src/renderer/components/personal-prompt-language';
import { workCopy } from '../../src/renderer/components/work-chat-copy';
import { promptPreview, validPromptText, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';

const project = '11111111-1111-4111-8111-111111111111';
const team = { workspaceId: 'team', expectedMemberId: 'me' };
const own = (name: string, message: string, favorite = false) => ({ id: name, name, message, favorite, icon: 'note' as const });
const run: PromptRun = { key: 'run-1', cardId: 'card-1', sessionId: 'session-1', agent: 'Lou', card: 'Kasse prüfen' };

async function setup({ prompts = [own('Wochenplan', 'Plane die Woche für {project}.')], scope = { projectId: project } as { projectId: string; team?: typeof team },
  runs = [] as PromptRun[], language = 'de' as LanguagePreference, personal = undefined as PersonalPromptResult | undefined, shared = undefined as unknown, publicDraft = false } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const personalPrompts = vi.fn(async (request: PersonalPromptRequest): Promise<PersonalPromptResult> => {
    if (request.action === 'read') return personal ?? { library: { revision: 'r', prompts } };
    if (request.action !== 'prepare') return { error: 'invalid' };
    const prompt = prompts.find(item => item.id === request.id);
    if (!prompt || request.revision !== 'r') return { error: 'changed' };
    const preview = promptPreview(prompt.message, 'Radverleih', request.values);
    return preview.valid ? { text: preview.text } : { error: 'invalid' };
  });
  const teamPrompts = vi.fn(async () => shared ?? { library: { workspaceId: 'team', projectId: project, memberId: 'me', canPublish: false, receipt: null, entries: [
    { id: 't1', revision: 2, authorId: 'a', state: 'published', prompt: { name: 'Teamstand', icon: 'check', message: 'Was hat das Team geschafft?' } },
    { id: 't2', revision: 1, authorId: 'me', state: 'pending', prompt: { name: 'Noch offen', icon: 'check', message: 'Wartet auf Prüfung.' } }] } });
  vi.stubGlobal('studio', { personalPrompts, teamPrompts });
  const onManager = vi.fn(), onRun = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (now = runs, { publicDraft: visibleToTeam = publicDraft, disabled = false } = {}) =>
    act(async () => root.render(<UiLanguageContext.Provider value={language}>
      <QuickPrompts language={language} scope={scope} project="Radverleih" runs={now} cards={['Kasse prüfen']} labelled
        publicDraft={visibleToTeam} disabled={disabled} onManager={onManager} onRun={onRun} /></UiLanguageContext.Provider>));
  await render();
  const trigger = host.querySelector<HTMLButtonElement>('.quick-prompts-button')!;
  const panel = () => host.querySelector<HTMLElement>('.quick-prompts-panel');
  const options = () => [...host.querySelectorAll<HTMLElement>('[role=option]')];
  const names = () => options().map(row => row.querySelector('bdi')!.textContent);
  const open = () => act(async () => trigger.click());
  const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  const type = (field: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  return { host, render, trigger, panel, options, names, open, press, type, onManager, onRun, personalPrompts, teamPrompts };
}

it('lists team, own and ready prompts and puts the chosen one into the private draft', async () => {
  const f = await setup({ scope: { projectId: project, team }, prompts: [own('Wochenplan', 'Plane die Woche für {project}.'), own('Zuerst', 'Was zuerst?', true)] });
  expect(f.personalPrompts).not.toHaveBeenCalled();
  await f.open();
  expect(f.trigger.getAttribute('aria-expanded')).toBe('true');
  expect(f.names().slice(0, 4)).toEqual(['Teamstand', 'Zuerst', 'Wochenplan', 'Board prüfen']);
  expect(f.panel()!.textContent).toContain('Manager, nur für dich');
  expect(f.panel()!.textContent).not.toContain('Noch offen');
  await act(async () => f.options()[2]!.click());
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith('Plane die Woche für Radverleih.');
  expect(f.panel()).toBeNull();
});

it('keeps the panel inside both window edges and aligns it with the button when space permits', async () => {
  const f = await setup();
  const width = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(420);
  let buttonRight = 247;
  // A native popover has no layout box until it is shown.
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
  let shown = false;
  Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, value() { shown = true; } });
  onTestFinished(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'showPopover', original);
    else Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  });
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === f.trigger) return new DOMRect(buttonRight - 100, 10, 100, 32);
    if (shown && this === f.panel()) return new DOMRect(0, 48, 400, 300);
    return new DOMRect();
  });
  onTestFinished(() => { bounds.mockRestore(); width.mockRestore(); });
  const resize = (viewport: number, right: number) => act(async () => {
    width.mockReturnValue(viewport);
    buttonRight = right;
    window.dispatchEvent(new Event('resize'));
  });

  await f.open();
  expect(f.panel()!.style.right).toBe('12px');
  await resize(1200, 950);
  expect(f.panel()!.style.right).toBe('250px');
  await resize(1000, 997);
  expect(f.panel()!.style.right).toBe('8px');
});

it('searches and picks with the keyboard and hands the focus back on Escape', async () => {
  const f = await setup();
  await f.open();
  const search = f.host.querySelector<HTMLInputElement>('[role=combobox]')!;
  expect(document.activeElement).toBe(search);
  await f.type(search, 'modell');
  expect(f.names()).toEqual(['Modellwahl prüfen']);
  await f.type(search, 'gibt es nicht');
  expect(f.panel()!.textContent).toContain('Kein passender Prompt.');
  await f.press('Enter');
  expect(f.onManager).not.toHaveBeenCalled();
  await f.type(search, '');
  await f.press('ArrowDown');
  expect(f.options()[1]!.getAttribute('aria-selected')).toBe('true');
  expect(search.getAttribute('aria-activedescendant')).toBe(f.options()[1]!.id);
  await f.press('ArrowUp'); await f.press('ArrowUp');
  expect(f.options().at(-1)!.getAttribute('aria-selected')).toBe('true');
  await f.press('Escape');
  expect(f.panel()).toBeNull();
  expect(document.activeElement).toBe(f.trigger);
  await f.open(); await f.press('Enter');
  expect(f.onManager).toHaveBeenCalledOnce();
});

it('uses only the newly selected prompt when an earlier keyboard choice is still being checked', async () => {
  const f = await setup({ prompts: [own('A', 'Review the invoice'), own('B', 'Check the receipt')] });
  await f.open();
  const first = Promise.withResolvers<PersonalPromptResult>();
  f.personalPrompts.mockReturnValueOnce(first.promise);
  await f.press('Enter');
  expect(f.personalPrompts.mock.calls.at(-1)![0]).toMatchObject({ action: 'prepare', id: 'A' });
  await f.press('ArrowDown');
  expect(f.options()[1]!.getAttribute('aria-selected')).toBe('true');
  await f.press('Enter');
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith('Check the receipt');
  await act(async () => { first.resolve({ text: 'Review the invoice' }); });
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith('Check the receipt');
});

it('closes when the person works elsewhere and forgets the search', async () => {
  const f = await setup();
  await f.open();
  await f.type(f.host.querySelector<HTMLInputElement>('[role=combobox]')!, 'ideen');
  await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  expect(f.panel()).toBeNull();
  await f.open();
  expect(f.host.querySelector<HTMLInputElement>('[role=combobox]')!.value).toBe('');
});

it('asks for missing details before a prompt can be used', async () => {
  const f = await setup({ prompts: [own('Zur Karte', 'Was fehlt bei {card}? {selection}')] });
  await f.open();
  await act(async () => f.options()[0]!.click());
  expect(f.onManager).not.toHaveBeenCalled();
  const fields = [...f.host.querySelectorAll<HTMLInputElement>('.quick-prompts-panel form input')];
  const submit = f.host.querySelector<HTMLButtonElement>('.quick-prompts-panel [type=submit]')!;
  expect(fields).toHaveLength(2);
  expect(submit.disabled).toBe(true);
  await f.type(fields[0]!, 'Kasse prüfen');
  await f.type(fields[1]!, 'Der Betrag ist falsch.');
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith('Was fehlt bei Kasse prüfen? Der Betrag ist falsch.');
});

it('writes to a running agent only after that agent was chosen, with its card filled in', async () => {
  const f = await setup({ runs: [run], prompts: [own('Zur Karte', 'Was fehlt bei {card}?')] });
  await f.open();
  const target = f.host.querySelector<HTMLSelectElement>('.quick-prompts-target select')!;
  expect(target.value).toBe('manager');
  await f.type(target, 'run-1');
  expect(f.names()).toEqual(['Zur Karte', 'Stand melden', 'Prüfungen ausführen', 'Umfang prüfen', 'Übergabe schreiben']);
  await act(async () => f.options()[0]!.click());
  expect(f.onRun).toHaveBeenCalledExactlyOnceWith(run, 'Was fehlt bei Kasse prüfen?');
  expect(f.onManager).not.toHaveBeenCalled();
  // The run ended. Its choice must not linger and reach somebody else.
  await f.render([]);
  await f.open();
  expect(f.panel()!.textContent).toContain('Manager, nur für dich');
  await act(async () => f.options()[1]!.click());
  expect(f.onManager).toHaveBeenCalledOnce();
});

async function fillReviewPrompt(forRun: boolean) {
  const f = await setup({ runs: forRun ? [run] : [], prompts: [own('Review', 'Review {selection}')] });
  await f.open();
  const target = () => f.panel()!.querySelector<HTMLSelectElement>('.quick-prompts-target select')!;
  if (forRun) await f.type(target(), run.key);
  await act(async () => f.options()[0]!.click());
  const field = () => f.panel()!.querySelector<HTMLInputElement>('form input')!;
  await f.type(field(), 'the invoice');
  expect(f.panel()!.querySelector<HTMLButtonElement>('[type=submit]')!.disabled).toBe(false);
  const submit = () => act(async () => {
    f.panel()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  return { ...f, target, field, submit };
}

it.each([600, 601])('never truncates a page selection of %i characters to fit a personal prompt', async length => {
  const f = await setup({ prompts: [own('Auswahl', '{selection}')] });
  const note = f.host.appendChild(document.createElement('span'));
  note.textContent = 'a'.repeat(length - 1) + 'z';
  const selection = window.getSelection()!;
  selection.selectAllChildren(note);
  await f.open();
  selection.removeAllRanges();
  await f.press('Enter');
  if (length === 601) {
    expect(f.onManager).not.toHaveBeenCalled();
    const field = f.panel()!.querySelector<HTMLInputElement>('form input')!;
    const apply = f.panel()!.querySelector<HTMLButtonElement>('[type=submit]')!;
    expect(field.value).toBe('');
    expect(f.panel()!.querySelector('[role=alert]')?.textContent).toContain('600');
    expect(apply.disabled).toBe(true);
    await f.type(field, 'Kurze Auswahl');
    await act(async () => apply.click());
  }
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith(length === 600 ? note.textContent : 'Kurze Auswahl');
});

it('prepares the saved prompt by revision and id with only the requested card, omitting the page selection', async () => {
  const prompt = { ...own('Review', 'Review {card}'), id: 'review-card' };
  const scope = { projectId: project, team };
  const f = await setup({ prompts: [prompt], runs: [run], scope });
  const note = f.host.appendChild(document.createElement('span'));
  note.textContent = 'Unrelated selection';
  const selection = window.getSelection()!;
  selection.selectAllChildren(note);
  expect(selection.toString()).toBe(note.textContent);
  await f.open();
  selection.removeAllRanges();
  await f.type(f.panel()!.querySelector<HTMLSelectElement>('.quick-prompts-target select')!, run.key);
  await act(async () => f.options()[f.names().indexOf(prompt.name)]!.click());
  expect(f.personalPrompts.mock.calls.at(-1)![0]).toStrictEqual({
    ...scope, action: 'prepare', revision: 'r', id: prompt.id, values: { card: run.card },
  });
  expect(f.onRun).toHaveBeenCalledExactlyOnceWith(run, 'Review ' + run.card);
  expect(f.onManager).not.toHaveBeenCalled();
});

it.each(['changed', 'unsafe', 'offline', 'rejected', 'different text'] as const)('keeps a failed preparation in the panel (%s)', async failure => {
  const f = await fillReviewPrompt(false);
  if (failure === 'rejected') f.personalPrompts.mockRejectedValueOnce(Error('Unavailable'));
  else f.personalPrompts.mockResolvedValueOnce(failure === 'different text' ? { text: 'Review another invoice' } : { error: failure });
  await f.submit();
  expect(f.onManager).not.toHaveBeenCalled();
  expect(f.onRun).not.toHaveBeenCalled();
  const text = f.panel()!.querySelector('[role=alert]')?.textContent?.trim();
  expect(text).toBeTruthy();
  // Trying again starts over here, so nothing may promise that the filled fields stay.
  if (failure === 'offline') expect(text).toContain(personalPromptText('de')('unavailable'));
});

it.each(['manager declined', 'run declined', 'occupied'])('keeps the filled prompt and recipient for a retry (%s)', async reason => {
  const forRun = reason !== 'manager declined';
  const f = await fillReviewPrompt(forRun);
  const recipient = forRun ? f.onRun : f.onManager;
  const args = forRun ? [run, 'Review the invoice'] : ['Review the invoice'];
  recipient.mockReturnValueOnce(reason === 'occupied' ? 'occupied' : false);
  await f.submit();
  expect(recipient).toHaveBeenCalledExactlyOnceWith(...args);
  expect(f.panel()).not.toBeNull();
  expect(f.field().value).toBe('the invoice');
  if (forRun) expect(f.target().value).toBe(run.key);
  else expect(f.panel()!.querySelector('.quick-prompts-target')?.textContent).toContain(quickPromptText('de')('manager'));
  if (reason === 'occupied') expect(f.panel()!.querySelector('[role=alert]')?.textContent).toContain(workCopy('de')('occupied'));

  const retry = Promise.withResolvers<PersonalPromptResult>();
  f.personalPrompts.mockReturnValueOnce(retry.promise);
  await act(async () => f.panel()!.querySelector<HTMLButtonElement>('[type=submit]')!.click());
  expect(f.personalPrompts.mock.calls.map(([request]) => request.action)).toEqual(['read', 'prepare', 'prepare']);
  expect(recipient).toHaveBeenCalledOnce();
  expect(f.panel()).not.toBeNull();
  await act(async () => { retry.resolve({ text: 'Review the invoice' }); });
  expect(recipient.mock.calls).toEqual([args, args]);
  expect(forRun ? f.onManager : f.onRun).not.toHaveBeenCalled();
  expect(f.panel()).toBeNull();
});

it.each(['editing the text', 'changing the recipient', 'Escape'])('ignores a late preparation after %s', async change => {
  const f = await fillReviewPrompt(true);
  const pending = Promise.withResolvers<PersonalPromptResult>();
  f.personalPrompts.mockReturnValueOnce(pending.promise);
  await f.submit();
  expect(f.personalPrompts.mock.calls.at(-1)![0]).toStrictEqual({
    projectId: project, action: 'prepare', revision: 'r', id: 'Review', values: { selection: 'the invoice' },
  });
  if (change === 'editing the text') await f.type(f.field(), 'the receipt');
  else if (change === 'changing the recipient') await f.type(f.target(), 'manager');
  else await f.press('Escape');
  await act(async () => { pending.resolve({ text: 'Review the invoice' }); });
  expect(f.onRun).not.toHaveBeenCalled();
  expect(f.onManager).not.toHaveBeenCalled();
});

it.each([
  { change: 'the run ends', runs: [], publicDraft: false },
  { change: 'the same key points to another session', runs: [{ ...run, sessionId: 'session-2' }], publicDraft: false },
  { change: 'the same key points to another card', runs: [{ ...run, cardId: 'card-2' }], publicDraft: false },
  { change: 'the private manager is replaced by the team chat', runs: [], publicDraft: true },
])('requires a new destination when $change while filling a prompt', async ({ runs, publicDraft }) => {
  const f = await fillReviewPrompt(!publicDraft);
  await f.render(runs, { publicDraft });
  expect(document.activeElement).toBe(f.target());
  await f.submit();
  expect(f.onRun).not.toHaveBeenCalled();
  expect(f.onManager).not.toHaveBeenCalled();
  expect(f.target().value).toBe('');
  expect(f.field().value).toBe('the invoice');
  if (publicDraft) expect(f.target().textContent).toContain('Teamchat, für alle sichtbar');

  await f.type(f.target(), 'manager');
  expect(f.panel()!.contains(document.activeElement)).toBe(true);
  expect(f.onManager).not.toHaveBeenCalled();
  expect(f.panel()!.querySelector<HTMLButtonElement>('[type=submit]')!.disabled).toBe(false);
  await f.submit();
  expect(f.onManager).toHaveBeenCalledExactlyOnceWith('Review the invoice');
  expect(f.onRun).not.toHaveBeenCalled();
});

it('blocks Enter and clicks after the chosen team run disappears until a recipient is explicitly chosen', async () => {
  const agent = { ...run, sessionId: undefined, runId: 'running' };
  const f = await setup({ runs: [agent], publicDraft: true });
  const target = () => f.panel()!.querySelector<HTMLSelectElement>('.quick-prompts-target select')!;
  const search = () => f.panel()!.querySelector<HTMLInputElement>('[role=combobox]')!;
  await f.open();
  await f.type(target(), agent.key);
  await f.type(search(), 'Wochenplan');
  await f.render([]);
  search().focus();
  await f.press('Enter');
  expect(f.onManager).not.toHaveBeenCalled();
  await act(async () => f.options()[0]!.click());
  expect(f.onManager).not.toHaveBeenCalled();
  await f.render([agent]);
  expect(target().value).toBe('');
  await f.type(target(), agent.key);
  search().focus();
  await f.press('Enter');
  expect(f.onManager).not.toHaveBeenCalled();
  expect(f.onRun).toHaveBeenCalledExactlyOnceWith(agent, 'Plane die Woche für Radverleih.');
});

it.each(['Escape', 'back'])('drops filled values before picking another template after %s', async mode => {
  const f = await setup({ publicDraft: true, prompts: [own('One', 'Review {selection}'), own('Two', 'Check {selection}')] });
  await f.open();
  await act(async () => f.options()[0]!.click());
  const field = () => f.panel()!.querySelector<HTMLInputElement>('form input')!;
  await f.type(field(), 'private marker');
  if (mode === 'Escape') await f.press('Escape');
  else await act(async () => f.panel()!.querySelector<HTMLButtonElement>('form button')!.click());
  await act(async () => f.options()[1]!.click());
  expect(f.onManager).not.toHaveBeenCalled();
  expect(field().value).toBe('');
  expect(f.panel()!.textContent).not.toContain('private marker');
  expect(f.personalPrompts).toHaveBeenCalledOnce();
});

it('closes the open prompt form without handing off its text when access is lost', async () => {
  const f = await fillReviewPrompt(true);
  await f.render([run], { disabled: true });
  expect(f.trigger.disabled).toBe(true);
  expect(f.panel()).toBeNull();
  expect(f.onManager).not.toHaveBeenCalled();
  expect(f.onRun).not.toHaveBeenCalled();
});

it('keeps the ready prompts when saved ones cannot be read, and reads them again on request', async () => {
  const f = await setup({ scope: { projectId: project, team }, personal: { error: 'unavailable' }, shared: { error: 'unavailable' } });
  await f.open();
  expect(f.names()).toHaveLength(4);
  const alerts = [...f.host.querySelectorAll('.quick-prompts-panel [role=alert]')];
  expect(alerts.map(row => row.textContent)).toEqual([expect.stringContaining('Deine Prompts'), expect.stringContaining('vom Team')]);
  await act(async () => alerts[0]!.querySelector('button')!.click());
  expect(f.personalPrompts).toHaveBeenCalledTimes(2);
});

it('says when the draft goes to the whole team', async () => {
  const f = await setup({ publicDraft: true });
  await f.open();
  expect(f.panel()!.textContent).toContain('Teamchat, für alle sichtbar');
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('has every text in %s, and every ready question fits the composer', language => {
  const t = quickPromptText(language), german = quickPromptText('de');
  for (const key of ['chooseAgain', 'checking'] as const) {
    expect(t(key).trim()).not.toBe('');
    if (language !== 'de') expect(t(key)).not.toBe(german(key));
  }
  for (const key of agentPrompts) {
    expect(validPromptText(t(`${key}Question`)), key).toBe(true);
    if (language !== 'de') expect(t(`${key}Question`)).not.toBe(german(`${key}Question`));
  }
  expect(managerPromptText(language)('boardQuestion').length).toBeLessThanOrEqual(600);
});
