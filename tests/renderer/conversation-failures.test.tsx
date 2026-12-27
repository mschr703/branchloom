// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectSnapshot } from '../../src/shared/types';

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
/** This is how a refusal of the main process arrives in the window. */
const refused = (reason: string) => new Error(`Error invoking remote method 'studio:call': Error: ${reason}`);
const agent = { id: 'codex', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true };
const snapshot = { project: { id: 'local', name: 'Beispielprojekt', path: '/synthetic', createdAt: '' }, columns: [], cards: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' }, agents: [agent] } as unknown as ProjectSnapshot;
const reply = { answer: 'Drei Karten sind offen.', basis: 'project', sources: [], suggestion: null, index: { projectId: 'local', state: 'ready', indexedAt: null, gitRef: null, counts: { task: 0, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null } };

async function chat(language: LanguagePreference, studio: Record<string, unknown>, props: Partial<ComponentProps<typeof ProjectChat>> = {}) {
  const api: Record<string, unknown> = { listProjectChatThreads: async () => [], saveProjectChatThread: async (input: object) => ({ id: 't1', ...input }),
    workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null, recipient: { key: 'a'.repeat(64), name: 'Nora', kind: 'codex', model: null, effort: null } }), discussProject: async () => reply, ...studio };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const speak = (next: LanguagePreference) => act(async () => root.render(<UiLanguageContext.Provider value={next}><ProjectChat snapshot={snapshot} onSaveTask={async () => {}} {...props} /></UiLanguageContext.Provider>));
  await speak(language);
  const field = () => host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const write = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text); field().dispatchEvent(new Event('input', { bubbles: true })); });
  const press = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const send = async (text: string) => { await write(text); await press('.chat-send'); };
  return { host, speak, write, press, send, field, alert: () => host.querySelector('.project-chat [role="alert"]')?.textContent ?? '' };
}

