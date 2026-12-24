// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { QuickPrompts, type PromptRun } from '../../src/renderer/components/QuickPrompts';
import { agentPrompts, quickPromptText } from '../../src/renderer/components/quick-prompt-language';
import { managerPromptText } from '../../src/renderer/components/manager-prompt-language';
import { validPromptText } from '../../src/shared/personal-prompts';

const project = '11111111-1111-4111-8111-111111111111';
const team = { workspaceId: 'team', expectedMemberId: 'me' };
const own = (name: string, message: string, favorite = false) => ({ id: name, name, message, favorite, icon: 'note' as const });
const run: PromptRun = { key: 'run-1', cardId: 'card-1', sessionId: 'session-1', agent: 'Lou', card: 'Kasse prüfen' };

async function setup({ prompts = [own('Wochenplan', 'Plane die Woche für {project}.')], scope = { projectId: project } as { projectId: string; team?: typeof team },
  runs = [] as PromptRun[], language = 'de' as LanguagePreference, personal = undefined as unknown, shared = undefined as unknown, publicDraft = false } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const personalPrompts = vi.fn(async () => personal ?? { library: { revision: 'r', prompts } });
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
  expect(t('chooseAgain').trim()).not.toBe('');
  if (language !== 'de') expect(t('chooseAgain')).not.toBe(german('chooseAgain'));
  for (const key of agentPrompts) {
    expect(validPromptText(t(`${key}Question`)), key).toBe(true);
    if (language !== 'de') expect(t(`${key}Question`)).not.toBe(german(`${key}Question`));
  }
  expect(managerPromptText(language)('boardQuestion').length).toBeLessThanOrEqual(600);
});
