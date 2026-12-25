// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdeaMatchPanel } from '../../src/renderer/components/IdeaMatchPanel';
import { IdeaSelectionDiscussion } from '../../src/renderer/components/IdeaSelectionDiscussion';
import { TrelloImportPanel } from '../../src/renderer/components/TrelloImportPanel';
import { ideaToolProblem } from '../../src/renderer/components/idea-tools-problem';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { Idea } from '../../src/shared/ideas';
import type { IdeaMatchPreview } from '../../src/shared/idea-matches';
import type { AgentPreset, Column, TrelloIdeaComparison, TrelloImportCard, TrelloImportPreview } from '../../src/shared/types';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Seen = Set<string>;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  Reflect.deleteProperty(window, 'studio');
  vi.unstubAllGlobals(); document.body.replaceChildren();
});

/** Every text a person can read or hear, one entry per element, without numbers. */
function collect(seen: Seen): void {
  for (const element of host.querySelectorAll('*')) {
    const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('');
    for (const text of [own, element.getAttribute('aria-label'), element.getAttribute('placeholder'), element.getAttribute('title')]) {
      const words = (text ?? '').replace(/[\d.,:/·–]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (words) seen.add(words);
    }
  }
}

async function show(element: ReactElement, language: LanguagePreference, studio: Record<string, unknown>) {
  await act(async () => { root.render(null); });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  await act(async () => { root.render(<UiLanguageContext.Provider value={language}>{element}</UiLanguageContext.Provider>); });
}
const click = async (target: Element | null | undefined) => {
  expect(target).toBeTruthy();
  await act(async () => { (target as HTMLElement).click(); });
};
async function type(target: Element | null, value: string) {
  const field = target as HTMLInputElement | HTMLTextAreaElement;
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const columns: Column[] = [{ id: 'todo', projectId: 'p', name: 'Lane one', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const card = (sourceId: string, more: Partial<TrelloImportCard> = {}): TrelloImportCard => ({ sourceId, title: `Sample ${sourceId}`, description: '',
  labels: [], labelNote: null, listId: 'list-a', listName: 'Source list', archived: false, eligible: true, reason: null,
  importedCardId: null, importedIdeaId: null, ...more });
const cards = [
  card('ready', { labels: ['Red'], labelNote: '1 Trello-Label ohne auslesbaren Namen wird ausgelassen.' }),
  card('labels', { labelNote: '3 Trello-Labels ohne auslesbaren Namen werden ausgelassen.' }),
  card('archived', { archived: true }), card('board', { importedCardId: 'c' }), card('idea', { importedIdeaId: 'i', sourceChange: 'same' }),
  card('moved', { importedIdeaId: 'i2', sourceChange: 'changed' }), card('blank', { title: '', listId: null, listName: null }),
  ...['Ungültiger oder zu langer Titel (maximal 200 Zeichen).', 'Beschreibung ist zu lang oder enthält ein Nullzeichen.',
    'Label-Import: Höchstens 12 Labels pro Karte.', 'Ideentitel darf höchstens 160 Zeichen lang sein.',
    'Trello-Notizen plus Quellenangaben überschreiten 30.000 Zeichen.',
  ].map((reason, index) => card(`bad-${index}`, { eligible: false, reason })),
];
const board = (list: TrelloImportCard[]): TrelloImportPreview => ({ fingerprint: 'f', boardName: 'Sample board', total: list.length,
  eligible: list.filter((item) => item.eligible).length, duplicates: 3, cards: list });
const compared = (more: Partial<TrelloIdeaComparison> = {}): TrelloIdeaComparison => ({ fingerprint: 'f', sourceId: 'moved', ideaId: 'i2', ideaCardId: 'c',
  sourceTitle: 'Sample source', sourceBody: 'Sample source body', localTitle: 'Sample local', localBody: 'Sample local body', baselineTitle: null, baselineBody: null,
  localUpdatedAt: '', localSignature: 's', sourceChange: 'changed', localChange: 'changed', eligible: true, reason: null, ...more });

async function trelloTour(language: LanguagePreference): Promise<Seen> {
  const seen: Seen = new Set();
  const panel = <TrelloImportPanel projectId="p" columns={columns} onClose={() => undefined} mutate={async <T,>(run: () => Promise<T>) => run()} />;
  const offline = { trelloConnectionStatus: async () => ({ connected: false, memberName: null }), trelloSignInAvailable: async () => false, trelloBoards: async () => [] };
  await show(panel, language, offline); collect(seen);
  // Without a sign-in the file comes first.
  await click(host.querySelectorAll('.trello-source-tabs button')[1]); collect(seen);
  await click(host.querySelectorAll('.trello-source-tabs button')[0]);
  const file = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(file, 'files', { configurable: true, value: [{ name: 'sample.json', size: 3, text: async () => ' ' }] });
  await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
  collect(seen);
  Object.defineProperty(file, 'files', { configurable: true, value: [{ name: 'sample.json', size: 9e6, text: async () => ' ' }] });
  await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
  collect(seen);
  Object.defineProperty(file, 'files', { configurable: true, value: [{ name: 'sample.json', size: 3, text: async () => { throw new Error('EIO'); } }] });
  await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
  collect(seen);

  await show(panel, language, { ...offline, trelloSignInAvailable: async () => true, signInWithTrello: () => new Promise(() => undefined) });
  await click(host.querySelector('.trello-signin-actions button')); collect(seen);
  await show(panel, language, { ...offline, trelloConnectionStatus: async () => ({ connected: true, memberName: 'Sample person' }) }); collect(seen);

  const many = [...cards, ...Array.from({ length: 41 }, (_, index) => card(`more-${index}`))];
  const states = [compared(), compared({ sourceChange: 'same', localChange: 'same', ideaCardId: null }), compared({ sourceChange: 'unknown', localChange: 'unknown' }),
    compared({ eligible: false, reason: null }), compared({ eligible: false, reason: 'Diese übernommene Notiz bleibt als ursprüngliche Quelle unverändert.' })];
  await show(panel, language, { trelloConnectionStatus: async () => ({ connected: true, memberName: 'Sample person' }), trelloSignInAvailable: async () => true,
    trelloBoards: async () => [{ id: 'b', name: 'Sample board' }], previewTrelloBoardIdeas: async () => board(many), previewTrelloBoard: async () => board(cards),
    compareTrelloBoardIdea: async () => states.shift(), applyTrelloBoardIdeaSource: async () => compared({ sourceChange: 'same', localChange: 'same' }),
    acceptTrelloBoardIdeas: async () => ({ created: [{ id: 'a' }], skippedDuplicateIds: ['x', 'y'] }),
    acceptTrelloBoard: async () => ({ created: [{ id: 'a' }, { id: 'b' }], skippedDuplicateIds: [] }) });
  const accept = () => host.querySelector('.dialog-actions .primary-button');
  await click(host.querySelector('.trello-source-actions .primary-button')); collect(seen);
  await type(host.querySelector('#trello-filter'), 'nothing fits'); collect(seen);
  await type(host.querySelector('#trello-filter'), '');
  const compare = () => host.querySelector('.trello-preview-item > button');
  await click(compare()); collect(seen);
  await click(host.querySelector('.trello-compare-actions input')); await click(host.querySelector('.trello-compare-actions button')); collect(seen);
  while (states.length) { await click(compare()); collect(seen); }
  await click(accept()); collect(seen);
  await click(host.querySelectorAll('.trello-destination button')[1]); collect(seen);
  await click(host.querySelector('.trello-source-actions .primary-button')); collect(seen);
  await click(host.querySelector('.trello-list-mapping input')); collect(seen);
  await click(accept()); collect(seen);
  return seen;
}

const note = (id: string, more: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: `Sample ${id}`, body: '', category: 'idea', turns: [], cardId: null,
  acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-05T12:00:00.000Z', updatedAt: '2026-01-05T12:00:00.000Z', ...more });

async function matchTour(language: LanguagePreference): Promise<Seen> {
  const seen: Seen = new Set();
  const panel = (ideaId: string, dirty = false) => <IdeaMatchPanel key={`${ideaId}${dirty}`} projectId="p" ideaId={ideaId} dirty={dirty}
    onOpenIdea={() => undefined} onOpenCard={() => undefined} onLinksChanged={async () => undefined} />;
  const same = { body: '', archived: false, signature: 's', fromTrello: false, hasCard: false };
  const full: IdeaMatchPreview = { idea: note('main'), limited: true,
    candidates: [
      { ...same, kind: 'idea', id: 'a', title: 'Sample a', sharedWords: null },
      { ...same, kind: 'idea', id: 'b', title: 'Sample b', fromTrello: true, hasCard: true, sharedWords: 2 },
      { ...same, kind: 'card', id: 'c', title: 'Sample c', archived: true, sharedWords: 5 },
      { ...same, kind: 'card', id: 'd', title: 'Sample d', fromTrello: true, sharedWords: 3 }],
    links: [{ kind: 'idea', id: 'x', title: 'Sample x', fromTrello: false, hasCard: true, linkedAt: '2026-01-05T12:00:00.000Z', available: true },
      { kind: 'card', id: 'y', title: null, fromTrello: false, hasCard: false, linkedAt: '2026-01-05T12:00:00.000Z', available: false }] };
  const results = [full, { ...full, candidates: [], links: [] }, { ...full, idea: note('main', { mergedIntoIdeaId: 'z' }), candidates: [], links: [] }];
  const studio = { previewIdeaMatches: async () => results.shift(), linkIdeaMatch: async () => full, unlinkIdeaMatch: async () => full };
  await show(panel(''), language, studio); collect(seen);
  await show(panel('main', true), language, studio); collect(seen);
  await show(panel('main'), language, studio); collect(seen);
  const refresh = () => host.querySelector('.ideas-panel-heading button');
  await click(refresh()); collect(seen);
  await click(host.querySelectorAll('.idea-match-result')[2]); collect(seen);
  await click(host.querySelector('.idea-match-actions button')); collect(seen);
  await click(host.querySelectorAll('.idea-match-links button')[1]); collect(seen);
  await click(refresh()); collect(seen);
  await click(refresh()); collect(seen);
  return seen;
}

let tours = 0;
async function selectionTour(language: LanguagePreference): Promise<Seen> {
  const seen: Seen = new Set();
  // A talk stays in the window, so every tour needs notes nobody has talked about.
  const projectId = 'p' + ++tours;
  const panel = (dirty: boolean) => <IdeaSelectionDiscussion key={String(dirty)} projectId={projectId} ideaIds={['a', 'b']} dirtySelected={dirty} agents={agents}
    onClear={() => undefined} onSynthesisSaved={() => undefined} />;
  const agents = [{ id: 'a', name: 'Sample agent', kind: 'codex', enabled: true, role: 'planning', command: 'codex', args: [], model: null }] as unknown as AgentPreset[];
  const ideas = (['idea', 'backlog', 'roadmap'] as const).map((category) => ({ id: category, title: `Sample ${category}`, body: '', category, updatedAt: '2026-01-05T12:00:00.000Z' }));
  const confirm = vi.fn((text: string) => { seen.add(text); return false; });
  vi.stubGlobal('confirm', confirm);
  let answer: (value: unknown) => void = () => undefined;
  await show(panel(true), language, {}); collect(seen);
  await show(panel(false), language, { workflowAgentSettings: async () => ({ agentId: 'a', model: null, effort: null }), previewIdeaSelection: async () => ({ projectId: 'p', ideas, previewToken: 't' }),
    discussIdeaSelection: () => new Promise((done) => { answer = done; }),
    previewIdeaSynthesis: async () => ({ projectId: 'p', sourceIdeas: ideas.map(({ id, title }) => ({ id, title, reviewedUpdatedAt: '' })), title: 'Sample result', body: '', category: 'idea', previewToken: 'u' }) });
  collect(seen);
  await click(host.querySelector('.ideas-selection-discussion > button')); collect(seen);
  await type(host.querySelector('.ideas-ask textarea'), 'Sample question');
  await click(host.querySelector('.ideas-ask button[type=submit]')); collect(seen);
  await act(async () => { answer({ reply: 'Sample answer', suggestedTitle: 'Sample result', suggestedBody: '', suggestedCategory: 'idea' }); }); collect(seen);
  await click(host.querySelector('.ideas-selection-suggestion > button')); collect(seen);
  await type(host.querySelector('.ideas-ask textarea'), 'Sample follow-up');
  await click(host.querySelector('.ideas-synthesis-preview button'));
  expect(confirm).toHaveBeenCalledOnce();
  return seen;
}

/** Sample data and names that stay the same in every language. */
const fixed = /^(?:Agent|Sample .*|Lane one|Source list|sample json|Red|X|Trello|Codex|JSON|Board|Backlog|Roadmap|Labels Red|Trello → Board|Backlog ID backlog)$/;

describe.each([['Trello import', trelloTour, 90], ['similar entries', matchTour, 25], ['joint conversation', selectionTour, 25]] as const)('%s', (_name, tour, least) => {
  it.each(languages)('has no German left in %s', async (language) => {
    const german = await tour('de');
    const other = await tour(language);
    expect(german.size).toBeGreaterThan(least);
    expect([...other].filter((text) => german.has(text) && !fixed.test(text))).toEqual([]);
    expect([...other].filter((text) => /undefined|\{\w+\}/.test(text))).toEqual([]);
  });
});

describe('idea tools in the app language', () => {
  it('reads naturally in English and counts correctly', async () => {
    const seen = await trelloTour('en');
    for (const text of ['Collect Trello cards as ideas', 'Already in Ideas', 'Trello source changed']) expect([...seen].join('\n')).toContain(text);
    expect(host.textContent).toContain('2 cards imported');
    await matchTour('en');
    await selectionTour('en');
    expect(host.textContent).toContain('2 saved ideas selected');
  });

  it('writes dates the way the chosen language does', async () => {
    const at = new Date('2026-01-05T12:00:00.000Z');
    for (const [language, locale] of [['de', 'de-DE'], ['fr', 'fr-FR'], ['ru', 'ru-RU']] as const) {
      await show(<IdeaMatchPanel projectId="p" ideaId="main" dirty={false} onOpenIdea={() => undefined} onOpenCard={() => undefined} onLinksChanged={async () => undefined} />, language, {
        previewIdeaMatches: async () => ({ idea: note('main'), limited: false, candidates: [],
          links: [{ kind: 'idea', id: 'x', title: 'Sample x', fromTrello: false, hasCard: false, linkedAt: at.toISOString(), available: true }] }) });
      await click(host.querySelector('.ideas-panel-heading button'));
      expect(host.querySelector('.idea-match-links small')?.textContent).toContain(at.toLocaleString(locale));
    }
  });
});

describe('messages from the core', () => {
  const source = (name: string) => readFileSync(resolve(__dirname, '../../src/main', name), 'utf8').replaceAll('\r\n', '\n');
  const thrown = (text: string) => [...text.matchAll(/new Error\((?:body\.error \? )?(?:'([^']+)'|`([^`]+)`)/g)].map((match) => (match[1] ?? match[2]!).replace(/\$\{[^}]+\}/g, '7'));
  const ideas = source('ideas.ts');
  const messages = [...['trello-connection.ts', 'trello-sign-in.ts', 'trello-import.ts', 'trello-ideas.ts', 'idea-matches.ts'].flatMap((name) => thrown(source(name))),
    ...thrown(ideas.slice(ideas.indexOf('export function previewIdeaSelection'), ideas.indexOf('\n}\n', ideas.indexOf('export function saveIdeaSynthesis'))))];

  it('finds the messages that the tools can receive', () => {
    expect(messages.length).toBeGreaterThan(60);
    expect(messages).toContain('Trello ist nicht erreichbar. Prüfe die Verbindung und versuche es erneut.');
    expect(messages).toContain('Wähle zwei bis sechs verschiedene gespeicherte Ideen.');
  });

  it.each(languages)('explains every known message in %s', (language) => {
    const unknown = ideaToolProblem(new Error('Etwas ganz Neues.'), language);
    const lead = unknown.replace('Etwas ganz Neues.', '');
    for (const message of messages) {
      const text = ideaToolProblem(new Error(message), language);
      expect(text, message).not.toContain(message);
      expect(text.startsWith(lead.slice(0, 12)), `${message} has no own explanation`).toBe(false);
    }
  });

  it('keeps the German wording, removes the technical prefix and never hides an unknown message', () => {
    const wrapped = new Error("Error invoking remote method 'studio:previewTrelloBoard': Error: Trello ist noch nicht verbunden.");
    expect(ideaToolProblem(wrapped, 'de')).toBe('Trello ist noch nicht verbunden.');
    expect(ideaToolProblem(wrapped, 'en')).toBe('Trello is not connected yet.');
    expect(ideaToolProblem(new Error('Trello-Anfrage fehlgeschlagen (HTTP 502).'), 'en')).toContain('502');
    expect(ideaToolProblem(new Error('codex exited with code 1'), 'fr')).toContain('codex exited with code 1');
  });
});