it.each(['main/project-chat.ts', 'main/project-chat-history.ts', 'main/ideas.ts', 'main/idea-matches.ts', 'main/idea-split.ts', 'main/trello-ideas.ts', 'renderer/project-chat-canvas.ts'])
('knows every report of %s in all languages', file => {
  const source = readFileSync(`src/${file}`, 'utf8');
  // `Invalid ${label}` and `${name} is required` are filled with the names that the checks in the same file pass on.
  const labels = [...source.matchAll(/\bstring\((?:[^,()]|\([^()]*\))+,[^,]+, '([^']+)'\)|\boptionalString\([^,]+, \d+, '([^']+)'\)/g)].map(match => match[1] ?? match[2]!);
  const names = [...source.matchAll(/checkedText\([^,]+, '([^']+)', [\w.]+, (true|false)\)/g)].map(match => ({ name: match[1]!, required: match[2] === 'true' }));
  const reports = [...source.matchAll(/new Error\((['`])((?:\\.|(?!\1).)+)\1/g)].flatMap(([, , text]) =>
    text!.includes('${label}') ? labels.map(label => text!.replace('${label}', label))
      : text!.includes('${name}') ? names.filter(({ required }) => required || !text!.endsWith('is required')).map(({ name }) => text!.replace('${name}', name)) : [text!])
    .map(text => text.replace(/\$\{[^}]*\}/g, '7'));
  expect(reports.length).toBeGreaterThan(3);
  const untold = reports.filter(report => {
    const said = languages.map(language => shownFailure(language, refused(report)));
    return new Set(said).size !== languages.length || said.some(text => /[{}]|Error/.test(text));
  });
  expect(untold).toEqual([]);
});

it('says in the language of the window why there is no answer, and says it anew after a change of language', async () => {
  const f = await chat('fr', { discussProject: async () => { throw refused('Project conversation requires an enabled Codex CLI or Claude Code agent.'); } });
  await f.send('Que manque-t-il ?');
  const french = f.alert();
  expect(french).toMatch(/Codex/);
  expect(french).not.toMatch(/invoking|requires/);
  await f.speak('ru');
  expect(f.alert()).toMatch(/\p{Script=Cyrillic}/u);
  await f.speak('de');
  expect(f.alert()).toMatch(/eingeschalteten/);
  // Nothing was sent, so the question is still there.
  expect(f.field().value).toBe('Que manque-t-il ?');
});

it.each([['1', 'Nora hat nicht geantwortet', /Anmeldung/], ['ENOENT', 'Nora hat nicht geantwortet', /Anmeldung/], ['unknown', 'Nora hat zu lange gebraucht', /Denkstufe/]])
('names the agent instead of a workflow when it ends with %s', async (code, start, hint) => {
  const f = await chat('de', { discussProject: async () => { throw refused(`Workflow agent failed or timed out (${code}). Review its CLI login and model settings.`); } });
  await f.send('Was fehlt?');
  expect(f.alert()).toContain(start);
  expect(f.alert()).toMatch(hint);
  expect(f.alert()).not.toMatch(/Workflow/);
  for (const language of languages) { await f.speak(language); expect(f.alert()).toContain('Nora'); }
});

it('keeps the answer and tells why the history was not saved', async () => {
  const f = await chat('en', { saveProjectChatThread: async () => { throw refused('Conversation contains sensitive text and was not saved'); } });
  await f.send('What is open?');
  expect(f.host.textContent).toContain('Drei Karten sind offen.');
  expect(f.alert()).toMatch(/^Reply visible, history not saved: /);
  await f.speak('de');
  expect(f.alert()).toMatch(/^Antwort sichtbar, Verlauf nicht gespeichert: .*Zugangsdaten/);
  expect(f.alert()).not.toMatch(/sensitive/);
});

it('leaves a report that nobody knows as it came, without the technical wrapper', async () => {
  const f = await chat('ru', { discussProject: async () => { throw refused('fatal: bad object HEAD'); } });
  await f.send('Что открыто?');
  expect(f.alert()).toBe('fatal: bad object HEAD Повторить');
  expect(f.host.querySelector('[role=alert] button')?.textContent).toBe('Повторить');
});

it('says a changed recipient and a refused history in the current language', async () => {
  const f = await chat('de', { discussProject: async () => { throw refused('PROJECT_CHAT_RECIPIENT_CHANGED'); } });
  await f.send('Was fehlt?');
  expect(f.alert()).toBe('Das Profil hat sich geändert. Es wurde nichts gesendet. Erneut versuchen');
  await f.speak('en');
  expect(f.alert()).toBe('The profile changed. Nothing was sent. Try again');
});

const discussed = { reply: 'Gern.', suggestedTitle: 'Laternen', suggestedBody: 'Nachts an.', suggestedCategory: 'idea', suggestedPlacement: null };

it('says what happened to an idea that was not saved, in the current language', async () => {
  let saved: () => Promise<unknown> = async () => { throw refused('Idea not found in this project'); };
  const f = await chat('de', { discussIdea: async () => discussed, saveIdea: () => saved() });
  await f.write('Laternen am Bahnhof');
  await f.press('.chat-discuss');
  // A second discussion would replace the open preview.
  await f.write('Noch etwas');
  await f.press('.chat-discuss');
  expect(f.alert()).toBe('Prüfe oder verwerfe zuerst die offene Ideenvorschau.');
  await f.press('.project-chat-idea-actions .secondary-button');
  expect(f.alert()).toBe('Diese Idee gibt es in diesem Projekt nicht mehr. Speicherstand unklar; mit denselben Daten erneut prüfen.');
  saved = async () => ({ id: 'i1', projectId: 'another', cardId: null });
  await f.press('.project-chat-idea-actions .secondary-button');
  expect(f.alert()).toBe('Der lokale Speicher bestätigte keine offene Idee in diesem Projekt. Speicherstand unklar; mit denselben Daten erneut prüfen.');
  await f.speak('en');
  expect(f.alert()).toBe('Local storage did not confirm an open idea in this project. Save status unclear. Check again with the same data.');
});

it('says a full conversation and a wrong time in the current language', async () => {
  const turns = Array.from({ length: 200 }, (_, index) => index % 2 ? { role: 'assistant', text: 'Ja.', sources: [] } : { role: 'user', text: 'Und?' });
  const thread = { id: 't1', projectId: 'local', title: 'Alt', createdAt: '', updatedAt: '', turnCount: 200, turns };
  const f = await chat('fr', { listProjectChatThreads: async () => [thread], getProjectChatThread: async () => thread }, { onQueueCommand: () => true });
  // An old conversation names no recipient, so the person confirms it first.
  await act(async () => [...f.host.querySelectorAll<HTMLButtonElement>('[role="alert"] button')].at(-1)!.click());
  await f.send('Encore une question');
  expect(f.alert()).toBe('Cette discussion est pleine. Commencez-en une autre.');
  await f.send('arbeite bis 25 Uhr');
  const time = f.alert();
  expect(time).not.toMatch(/Enter|Use a time|pleine/);
  await f.speak('de');
  expect(f.alert()).toMatch(/Uhr/);
});

it('says in the current language why a sketch does not fit on the whiteboard', async () => {
  const f = await chat('en', { discussProject: async () => ({ ...reply, suggestion: { kind: 'canvas', title: 'x'.repeat(121), body: 'Zwei Kästen.', steps: [] } }) }, { onSaveCanvas: async () => {} });
  await f.send('Draw it');
  const problem = () => f.host.querySelector('.project-chat-canvas-problem')!.textContent;
  expect(problem()).toBe('The title on the whiteboard needs 1 to 120 characters.');
  await f.speak('de');
  expect(problem()).toBe('Der Whiteboard-Titel muss 1 bis 120 Zeichen enthalten.');
});
